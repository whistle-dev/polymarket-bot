import WebSocket, { WebSocketServer } from "ws";
import { writeFileSync, existsSync, readFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname } from "node:path";

const SESSION_STARTED_AT = new Date().toISOString();
const SESSION_ID = SESSION_STARTED_AT.replace(/[.:]/g, "-");

// ─── Config ──────────────────────────────────────────────────────────────────

const CONFIG = {
  // Polymarket APIs
  gammaApi: "https://gamma-api.polymarket.com",
  clobApi: "https://clob.polymarket.com",
  clobWs: "wss://ws-subscriptions-clob.polymarket.com/ws/market",

  // Binance WebSocket for BTC price
  binanceWs: "wss://stream.binance.com:9443/ws/btcusdt@trade",

  // Market making params
  scanIntervalMs: 15_000,
  spreadTargetCents: 2, // Target spread in cents (tighter = more fills, more risk)
  positionSizeUsd: 10, // Size per side
  maxInventory: 10, // Max contracts held per side before skipping buys
  inventorySkewCents: 1, // Skew quotes per unit of inventory imbalance
  minSpreadToQuote: 0.02, // Don't quote if market spread < this (too tight)

  // Persistence
  tradeLogFile: `data/trades/mm/${SESSION_ID}.jsonl`,
};

// ─── Types ───────────────────────────────────────────────────────────────────

interface Market5Min {
  eventId: string;
  title: string;
  conditionId: string;
  upTokenId: string;
  downTokenId: string;
  upPrice: number;
  downPrice: number;
  windowStartEt: Date;
  windowEndEt: Date;
  ticker: string;
  acceptingOrders: boolean;
}

interface OrderBookSnapshot {
  tokenId: string;
  bestBid: number;
  bestAsk: number;
  bidSize: number;
  askSize: number;
}

interface TheoreticalOrder {
  ticker: string;
  tokenId: string;
  side: "BID" | "ASK";
  price: number;
  size: number;
  placedAt: Date;
}

interface SimFill {
  timestamp: Date;
  ticker: string;
  tokenId: string;
  tokenSide: "UP" | "DOWN"; // Which token (UP or DOWN)
  orderSide: "BID" | "ASK"; // Whether we bought or sold
  price: number;
  size: number;
}

interface MMTrade {
  timestamp: string;
  ticker: string;
  orderSide: "BID" | "ASK";
  tokenSide: "UP" | "DOWN";
  price: number;
  size: number;
  inventory: number;
  pnl: number;
}

// Per-token P&L tracker: standard FIFO cost-basis approach
// Long = bought shares we still hold; Short = sold shares we still owe
interface TokenPnlTracker {
  longQty: number;      // shares bought and still held
  longCost: number;     // total cost of those shares
  shortQty: number;     // shares sold short and still owed
  shortRevenue: number; // total revenue from those sells
  realizedPnl: number;  // profit already locked in from round-trips
}

// ─── State ───────────────────────────────────────────────────────────────────

const state = {
  btcPrice: 0,
  btcPriceTimestamp: 0,
  windowStartPrices: new Map<string, number>(),

  markets: new Map<string, Market5Min>(),
  orderbooks: new Map<string, OrderBookSnapshot>(),

  // Outstanding theoretical orders
  orders: [] as TheoreticalOrder[],

  // Inventory: how many contracts we hold per token
  inventory: new Map<string, number>(),

  // Simulated fills
  fills: [] as SimFill[],

  // P&L
  realizedPnl: 0,
  unrealizedPnl: 0,
  allTimeRealizedPnlBase: 0,
  totalFills: 0,

  // Per-token FIFO P&L tracking (buy low, sell high on same token)
  tokenTrackers: new Map<string, TokenPnlTracker>(),

  // Track last_trade_price events for fill detection between ticks
  recentTrades: [] as { tokenId: string; price: number; side: string; size: number; ts: number }[],
};

// ─── Dashboard Buffers ──────────────────────────────────────────────────────

const MAX_LOG_BUFFER = 200;
const MAX_PNL_HISTORY = 300;
const MAX_PRICE_HISTORY = 600;

const logBuffer: { t: string; cat: string; msg: string }[] = [];
const pnlHistory: { t: number; pnl: number }[] = [];
const priceHistory: { t: number; p: number }[] = [];
let paused = false;

// ─── Utilities ───────────────────────────────────────────────────────────────

function log(category: string, msg: string) {
  const now = new Date().toISOString().slice(11, 23);
  console.log(`[${now}] [${category}] ${msg}`);
  logBuffer.push({ t: now, cat: category, msg });
  if (logBuffer.length > MAX_LOG_BUFFER) logBuffer.shift();
}

function ensureTradeLogDir() {
  mkdirSync(dirname(CONFIG.tradeLogFile), { recursive: true });
}

function listJsonlFiles(dir: string, prefix?: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".jsonl") && (!prefix || name.startsWith(prefix)))
    .map((name) => `${dir}/${name}`);
}

function loadAllTimeRealizedPnlBase() {
  const files = [
    ...listJsonlFiles("data/trades/mm"),
    ...listJsonlFiles("data/trades/archive", "mm-trades"),
    "mm-trades.jsonl", // legacy root path
  ];

  let total = 0;
  let count = 0;

  for (const file of new Set(files)) {
    if (file === CONFIG.tradeLogFile || !existsSync(file)) continue;
    const content = readFileSync(file, "utf-8").trim();
    if (!content) continue;

    for (const line of content.split("\n")) {
      try {
        const record = JSON.parse(line);
        if (typeof record.pnl !== "number") continue;
        total += record.pnl;
        count++;
      } catch {
        // ignore malformed lines
      }
    }
  }

  state.allTimeRealizedPnlBase = total;
  log("LOG", `All-time MM base loaded: $${total.toFixed(4)} across ${count} fills`);
}

// ─── Market Scanner ──────────────────────────────────────────────────────────

async function fetchActiveMarkets(): Promise<Market5Min[]> {
  const markets: Market5Min[] = [];
  const now = new Date().toISOString();
  const url = `${CONFIG.gammaApi}/events?active=true&closed=false&limit=500&end_date_min=${now}&order=endDate&ascending=true`;

  const resp = await fetch(url);
  if (!resp.ok) {
    log("SCANNER", `API error: ${resp.status}`);
    return markets;
  }

  const events: any[] = await resp.json();

  for (const event of events) {
    const title = event.title || "";
    if (!title.includes("Bitcoin Up or Down")) continue;

    const ticker: string = event.ticker || "";
    // Only 5-min markets — must match exactly "5m", not "15m" (which contains "5m")
    if (!/\b5m-/.test(ticker)) continue;

    const tickerMatch = ticker.match(/\b5m-(\d+)/);
    if (!tickerMatch) continue;
    const windowStartUnix = parseInt(tickerMatch[1]!) * 1000;
    const windowStart = new Date(windowStartUnix);
    const windowEnd = new Date(windowStartUnix + 5 * 60 * 1000);

    for (const m of event.markets || []) {
      if (!m.acceptingOrders || !m.enableOrderBook) continue;

      const outcomes: string[] = JSON.parse(m.outcomes || "[]");
      const prices: string[] = JSON.parse(m.outcomePrices || "[]");
      const tokenIds: string[] = JSON.parse(m.clobTokenIds || "[]");

      if (outcomes.length !== 2 || tokenIds.length !== 2) continue;

      const upIdx = outcomes.indexOf("Up");
      const downIdx = outcomes.indexOf("Down");
      if (upIdx === -1 || downIdx === -1) continue;

      markets.push({
        eventId: event.id,
        title,
        conditionId: m.conditionId,
        upTokenId: tokenIds[upIdx]!,
        downTokenId: tokenIds[downIdx]!,
        upPrice: parseFloat(prices[upIdx] ?? "0.5") || 0.5,
        downPrice: parseFloat(prices[downIdx] ?? "0.5") || 0.5,
        windowStartEt: windowStart,
        windowEndEt: windowEnd,
        ticker,
        acceptingOrders: m.acceptingOrders,
      });
    }
  }

  return markets;
}

async function scanMarkets() {
  const markets = await fetchActiveMarkets();
  const now = new Date();
  let newCount = 0;

  for (const m of markets) {
    if (m.windowEndEt <= now) continue;
    if (!state.markets.has(m.ticker)) newCount++;
    state.markets.set(m.ticker, m);
  }

  // Clean up expired
  for (const [ticker, m] of state.markets) {
    if (m.windowEndEt < new Date(now.getTime() - 60_000)) {
      state.markets.delete(ticker);
    }
  }

  if (newCount > 0) {
    log("SCANNER", `Found ${newCount} new markets. Total active: ${state.markets.size}`);
  }
}

// ─── Binance Price Feed ──────────────────────────────────────────────────────

function connectBinance() {
  log("BINANCE", "Connecting to Binance BTC/USDT stream...");
  const ws = new WebSocket(CONFIG.binanceWs);

  ws.on("open", () => log("BINANCE", "Connected"));

  ws.on("message", (data: WebSocket.Data) => {
    try {
      const trade = JSON.parse(data.toString());
      state.btcPrice = parseFloat(trade.p);
      state.btcPriceTimestamp = trade.T;
    } catch {}
  });

  ws.on("close", () => {
    log("BINANCE", "Disconnected. Reconnecting in 3s...");
    setTimeout(connectBinance, 3000);
  });

  ws.on("error", (err) => log("BINANCE", `Error: ${err.message}`));
}

// ─── Polymarket Orderbook Feed ───────────────────────────────────────────────

let polyWs: WebSocket | null = null;
let subscribedTokens = new Set<string>();

function connectPolymarketWs() {
  log("POLY-WS", "Connecting to Polymarket orderbook stream...");
  polyWs = new WebSocket(CONFIG.clobWs);

  polyWs.on("open", () => {
    log("POLY-WS", "Connected");
    resubscribeAll();
  });

  polyWs.on("message", (data: WebSocket.Data) => {
    try {
      const msg = JSON.parse(data.toString());
      handlePolymarketMessage(msg);
    } catch {}
  });

  polyWs.on("close", () => {
    log("POLY-WS", "Disconnected. Reconnecting in 3s...");
    setTimeout(connectPolymarketWs, 3000);
  });

  polyWs.on("error", (err) => log("POLY-WS", `Error: ${err.message}`));
}

function subscribeToTokens(tokenIds: string[]) {
  const newTokens = tokenIds.filter((t) => !subscribedTokens.has(t));
  if (newTokens.length === 0) return;
  for (const t of newTokens) subscribedTokens.add(t);

  if (polyWs?.readyState === WebSocket.OPEN) {
    polyWs.send(
      JSON.stringify({
        assets_ids: newTokens,
        type: "market",
        custom_feature_enabled: true,
      })
    );
    log("POLY-WS", `Subscribed to ${newTokens.length} new tokens`);
  }
}

function resubscribeAll() {
  if (subscribedTokens.size > 0 && polyWs?.readyState === WebSocket.OPEN) {
    polyWs.send(
      JSON.stringify({
        assets_ids: [...subscribedTokens],
        type: "market",
        custom_feature_enabled: true,
      })
    );
    log("POLY-WS", `Re-subscribed to ${subscribedTokens.size} tokens`);
  }
}

function handlePolymarketMessage(msg: any) {
  if (msg.event_type === "book") {
    const bids = msg.bids || [];
    const asks = msg.asks || [];
    const bestBid = bids.length > 0 ? parseFloat(bids[bids.length - 1].price) : 0;
    const bestAsk = asks.length > 0 ? parseFloat(asks[0].price) : 1;
    const bidSize = bids.length > 0 ? parseFloat(bids[bids.length - 1].size) : 0;
    const askSize = asks.length > 0 ? parseFloat(asks[0].size) : 0;

    state.orderbooks.set(msg.asset_id, { tokenId: msg.asset_id, bestBid, bestAsk, bidSize, askSize });
  } else if (msg.event_type === "price_change") {
    for (const pc of msg.price_changes || []) {
      const existing = state.orderbooks.get(pc.asset_id);
      if (existing && pc.best_bid && pc.best_ask) {
        existing.bestBid = parseFloat(pc.best_bid);
        existing.bestAsk = parseFloat(pc.best_ask);
      }
    }
  } else if (msg.event_type === "best_bid_ask") {
    const existing = state.orderbooks.get(msg.asset_id) || {
      tokenId: msg.asset_id,
      bestBid: 0,
      bestAsk: 1,
      bidSize: 0,
      askSize: 0,
    };
    existing.bestBid = parseFloat(msg.best_bid || "0");
    existing.bestAsk = parseFloat(msg.best_ask || "1");
    state.orderbooks.set(msg.asset_id, existing);
  } else if (msg.event_type === "last_trade_price") {
    // Track real trades on the market for fill detection
    state.recentTrades.push({
      tokenId: msg.asset_id,
      price: parseFloat(msg.price),
      side: msg.side, // BUY or SELL
      size: parseFloat(msg.size || "0"),
      ts: Date.now(),
    });
    // Keep only last 5 seconds of trades
    const cutoff = Date.now() - 5000;
    state.recentTrades = state.recentTrades.filter((t) => t.ts > cutoff);
  }
}

// ─── Market Making Engine ────────────────────────────────────────────────────

/**
 * For each active 5-min market with >60s remaining:
 * - Post a theoretical bid (buy) and ask (sell) on BOTH the UP and DOWN tokens
 * - Bids placed at: market bestBid + tiny improvement
 * - Asks placed at: market bestAsk - tiny improvement
 * - Skew quotes based on inventory
 * - Simulate fills when market price crosses our order price
 */
function quoteMarkets() {
  const now = new Date();
  const newOrders: TheoreticalOrder[] = [];

  for (const [ticker, market] of state.markets) {
    const secsToEnd = (market.windowEndEt.getTime() - now.getTime()) / 1000;

    // Only quote markets with enough time remaining (>60s)
    // Stop quoting with <15s to avoid getting caught
    if (secsToEnd < 15 || secsToEnd > 300) continue;

    for (const tokenId of [market.upTokenId, market.downTokenId]) {
      const book = state.orderbooks.get(tokenId);
      if (!book || book.bestBid === 0 || book.bestAsk >= 1) continue;

      const spread = book.bestAsk - book.bestBid;
      if (spread < CONFIG.minSpreadToQuote) continue; // Spread too tight, not worth quoting

      const mid = (book.bestBid + book.bestAsk) / 2;

      // Inventory skew: if we hold positive inventory, skew ask down (sell more aggressively)
      // Inventory is keyed by ticker:tokenSide (e.g. "btc-updown-5m-123456:UP")
      const tokenSide = tokenId === market.upTokenId ? "UP" : "DOWN";
      const invKey = `${ticker}:${tokenSide}`;
      const inv = state.inventory.get(invKey) ?? 0;
      const skew = inv * (CONFIG.inventorySkewCents / 100);

      // Our bid: slightly better than best bid (tighter spread)
      const halfSpread = CONFIG.spreadTargetCents / 100 / 2;
      let bidPrice = Math.round((mid - halfSpread - skew) * 100) / 100;
      let askPrice = Math.round((mid + halfSpread - skew) * 100) / 100;

      // Clamp to valid range
      bidPrice = Math.max(0.01, Math.min(0.99, bidPrice));
      askPrice = Math.max(0.01, Math.min(0.99, askPrice));

      // Don't cross the book
      if (bidPrice >= book.bestAsk) bidPrice = book.bestAsk - 0.01;
      if (askPrice <= book.bestBid) askPrice = book.bestBid + 0.01;

      // Size each side independently based on its own price (Bug fix: was using bidPrice for both)
      const bidSize = Math.round((CONFIG.positionSizeUsd / bidPrice) * 10) / 10;
      const askSize = Math.round((CONFIG.positionSizeUsd / askPrice) * 10) / 10;

      newOrders.push({
        ticker,
        tokenId,
        side: "BID",
        price: bidPrice,
        size: bidSize,
        placedAt: now,
      });

      newOrders.push({
        ticker,
        tokenId,
        side: "ASK",
        price: askPrice,
        size: askSize,
        placedAt: now,
      });
    }
  }

  // Replace outstanding orders
  state.orders = newOrders;
}

/**
 * Check if any of our theoretical orders would have been filled.
 *
 * IMPORTANT: This runs BEFORE quoteMarkets() in the main tick, so we're
 * checking PREVIOUS tick's orders against the CURRENT book state.
 * If the book moved since last tick, our resting orders may have been crossed.
 *
 * Fill conditions:
 * - BID fills when the current bestAsk <= our bid price (someone sold to us)
 * - ASK fills when the current bestBid >= our ask price (someone bought from us)
 *
 * We also check last_trade_price WS events to detect fills from trades
 * that happened between ticks.
 */
function checkFills() {
  const now = new Date();
  const filled: SimFill[] = [];

  for (const order of state.orders) {
    const book = state.orderbooks.get(order.tokenId);
    if (!book) continue;

    // Determine token side (UP or DOWN)
    let tokenSide: "UP" | "DOWN" = "UP";
    const market = state.markets.get(order.ticker);
    if (market && order.tokenId === market.downTokenId) tokenSide = "DOWN";

    let didFill = false;

    if (order.side === "BID") {
      // Check 1: Current book bestAsk dropped to or below our bid
      if (book.bestAsk > 0 && book.bestAsk <= order.price) {
        didFill = true;
      }
      // Check 2: A real sell trade happened at or below our bid price
      for (const trade of state.recentTrades) {
        if (trade.tokenId === order.tokenId && trade.side === "SELL" && trade.price <= order.price) {
          didFill = true;
          break;
        }
      }
    } else if (order.side === "ASK") {
      // Check 1: Current book bestBid rose to or above our ask
      if (book.bestBid > 0 && book.bestBid >= order.price) {
        didFill = true;
      }
      // Check 2: A real buy trade happened at or above our ask price
      for (const trade of state.recentTrades) {
        if (trade.tokenId === order.tokenId && trade.side === "BUY" && trade.price >= order.price) {
          didFill = true;
          break;
        }
      }
    }

    if (!didFill) continue;

    let fillSize = order.size;

    // Enforce max inventory on buys (long limit)
    if (order.side === "BID") {
      const currentInv = state.inventory.get(`${order.ticker}:${tokenSide}`) ?? 0;
      const maxAdditional = CONFIG.maxInventory - currentInv;
      if (maxAdditional <= 0) {
        continue; // silently skip, too noisy to log every tick
      }
      fillSize = Math.min(fillSize, maxAdditional);
    }

    // Enforce max inventory on sells (short limit) — Bug fix: was missing entirely
    if (order.side === "ASK") {
      const currentInv = state.inventory.get(`${order.ticker}:${tokenSide}`) ?? 0;
      const maxAdditional = currentInv + CONFIG.maxInventory;
      if (maxAdditional <= 0) {
        continue;
      }
      fillSize = Math.min(fillSize, maxAdditional);
    }

    if (fillSize <= 0) continue;

    // Record fill — update inventory
    const invKey = `${order.ticker}:${tokenSide}`;
    const invDelta = order.side === "BID" ? fillSize : -fillSize;
    const newInv = (state.inventory.get(invKey) ?? 0) + invDelta;
    state.inventory.set(invKey, newInv);

    filled.push({
      timestamp: now,
      ticker: order.ticker,
      tokenId: order.tokenId,
      tokenSide,
      orderSide: order.side,
      price: order.price,
      size: fillSize,
    });

    // ─── Per-token FIFO P&L tracking ───
    // Buy → closes short first, remainder adds to long
    // Sell → closes long first, remainder adds to short
    const trackerKey = invKey;
    const tracker = state.tokenTrackers.get(trackerKey) ?? {
      longQty: 0, longCost: 0,
      shortQty: 0, shortRevenue: 0,
      realizedPnl: 0,
    };

    let pnlThisFill = 0;

    if (order.side === "BID") {
      // Buying: close short position first, then add to long
      let remaining = fillSize;

      if (tracker.shortQty > 0) {
        const closeQty = Math.min(remaining, tracker.shortQty);
        const avgShortPrice = tracker.shortRevenue / tracker.shortQty;
        // P&L = sold high, bought back low → revenue - cost
        const pnl = closeQty * (avgShortPrice - order.price);
        tracker.realizedPnl += pnl;
        state.realizedPnl += pnl;
        pnlThisFill += pnl;
        state.totalFills++;
        tracker.shortQty -= closeQty;
        tracker.shortRevenue -= avgShortPrice * closeQty;
        remaining -= closeQty;
      }

      if (remaining > 0) {
        tracker.longQty += remaining;
        tracker.longCost += remaining * order.price;
      }
    } else {
      // Selling: close long position first, then add to short
      let remaining = fillSize;

      if (tracker.longQty > 0) {
        const closeQty = Math.min(remaining, tracker.longQty);
        const avgLongPrice = tracker.longCost / tracker.longQty;
        // P&L = bought low, sold high → revenue - cost
        const pnl = closeQty * (order.price - avgLongPrice);
        tracker.realizedPnl += pnl;
        state.realizedPnl += pnl;
        pnlThisFill += pnl;
        state.totalFills++;
        tracker.longQty -= closeQty;
        tracker.longCost -= avgLongPrice * closeQty;
        remaining -= closeQty;
      }

      if (remaining > 0) {
        tracker.shortQty += remaining;
        tracker.shortRevenue += remaining * order.price;
      }
    }

    state.tokenTrackers.set(trackerKey, tracker);

    const pnlStr = pnlThisFill !== 0
      ? ` | P&L: ${pnlThisFill >= 0 ? "+" : ""}$${pnlThisFill.toFixed(4)}`
      : "";

    log(
      "FILL",
      `${order.side} ${tokenSide} ${order.ticker.slice(-15)} @ $${order.price.toFixed(2)} x${fillSize.toFixed(1)} | Inv: ${newInv.toFixed(1)}${pnlStr}`
    );

    // Log to trade file
    appendTradeLog({
      timestamp: now.toISOString(),
      ticker: order.ticker,
      orderSide: order.side,
      tokenSide,
      price: order.price,
      size: fillSize,
      inventory: newInv,
      pnl: pnlThisFill,
    });
  }

  state.fills.push(...filled);

  // Remove filled orders
  if (filled.length > 0) {
    const filledSet = new Set(
      filled.map((f) => `${f.tokenId}-${f.orderSide}`)
    );
    state.orders = state.orders.filter(
      (o) => !filledSet.has(`${o.tokenId}-${o.side}`)
    );
  }

  // Clear recent trades after processing
  state.recentTrades = [];
}

/**
 * Resolve a tracker key (ticker:UP or ticker:DOWN) to the actual tokenId
 * so we can look up the orderbook. Returns undefined if market not found.
 */
function resolveTokenId(trackerKey: string): string | undefined {
  const sepIdx = trackerKey.lastIndexOf(":");
  if (sepIdx === -1) return undefined;
  const ticker = trackerKey.slice(0, sepIdx);
  const side = trackerKey.slice(sepIdx + 1); // "UP" or "DOWN"
  const market = state.markets.get(ticker);
  if (!market) return undefined;
  return side === "UP" ? market.upTokenId : market.downTokenId;
}

/**
 * Calculate unrealized P&L from open positions using per-token trackers.
 * Long position: (mid - avgCost) * qty
 * Short position: (avgRevenue - mid) * qty
 *
 * Tracker keys are "ticker:tokenSide" — we resolve them to actual tokenIds
 * to look up the orderbook mid price.
 */
function calculateUnrealizedPnl() {
  let unrealized = 0;

  for (const [trackerKey, tracker] of state.tokenTrackers) {
    // Skip if no open position
    if (tracker.longQty === 0 && tracker.shortQty === 0) continue;

    const tokenId = resolveTokenId(trackerKey);
    if (!tokenId) continue;

    const book = state.orderbooks.get(tokenId);
    if (!book) continue;
    const mid = (book.bestBid + book.bestAsk) / 2;

    if (tracker.longQty > 0) {
      const avgCost = tracker.longCost / tracker.longQty;
      unrealized += tracker.longQty * (mid - avgCost);
    }

    if (tracker.shortQty > 0) {
      const avgRevenue = tracker.shortRevenue / tracker.shortQty;
      unrealized += tracker.shortQty * (avgRevenue - mid);
    }
  }

  state.unrealizedPnl = unrealized;
}

// ─── Window Price Recording ─────────────────────────────────────────────────

function recordWindowPrices() {
  if (state.btcPrice === 0) return;
  const now = new Date();

  for (const [ticker, market] of state.markets) {
    const secondsToStart = (market.windowStartEt.getTime() - now.getTime()) / 1000;
    if (secondsToStart <= 0 && !state.windowStartPrices.has(ticker)) {
      state.windowStartPrices.set(ticker, state.btcPrice);
    }
  }
}

// ─── Trade Persistence ──────────────────────────────────────────────────────

function appendTradeLog(trade: MMTrade) {
  try {
    ensureTradeLogDir();
    writeFileSync(CONFIG.tradeLogFile, JSON.stringify({ sessionId: SESSION_ID, ...trade }) + "\n", { flag: "a" });
  } catch (err) {
    log("LOG", `Failed to write trade log: ${err}`);
  }
}

function loadTradeStats() {
  if (!existsSync(CONFIG.tradeLogFile)) return;
  try {
    const content = readFileSync(CONFIG.tradeLogFile, "utf-8").trim();
    if (!content) return;
    const lines = content.split("\n");
    let totalPnl = 0;
    let fillCount = 0;

    for (const line of lines) {
      const record = JSON.parse(line);
      totalPnl += record.pnl ?? 0;
      if (record.pnl !== 0) fillCount++;

      // Rebuild token trackers from fill history
      // We need to find the tokenId — look it up from active markets if possible,
      // otherwise use ticker+tokenSide as a synthetic key for tracking
      const trackerId = `${record.ticker}:${record.tokenSide}`;

      const tracker = state.tokenTrackers.get(trackerId) ?? {
        longQty: 0, longCost: 0,
        shortQty: 0, shortRevenue: 0,
        realizedPnl: 0,
      };

      if (record.orderSide === "BID") {
        // Buy: close short first, then add to long
        let remaining = record.size;
        if (tracker.shortQty > 0) {
          const closeQty = Math.min(remaining, tracker.shortQty);
          const avgShortPrice = tracker.shortRevenue / tracker.shortQty;
          tracker.shortQty -= closeQty;
          tracker.shortRevenue -= avgShortPrice * closeQty;
          remaining -= closeQty;
        }
        if (remaining > 0) {
          tracker.longQty += remaining;
          tracker.longCost += remaining * record.price;
        }
      } else if (record.orderSide === "ASK") {
        // Sell: close long first, then add to short
        let remaining = record.size;
        if (tracker.longQty > 0) {
          const closeQty = Math.min(remaining, tracker.longQty);
          const avgLongPrice = tracker.longCost / tracker.longQty;
          tracker.longQty -= closeQty;
          tracker.longCost -= avgLongPrice * closeQty;
          remaining -= closeQty;
        }
        if (remaining > 0) {
          tracker.shortQty += remaining;
          tracker.shortRevenue += remaining * record.price;
        }
      }

      state.tokenTrackers.set(trackerId, tracker);
    }

    // Restore stats to state so dashboard shows cumulative totals
    state.realizedPnl = totalPnl;
    state.totalFills = fillCount;

    // Rebuild inventory from token trackers
    for (const [trackerId, tracker] of state.tokenTrackers) {
      const netPosition = tracker.longQty - tracker.shortQty;
      if (netPosition !== 0) {
        state.inventory.set(trackerId, netPosition);
      }
    }

    const openPositions = [...state.inventory.entries()].filter(([, v]) => Math.abs(v) > 0.01).length;
    log("LOG", `Restored ${lines.length} MM fills (${fillCount} round-trips) | P&L: $${totalPnl.toFixed(4)} | ${openPositions} open positions`);
  } catch (err) {
    log("LOG", `Failed to read trade log: ${err}`);
  }
}

// ─── CLI Dashboard ──────────────────────────────────────────────────────────

function printDashboard() {
  const now = new Date();
  console.log("\n" + "=".repeat(70));
  console.log("  POLYMARKET MARKET MAKER BOT (DRY RUN)");
  console.log("=".repeat(70));
  console.log(`  Time:            ${now.toISOString()}`);
  console.log(`  BTC Price:       $${state.btcPrice.toFixed(2)}`);
  console.log(`  Active Markets:  ${state.markets.size}`);
  console.log(`  Outstanding:     ${state.orders.length} orders`);
  console.log(`  Paused:          ${paused}`);
  console.log("-".repeat(70));
  console.log(`  Total Fills:     ${state.totalFills}`);
  console.log(`  Realized P&L:    $${state.realizedPnl.toFixed(4)}`);
  console.log("-".repeat(70));

  // Inventory
  const invEntries = [...state.inventory.entries()].filter(([, v]) => v !== 0);
  if (invEntries.length > 0) {
    console.log("  Inventory:");
    for (const [tokenId, inv] of invEntries.slice(0, 10)) {
      console.log(`    ${tokenId.slice(0, 16)}... | ${inv.toFixed(1)} contracts`);
    }
  }

  console.log("=".repeat(70) + "\n");
}

// ─── Control Message Handler ────────────────────────────────────────────────

function handleControlMessage(msg: any) {
  if (!msg || !msg.type) return;
  switch (msg.type) {
    case "pause":
      paused = true;
      log("CONTROL", "Bot PAUSED by dashboard");
      break;
    case "resume":
      paused = false;
      log("CONTROL", "Bot RESUMED by dashboard");
      break;
    case "config":
      if (msg.key && msg.value !== undefined) {
        const key = msg.key as keyof typeof CONFIG;
        if (key in CONFIG) {
          (CONFIG as any)[key] = msg.value;
          log("CONTROL", `Config updated: ${key} = ${msg.value}`);
        }
      }
      break;
  }
}

// ─── WebSocket Broadcast Server ──────────────────────────────────────────────

const BROADCAST_PORT = 3003;
let broadcastWss: WebSocketServer | null = null;

function startBroadcastServer() {
  broadcastWss = new WebSocketServer({ port: BROADCAST_PORT });

  broadcastWss.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      log("WS-BROADCAST", `Port ${BROADCAST_PORT} in use, retrying in 3s...`);
      setTimeout(() => {
        broadcastWss?.close();
        startBroadcastServer();
      }, 3000);
    } else {
      log("WS-BROADCAST", `Server error: ${err.message}`);
    }
  });

  log("WS-BROADCAST", `Dashboard server listening on ws://localhost:${BROADCAST_PORT}`);

  broadcastWss.on("connection", (ws) => {
    log("WS-BROADCAST", "Dashboard client connected");
    ws.send(JSON.stringify(buildBroadcastState()));

    ws.on("message", (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString());
        handleControlMessage(msg);
      } catch {}
    });

    ws.on("close", () => log("WS-BROADCAST", "Dashboard client disconnected"));
  });
}

function buildBroadcastState() {
  const now = new Date();

  // Active quotes
  const activeQuotes = state.orders.slice(0, 20).map((o) => ({
    ticker: o.ticker,
    tokenId: o.tokenId.slice(0, 12),
    side: o.side,
    price: o.price,
    size: o.size,
  }));

  // Recent fills
  const recentFills = state.fills
    .slice(-20)
    .reverse()
    .map((f) => ({
      timestamp: f.timestamp.toISOString(),
      ticker: f.ticker,
      side: f.orderSide,
      tokenSide: f.tokenSide,
      price: f.price,
      size: f.size,
    }));

  // Inventory summary — keys are now "ticker:tokenSide" (e.g. "btc-updown-5m-123456:UP")
  const inventory: { tokenId: string; quantity: number }[] = [];
  for (const [key, qty] of state.inventory) {
    if (qty !== 0) {
      // Extract readable label: last segment of ticker + token side
      // e.g. "btc-updown-5m-1740596400:UP" → "5m-1740596400:UP"
      const parts = key.split("-");
      const shortLabel = parts.length > 2
        ? parts.slice(-2).join("-") // "5m-1740596400:UP"
        : key.slice(0, 20);
      inventory.push({ tokenId: shortLabel, quantity: qty });
    }
  }

  return {
    type: "mm-state",
    timestamp: now.toISOString(),
    sessionStartedAt: SESSION_STARTED_AT,
    btcPrice: state.btcPrice,
    activeMarkets: state.markets.size,
    outstandingOrders: state.orders.length,
    stats: {
      totalFills: state.totalFills,
      realizedPnl: state.realizedPnl,
      unrealizedPnl: state.unrealizedPnl,
      sessionRealizedPnl: state.realizedPnl,
      allTimeRealizedPnl: state.allTimeRealizedPnlBase + state.realizedPnl,
    },
    activeQuotes,
    recentFills,
    inventory,
    priceHistory,
    pnlHistory,
    logs: logBuffer,
    paused,
    config: {
      spreadTargetCents: CONFIG.spreadTargetCents,
      positionSizeUsd: CONFIG.positionSizeUsd,
      maxInventory: CONFIG.maxInventory,
      inventorySkewCents: CONFIG.inventorySkewCents,
      minSpreadToQuote: CONFIG.minSpreadToQuote,
    },
  };
}

function broadcastState() {
  if (!broadcastWss || broadcastWss.clients.size === 0) return;
  const data = JSON.stringify(buildBroadcastState());
  for (const client of broadcastWss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

// ─── Graceful Shutdown ──────────────────────────────────────────────────────

function shutdown() {
  console.log("\n");
  log("SHUTDOWN", "Shutting down...");
  log("SHUTDOWN", `Final stats: ${state.totalFills} fills | P&L: $${state.realizedPnl.toFixed(4)}`);
  log("SHUTDOWN", `Trade log: ${CONFIG.tradeLogFile}`);
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// ─── Main Loop ───────────────────────────────────────────────────────────────

async function main() {
  console.log("\n");
  ensureTradeLogDir();
  log("BOOT", "Starting Polymarket Market Maker Bot (DRY RUN MODE)");
  log("BOOT", `Spread target: ${CONFIG.spreadTargetCents}c`);
  log("BOOT", `Position size: $${CONFIG.positionSizeUsd} per side`);
  log("BOOT", `Max inventory: ${CONFIG.maxInventory} contracts`);
  log("BOOT", `Trade log: ${CONFIG.tradeLogFile}`);
  log("BOOT", "");

  loadAllTimeRealizedPnlBase();
  loadTradeStats();
  startBroadcastServer();
  connectBinance();
  connectPolymarketWs();

  // Wait for BTC price
  log("BOOT", "Waiting for Binance price feed...");
  while (state.btcPrice === 0) {
    await new Promise((r) => setTimeout(r, 500));
  }
  log("BOOT", `BTC price: $${state.btcPrice.toFixed(2)}`);

  // Initial scan
  log("BOOT", "Scanning for active 5-min BTC markets...");
  await scanMarkets();
  log("BOOT", `Found ${state.markets.size} active markets`);

  // Subscribe to all tokens
  const allTokens: string[] = [];
  for (const [, m] of state.markets) {
    allTokens.push(m.upTokenId, m.downTokenId);
  }
  subscribeToTokens(allTokens);

  // Market scanner (every 15s)
  setInterval(async () => {
    await scanMarkets();
    const tokens: string[] = [];
    for (const [, m] of state.markets) {
      tokens.push(m.upTokenId, m.downTokenId);
    }
    subscribeToTokens(tokens);
  }, CONFIG.scanIntervalMs);

  // Main tick (every 1s)
  setInterval(() => {
    recordWindowPrices();

    // Record price history for chart
    if (state.btcPrice > 0) {
      priceHistory.push({ t: Date.now(), p: state.btcPrice });
      if (priceHistory.length > MAX_PRICE_HISTORY) priceHistory.shift();
    }

    // Record P&L history
    pnlHistory.push({ t: Date.now(), pnl: state.realizedPnl });
    if (pnlHistory.length > MAX_PNL_HISTORY) pnlHistory.shift();

    if (!paused) {
      // IMPORTANT: Check fills FIRST against previous tick's orders + current book
      // Then place new orders for next tick
      checkFills();
      quoteMarkets();
      calculateUnrealizedPnl();
    }

    broadcastState();
  }, 1000);

  // Dashboard (every 30s)
  setInterval(() => printDashboard(), 30_000);
  setTimeout(() => printDashboard(), 5000);

  log("BOOT", "Bot is running. Press Ctrl+C to stop.\n");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
