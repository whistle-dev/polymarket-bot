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

  // Strategy params
  scanIntervalMs: 15_000, // How often to scan for new markets
  entryWindowSeconds: 30, // Enter position when this many seconds remain
  minEdgePercent: 3, // Minimum price edge to trigger a trade (%)
  positionSizeUsd: 10, // Simulated position size per trade
  makerMode: true, // true = maker orders (0 fees), false = taker
  minEntryPrice: 0.05, // Reject illiquid markets with best bid < this
  minBtcMovePercent: 0.03, // Minimum absolute BTC move to trigger (%), was 0.01

  // Fee curve params (for taker fee awareness)
  // fee = C * feeRate * (p * (1-p))^exponent
  feeRate: 0.25, // 5-min crypto markets
  feeExponent: 2,

  // Persistence
  tradeLogFile: `data/trades/btc/${SESSION_ID}.jsonl`,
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
  windowStartEt: Date; // When the 5-min window starts
  windowEndEt: Date; // When the 5-min window ends
  ticker: string;
  takerFeeBps: number;
  acceptingOrders: boolean;
}

interface BinanceTrade {
  price: number;
  timestamp: number;
}

interface OrderBookSnapshot {
  tokenId: string;
  bestBid: number;
  bestAsk: number;
  bidSize: number;
  askSize: number;
}

interface DryRunTrade {
  timestamp: Date;
  market: string;
  ticker: string;
  side: "UP" | "DOWN";
  entryPrice: number;
  theoreticalPayout: number;
  btcPriceAtEntry: number;
  btcPriceAtWindowStart: number;
  windowEnd: Date;
  resolved: boolean;
  won: boolean | null;
  pnl: number;
  fees: number;
}

type SkipReason =
  | "ORDERS_DISABLED"
  | "NO_BTC_PRICE"
  | "TOO_LATE"
  | "NO_START_PRICE"
  | "INVALID_ENTRY_PRICE"
  | "ENTRY_TOO_LOW"
  | "LOW_EDGE"
  | "LOW_BTC_MOVE"
  | "NO_ENTRY_SIGNAL";

// ─── State ───────────────────────────────────────────────────────────────────

const state = {
  // Current BTC price from Binance
  btcPrice: 0,
  btcPriceTimestamp: 0,

  // BTC prices at window boundaries (keyed by ticker)
  windowStartPrices: new Map<string, number>(),
  windowEndPrices: new Map<string, number>(),

  // Active markets
  markets: new Map<string, Market5Min>(),

  // Orderbook snapshots (keyed by tokenId)
  orderbooks: new Map<string, OrderBookSnapshot>(),

  // Trade log
  trades: [] as DryRunTrade[],

  // Markets we already entered (don't double-enter)
  enteredMarkets: new Set<string>(),

  // Running P&L
  totalPnl: 0,
  allTimePnlBase: 0,
  totalTrades: 0,
  wins: 0,
  losses: 0,

  // Market skip telemetry
  skippedMarkets: 0,
  skipCounts: {
    ORDERS_DISABLED: 0,
    NO_BTC_PRICE: 0,
    TOO_LATE: 0,
    NO_START_PRICE: 0,
    INVALID_ENTRY_PRICE: 0,
    ENTRY_TOO_LOW: 0,
    LOW_EDGE: 0,
    LOW_BTC_MOVE: 0,
    NO_ENTRY_SIGNAL: 0,
  } as Record<SkipReason, number>,
  lastSkipReasonByTicker: new Map<string, { reason: SkipReason; detail: string }>(),
};

// ─── Dashboard Buffers ──────────────────────────────────────────────────────

const MAX_PRICE_HISTORY = 600; // 10 min at 1/s
const MAX_LOG_BUFFER = 200;
const MAX_PNL_HISTORY = 300; // 5 min at 1/s

const priceHistory: { t: number; p: number }[] = [];
const pnlHistory: { t: number; pnl: number }[] = [];
const logBuffer: { t: string; cat: string; msg: string }[] = [];
let paused = false;

// ─── Utilities ───────────────────────────────────────────────────────────────

function log(category: string, msg: string) {
  const now = new Date().toISOString().slice(11, 23);
  console.log(`[${now}] [${category}] ${msg}`);
  logBuffer.push({ t: now, cat: category, msg });
  if (logBuffer.length > MAX_LOG_BUFFER) logBuffer.shift();
}

function trackSkip(ticker: string, reason: SkipReason, detail: string) {
  state.lastSkipReasonByTicker.set(ticker, { reason, detail });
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

function loadAllTimePnlBase() {
  const files = [
    ...listJsonlFiles("data/trades/btc"),
    ...listJsonlFiles("data/trades/archive", "trades"),
  ];

  let total = 0;
  let countedTrades = 0;

  for (const file of new Set(files)) {
    if (file === CONFIG.tradeLogFile || !existsSync(file)) continue;

    const content = readFileSync(file, "utf-8").trim();
    if (!content) continue;

    for (const line of content.split("\n")) {
      try {
        const record = JSON.parse(line);
        if (!record.resolved) continue;
        if (record.entryPrice !== undefined && record.entryPrice < CONFIG.minEntryPrice) continue;
        total += record.pnl ?? 0;
        countedTrades++;
      } catch {
        // ignore malformed lines
      }
    }
  }

  state.allTimePnlBase = total;
  log("LOG", `All-time BTC base loaded: $${total.toFixed(4)} across ${countedTrades} trades`);
}

function calculateTakerFee(price: number, shares: number): number {
  // fee = C * feeRate * (p * (1-p))^exponent
  const p = price;
  const fee = shares * CONFIG.feeRate * Math.pow(p * (1 - p), CONFIG.feeExponent);
  return Math.round(fee * 10000) / 10000; // 4 decimal precision
}



// ─── Market Scanner ──────────────────────────────────────────────────────────

async function fetchActiveMarkets(): Promise<Market5Min[]> {
  const markets: Market5Min[] = [];

  // Query for events ending in the future, sorted by soonest-ending first.
  // This puts the currently active 5-min windows at the top of results.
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
    // Only 5-min BTC markets
    if (!title.includes("Bitcoin Up or Down")) continue;

    const ticker: string = event.ticker || "";
    // Only 5-min markets — must match exactly "5m", not "15m" (which contains "5m")
    if (!/\b5m-/.test(ticker)) continue;

    // Extract window start from ticker: "btc-updown-5m-{unix_timestamp}"
    const tickerMatch = ticker.match(/\b5m-(\d+)/);
    if (!tickerMatch) continue;
    const windowStartUnix = parseInt(tickerMatch[1]!) * 1000;
    const windowStart = new Date(windowStartUnix);
    const windowEnd = new Date(windowStartUnix + 5 * 60 * 1000); // +5 minutes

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
        takerFeeBps: m.takerBaseFee || 0,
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
    // Only track markets that haven't ended yet
    if (m.windowEndEt <= now) continue;

    if (!state.markets.has(m.ticker)) {
      newCount++;
    }
    state.markets.set(m.ticker, m);
  }

  // Clean up expired markets
  for (const [ticker, m] of state.markets) {
    if (m.windowEndEt < new Date(now.getTime() - 60_000)) {
      if (!state.enteredMarkets.has(ticker)) {
        const skip = state.lastSkipReasonByTicker.get(ticker) ?? {
          reason: "NO_ENTRY_SIGNAL" as const,
          detail: "No qualifying signal in entry window",
        };
        state.skipCounts[skip.reason]++;
        state.skippedMarkets++;
        log("SKIP", `${ticker} skipped: ${skip.reason} | ${skip.detail}`);
      }

      state.markets.delete(ticker);
      state.enteredMarkets.delete(ticker);
      state.lastSkipReasonByTicker.delete(ticker);
      state.windowStartPrices.delete(ticker);
      state.windowEndPrices.delete(ticker);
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

  ws.on("open", () => {
    log("BINANCE", "Connected");
  });

  ws.on("message", (data: WebSocket.Data) => {
    try {
      const trade = JSON.parse(data.toString());
      state.btcPrice = parseFloat(trade.p);
      state.btcPriceTimestamp = trade.T;
    } catch {
      // ignore parse errors
    }
  });

  ws.on("close", () => {
    log("BINANCE", "Disconnected. Reconnecting in 3s...");
    setTimeout(connectBinance, 3000);
  });

  ws.on("error", (err) => {
    log("BINANCE", `Error: ${err.message}`);
  });
}

// ─── Polymarket Orderbook Feed ───────────────────────────────────────────────

let polyWs: WebSocket | null = null;
let subscribedTokens = new Set<string>();

function connectPolymarketWs() {
  log("POLY-WS", "Connecting to Polymarket orderbook stream...");

  polyWs = new WebSocket(CONFIG.clobWs);

  polyWs.on("open", () => {
    log("POLY-WS", "Connected");
    // Re-subscribe to any tokens we were tracking
    resubscribeAll();
  });

  polyWs.on("message", (data: WebSocket.Data) => {
    try {
      const msg = JSON.parse(data.toString());
      handlePolymarketMessage(msg);
    } catch {
      // ignore
    }
  });

  polyWs.on("close", () => {
    log("POLY-WS", "Disconnected. Reconnecting in 3s...");
    setTimeout(connectPolymarketWs, 3000);
  });

  polyWs.on("error", (err) => {
    log("POLY-WS", `Error: ${err.message}`);
  });
}

function subscribeToTokens(tokenIds: string[]) {
  const newTokens = tokenIds.filter((t) => !subscribedTokens.has(t));
  if (newTokens.length === 0) return;

  for (const t of newTokens) subscribedTokens.add(t);

  if (polyWs?.readyState === WebSocket.OPEN) {
    const msg = JSON.stringify({
      assets_ids: newTokens,
      type: "market",
      custom_feature_enabled: true,
    });
    polyWs.send(msg);
    log("POLY-WS", `Subscribed to ${newTokens.length} new tokens`);
  }
}

function resubscribeAll() {
  if (subscribedTokens.size > 0 && polyWs?.readyState === WebSocket.OPEN) {
    const msg = JSON.stringify({
      assets_ids: [...subscribedTokens],
      type: "market",
      custom_feature_enabled: true,
    });
    polyWs.send(msg);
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

    state.orderbooks.set(msg.asset_id, {
      tokenId: msg.asset_id,
      bestBid,
      bestAsk,
      bidSize,
      askSize,
    });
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
  }
}

// ─── Strategy Engine ─────────────────────────────────────────────────────────

/**
 * Record BTC prices at window boundaries for all tracked markets.
 * This runs every tick (1s) so we capture prices as close to start/end as possible.
 */
function recordWindowPrices() {
  if (state.btcPrice === 0) return;
  const now = new Date();

  for (const [ticker, market] of state.markets) {
    const secondsToStart = (market.windowStartEt.getTime() - now.getTime()) / 1000;
    const secondsToEnd = (market.windowEndEt.getTime() - now.getTime()) / 1000;

    // Record BTC price at window start (first tick after start)
    if (secondsToStart <= 0 && !state.windowStartPrices.has(ticker)) {
      state.windowStartPrices.set(ticker, state.btcPrice);
      log("PRICE", `Window started for ${ticker} | BTC: $${state.btcPrice.toFixed(2)}`);
    }

    // Record BTC price at window end (first tick after end, within 3s tolerance)
    if (secondsToEnd <= 0 && secondsToEnd > -3 && !state.windowEndPrices.has(ticker)) {
      state.windowEndPrices.set(ticker, state.btcPrice);
      log("PRICE", `Window ended for ${ticker} | BTC: $${state.btcPrice.toFixed(2)}`);
    }
  }
}

function evaluateMarkets() {
  const now = new Date();

  for (const [ticker, market] of state.markets) {
    if (state.enteredMarkets.has(ticker)) continue;

    const secondsToEnd = (market.windowEndEt.getTime() - now.getTime()) / 1000;
    const inDecisionWindow =
      secondsToEnd <= CONFIG.entryWindowSeconds && secondsToEnd >= 2;

    if (!market.acceptingOrders) {
      if (inDecisionWindow) {
        trackSkip(ticker, "ORDERS_DISABLED", "Market not accepting orders");
      }
      continue;
    }

    if (state.btcPrice === 0) {
      if (inDecisionWindow) {
        trackSkip(ticker, "NO_BTC_PRICE", "No BTC price available");
      }
      continue;
    }

    // Only enter within the entry window (last N seconds before close)
    if (secondsToEnd > CONFIG.entryWindowSeconds) continue;
    if (secondsToEnd < 2) {
      trackSkip(ticker, "TOO_LATE", `Too close to close (${secondsToEnd.toFixed(2)}s left)`);
      continue;
    }

    const startPrice = state.windowStartPrices.get(ticker);
    if (!startPrice) {
      trackSkip(ticker, "NO_START_PRICE", "Window-start BTC price not captured yet");
      continue;
    }

    // Determine likely direction based on current BTC price vs window start
    const priceDelta = state.btcPrice - startPrice;
    const pctChange = (priceDelta / startPrice) * 100;
    const predictedSide: "UP" | "DOWN" = priceDelta >= 0 ? "UP" : "DOWN";

    // Get current Polymarket prices for the predicted winning side
    const winTokenId = predictedSide === "UP" ? market.upTokenId : market.downTokenId;
    const book = state.orderbooks.get(winTokenId);

    // Use bestAsk as the price we'd pay (taker) or bestBid as maker entry
    let entryPrice: number;
    if (CONFIG.makerMode) {
      // As maker, we post a limit order at a favorable price
      entryPrice = book ? book.bestBid : (predictedSide === "UP" ? market.upPrice : market.downPrice);
    } else {
      // As taker, we cross the spread
      entryPrice = book ? book.bestAsk : (predictedSide === "UP" ? market.upPrice : market.downPrice);
    }

    if (entryPrice <= 0 || entryPrice >= 1) {
      trackSkip(ticker, "INVALID_ENTRY_PRICE", `Invalid entry price ${entryPrice.toFixed(4)}`);
      continue;
    }

    // Reject illiquid markets with absurdly low prices
    if (entryPrice < CONFIG.minEntryPrice) {
      trackSkip(
        ticker,
        "ENTRY_TOO_LOW",
        `Entry $${entryPrice.toFixed(4)} < min $${CONFIG.minEntryPrice.toFixed(4)}`
      );
      continue;
    }

    // Calculate edge: we expect $1 payout, so edge = (1 - entryPrice) / entryPrice
    const grossEdge = ((1 - entryPrice) / entryPrice) * 100;

    // Account for fees
    const shares = CONFIG.positionSizeUsd / entryPrice;
    const fees = CONFIG.makerMode ? 0 : calculateTakerFee(entryPrice, shares);
    const netPayout = shares * 1 - fees; // $1 per share if we win
    const netEdge = ((netPayout - CONFIG.positionSizeUsd) / CONFIG.positionSizeUsd) * 100;

    // Only enter if sufficient edge
    if (netEdge < CONFIG.minEdgePercent) {
      trackSkip(
        ticker,
        "LOW_EDGE",
        `Net edge ${netEdge.toFixed(2)}% < min ${CONFIG.minEdgePercent.toFixed(2)}%`
      );
      continue;
    }

    // Check confidence: larger BTC moves = more likely direction is locked
    const absChange = Math.abs(pctChange);
    if (absChange < CONFIG.minBtcMovePercent) {
      trackSkip(
        ticker,
        "LOW_BTC_MOVE",
        `|BTC move| ${absChange.toFixed(4)}% < min ${CONFIG.minBtcMovePercent.toFixed(4)}%`
      );
      continue;
    }

    // DRY RUN: Log the trade
    state.enteredMarkets.add(ticker);
    state.lastSkipReasonByTicker.delete(ticker);
    const trade: DryRunTrade = {
      timestamp: now,
      market: market.title,
      ticker,
      side: predictedSide,
      entryPrice,
      theoreticalPayout: netPayout,
      btcPriceAtEntry: state.btcPrice,
      btcPriceAtWindowStart: startPrice,
      windowEnd: market.windowEndEt,
      resolved: false,
      won: null,
      pnl: 0,
      fees,
    };
    state.trades.push(trade);

    log("TRADE", `========================================`);
    log("TRADE", `DRY RUN: ${predictedSide} on ${market.title}`);
    log("TRADE", `  Entry price: ${entryPrice.toFixed(4)} (${CONFIG.makerMode ? "MAKER" : "TAKER"})`);
    log("TRADE", `  BTC at start: $${startPrice.toFixed(2)} | Now: $${state.btcPrice.toFixed(2)} (${pctChange >= 0 ? "+" : ""}${pctChange.toFixed(4)}%)`);
    log("TRADE", `  Position: $${CONFIG.positionSizeUsd} -> ${shares.toFixed(2)} shares`);
    log("TRADE", `  Gross edge: ${grossEdge.toFixed(2)}% | Fees: $${fees.toFixed(4)} | Net edge: ${netEdge.toFixed(2)}%`);
    log("TRADE", `  Seconds to resolution: ${secondsToEnd.toFixed(1)}`);
    log("TRADE", `========================================`);
  }
}

// ─── Resolution Checker ──────────────────────────────────────────────────────

function checkResolutions() {
  const now = new Date();

  for (const trade of state.trades) {
    if (trade.resolved) continue;
    if (now < trade.windowEnd) continue;

    // Give 5s buffer for the end price to be captured
    if (now.getTime() - trade.windowEnd.getTime() < 5_000) continue;

    // Use captured end-of-window BTC price for accurate resolution
    const endPrice = state.windowEndPrices.get(trade.ticker);
    if (!endPrice) {
      // If we somehow missed capturing it, fall back to current price
      // but only after 15s to give more time
      if (now.getTime() - trade.windowEnd.getTime() < 15_000) continue;
      log("RESOLVE", `WARNING: No end price captured for ${trade.ticker}, using current BTC price`);
    }

    const btcAtEnd = endPrice ?? state.btcPrice;
    trade.resolved = true;

    // Check actual BTC direction at window end
    const actualDirection = btcAtEnd >= trade.btcPriceAtWindowStart ? "UP" : "DOWN";
    trade.won = trade.side === actualDirection;

    if (trade.won) {
      const payout = trade.theoreticalPayout;
      trade.pnl = payout - CONFIG.positionSizeUsd;
      state.wins++;
    } else {
      trade.pnl = -CONFIG.positionSizeUsd;
      state.losses++;
    }

    state.totalPnl += trade.pnl;
    state.totalTrades++;

    const emoji = trade.won ? "WIN" : "LOSS";
    log("RESOLVE", `${emoji}: ${trade.market}`);
    log("RESOLVE", `  Predicted: ${trade.side} | Actual: ${actualDirection}`);
    log("RESOLVE", `  BTC start: $${trade.btcPriceAtWindowStart.toFixed(2)} | BTC end: $${btcAtEnd.toFixed(2)}`);
    log("RESOLVE", `  P&L: ${trade.pnl >= 0 ? "+" : ""}$${trade.pnl.toFixed(4)}`);
    log("RESOLVE", `  Running total: $${state.totalPnl.toFixed(4)} | W/L: ${state.wins}/${state.losses} | Win%: ${state.totalTrades > 0 ? ((state.wins / state.totalTrades) * 100).toFixed(1) : 0}%`);

    // Persist to trade log
    appendTradeLog(trade);
  }
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

function printDashboard() {
  const now = new Date();
  console.log("\n" + "=".repeat(70));
  console.log("  POLYMARKET 5-MIN BTC BOT (DRY RUN)");
  console.log("=".repeat(70));
  console.log(`  Time:         ${now.toISOString()}`);
  console.log(`  BTC Price:    $${state.btcPrice.toFixed(2)}`);
  console.log(`  Active Mkts:  ${state.markets.size}`);
  console.log(`  Subscribed:   ${subscribedTokens.size} tokens`);
  console.log(`  Mode:         ${CONFIG.makerMode ? "MAKER (0 fees)" : "TAKER (fee curve)"}`);
  console.log("─".repeat(70));
  console.log(`  Total Trades: ${state.totalTrades}`);
  console.log(`  Skipped Mkts: ${state.skippedMarkets}`);
  console.log(`  Wins:         ${state.wins}`);
  console.log(`  Losses:       ${state.losses}`);
  console.log(`  Win Rate:     ${state.totalTrades > 0 ? ((state.wins / state.totalTrades) * 100).toFixed(1) : 0}%`);
  console.log(`  Total P&L:    ${state.totalPnl >= 0 ? "+" : ""}$${state.totalPnl.toFixed(4)}`);
  const skipSummary = Object.entries(state.skipCounts)
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => `${reason}:${count}`)
    .join(" | ");
  if (skipSummary) {
    console.log(`  Skip Reasons: ${skipSummary}`);
  }
  console.log("─".repeat(70));

  // Show upcoming markets (next 5 minutes)
  const upcoming: Market5Min[] = [];
  for (const [, m] of state.markets) {
    const secsToEnd = (m.windowEndEt.getTime() - now.getTime()) / 1000;
    if (secsToEnd > 0 && secsToEnd < 300) {
      upcoming.push(m);
    }
  }
  upcoming.sort((a, b) => a.windowEndEt.getTime() - b.windowEndEt.getTime());

  if (upcoming.length > 0) {
    console.log("  Upcoming windows (next 5 min):");
    for (const m of upcoming.slice(0, 5)) {
      const secsLeft = Math.round((m.windowEndEt.getTime() - now.getTime()) / 1000);
      const startP = state.windowStartPrices.get(m.ticker);
      const direction = startP && state.btcPrice >= startP ? "UP" : startP ? "DOWN" : "??";
      const entered = state.enteredMarkets.has(m.ticker) ? " [ENTERED]" : "";
      console.log(`    ${m.ticker} | ${secsLeft}s left | Direction: ${direction} | Up: ${m.upPrice} Down: ${m.downPrice}${entered}`);
    }
  } else {
    console.log("  No markets closing in the next 5 minutes.");
  }

  // Show pending trades
  const pending = state.trades.filter((t) => !t.resolved);
  if (pending.length > 0) {
    console.log("  Pending trades:");
    for (const t of pending) {
      const secsLeft = Math.round((t.windowEnd.getTime() - now.getTime()) / 1000);
      console.log(`    ${t.side} @ ${t.entryPrice.toFixed(4)} | ${secsLeft}s to resolve | ${t.market.slice(0, 50)}`);
    }
  }

  console.log("=".repeat(70) + "\n");
}

// ─── Trade Persistence ──────────────────────────────────────────────────────

function appendTradeLog(trade: DryRunTrade) {
  const record = {
    sessionId: SESSION_ID,
    timestamp: trade.timestamp.toISOString(),
    market: trade.market,
    ticker: trade.ticker,
    side: trade.side,
    entryPrice: trade.entryPrice,
    theoreticalPayout: trade.theoreticalPayout,
    btcPriceAtEntry: trade.btcPriceAtEntry,
    btcPriceAtWindowStart: trade.btcPriceAtWindowStart,
    windowEnd: trade.windowEnd.toISOString(),
    resolved: trade.resolved,
    won: trade.won,
    pnl: trade.pnl,
    fees: trade.fees,
  };
  try {
    ensureTradeLogDir();
    writeFileSync(CONFIG.tradeLogFile, JSON.stringify(record) + "\n", { flag: "a" });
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
    let wins = 0, losses = 0, totalPnl = 0;
    let skippedSubPenny = 0;
    for (const line of lines) {
      const record = JSON.parse(line);
      if (record.resolved) {
        // Skip trades with sub-minEntryPrice entries — these were from before
        // the minEntryPrice guard and have wildly inflated P&L
        if (record.entryPrice !== undefined && record.entryPrice < CONFIG.minEntryPrice) {
          skippedSubPenny++;
          // Still mark as entered to prevent re-entry
          if (record.ticker) state.enteredMarkets.add(record.ticker);
          continue;
        }
        if (record.won) wins++;
        else losses++;
        totalPnl += record.pnl;
      }
      // Mark tickers as already entered so restarts don't double-trade
      if (record.ticker) {
        state.enteredMarkets.add(record.ticker);
      }
    }

    // Restore stats to state so dashboard shows cumulative totals
    state.wins = wins;
    state.losses = losses;
    state.totalPnl = totalPnl;
    state.totalTrades = wins + losses;

    log("LOG", `Restored ${lines.length} historical trades: W/L ${wins}/${losses} | P&L $${totalPnl.toFixed(4)}${skippedSubPenny > 0 ? ` (skipped ${skippedSubPenny} sub-penny)` : ""}`);
    log("LOG", `Restored ${state.enteredMarkets.size} entered market tickers`);
  } catch (err) {
    log("LOG", `Failed to read trade log: ${err}`);
  }
}

// ─── Graceful Shutdown ──────────────────────────────────────────────────────

function shutdown() {
  console.log("\n");
  log("SHUTDOWN", "Shutting down...");

  // Print final stats
  log("SHUTDOWN", `Final stats: ${state.totalTrades} trades | W/L: ${state.wins}/${state.losses}`);
  log("SHUTDOWN", `Win rate: ${state.totalTrades > 0 ? ((state.wins / state.totalTrades) * 100).toFixed(1) : 0}%`);
  log("SHUTDOWN", `Total P&L: ${state.totalPnl >= 0 ? "+" : ""}$${state.totalPnl.toFixed(4)}`);
  log("SHUTDOWN", `Trade log saved to ${CONFIG.tradeLogFile}`);

  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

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
    default:
      log("CONTROL", `Unknown control message: ${msg.type}`);
  }
}

// ─── WebSocket Broadcast Server ──────────────────────────────────────────────

const BROADCAST_PORT = 3001;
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
    // Send current state immediately
    ws.send(JSON.stringify(buildBroadcastState()));

    // Handle control messages from dashboard
    ws.on("message", (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString());
        handleControlMessage(msg);
      } catch {
        // ignore parse errors
      }
    });

    ws.on("close", () => log("WS-BROADCAST", "Dashboard client disconnected"));
  });
}

function buildBroadcastState() {
  const now = new Date();

  // Find the current/next window
  let currentWindow: any = null;
  let currentWindowSkip: { reason: SkipReason; detail: string } | null = null;
  const upcoming: Market5Min[] = [];

  for (const [, m] of state.markets) {
    const secsToEnd = (m.windowEndEt.getTime() - now.getTime()) / 1000;
    if (secsToEnd > 0 && secsToEnd < 600) {
      upcoming.push(m);
    }
  }
  upcoming.sort((a, b) => a.windowEndEt.getTime() - b.windowEndEt.getTime());

  if (upcoming.length > 0) {
    const m = upcoming[0]!;
    const secsLeft = Math.round((m.windowEndEt.getTime() - now.getTime()) / 1000);
    const startP = state.windowStartPrices.get(m.ticker);
    const direction = startP && state.btcPrice >= startP ? "UP" : startP ? "DOWN" : null;
    const entered = state.enteredMarkets.has(m.ticker);

    currentWindow = {
      ticker: m.ticker,
      secondsLeft: secsLeft,
      btcAtStart: startP ?? null,
      direction,
      upPrice: m.upPrice,
      downPrice: m.downPrice,
      entered,
    };

    if (!entered) {
      currentWindowSkip = state.lastSkipReasonByTicker.get(m.ticker) ?? null;
    }
  }

  // Upcoming windows (next 5)
  const upcomingWindows = upcoming.slice(0, 8).map((m) => {
    const secsLeft = Math.round((m.windowEndEt.getTime() - now.getTime()) / 1000);
    const startP = state.windowStartPrices.get(m.ticker);
    const direction = startP && state.btcPrice >= startP ? "UP" : startP ? "DOWN" : null;
    return {
      ticker: m.ticker,
      secondsLeft: secsLeft,
      btcAtStart: startP ?? null,
      direction,
      upPrice: m.upPrice,
      downPrice: m.downPrice,
      entered: state.enteredMarkets.has(m.ticker),
    };
  });

  // Pending trades
  const pendingTrades = state.trades
    .filter((t) => !t.resolved)
    .map((t) => ({
      ticker: t.ticker,
      side: t.side,
      entryPrice: t.entryPrice,
      btcPriceAtEntry: t.btcPriceAtEntry,
      btcPriceAtWindowStart: t.btcPriceAtWindowStart,
      secondsToResolve: Math.round((t.windowEnd.getTime() - now.getTime()) / 1000),
    }));

  // Recent resolved trades (last 20)
  const recentTrades = state.trades
    .filter((t) => t.resolved)
    .slice(-20)
    .reverse()
    .map((t) => ({
      timestamp: t.timestamp instanceof Date ? t.timestamp.toISOString() : t.timestamp,
      ticker: t.ticker,
      side: t.side,
      entryPrice: t.entryPrice,
      won: t.won,
      pnl: t.pnl,
      fees: t.fees,
    }));

  return {
    type: "btc-state",
    timestamp: now.toISOString(),
    sessionStartedAt: SESSION_STARTED_AT,
    btcPrice: state.btcPrice,
    activeMarkets: state.markets.size,
    subscribedTokens: subscribedTokens.size,
    makerMode: CONFIG.makerMode,
    currentWindow,
    upcomingWindows,
    stats: {
      totalTrades: state.totalTrades,
      wins: state.wins,
      losses: state.losses,
      totalPnl: state.totalPnl,
      sessionPnl: state.totalPnl,
      allTimePnl: state.allTimePnlBase + state.totalPnl,
      winRate: state.totalTrades > 0 ? state.wins / state.totalTrades : 0,
    },
    pendingTrades,
    recentTrades,
    currentWindowSkip,
    skipStats: {
      skippedMarkets: state.skippedMarkets,
      counts: state.skipCounts,
    },
    // V2 fields for dashboard
    priceHistory,
    pnlHistory,
    logs: logBuffer,
    paused,
    config: {
      entryWindowSeconds: CONFIG.entryWindowSeconds,
      minEdgePercent: CONFIG.minEdgePercent,
      positionSizeUsd: CONFIG.positionSizeUsd,
      makerMode: CONFIG.makerMode,
      minEntryPrice: CONFIG.minEntryPrice,
      minBtcMovePercent: CONFIG.minBtcMovePercent,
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

// ─── Main Loop ───────────────────────────────────────────────────────────────

async function main() {
  console.log("\n");
  ensureTradeLogDir();
  log("BOOT", "Starting Polymarket 5-Min BTC Bot (DRY RUN MODE)");
  log("BOOT", `Strategy: Enter ${CONFIG.entryWindowSeconds}s before window close`);
  log("BOOT", `Mode: ${CONFIG.makerMode ? "MAKER (0 fees)" : "TAKER"}`);
  log("BOOT", `Position size: $${CONFIG.positionSizeUsd} per trade`);
  log("BOOT", `Min edge: ${CONFIG.minEdgePercent}%`);
  log("BOOT", `Trade log: ${CONFIG.tradeLogFile}`);
  log("BOOT", "");

  loadAllTimePnlBase();

  // 0. Load historical trade stats
  loadTradeStats();

  // 0.5. Start broadcast server for dashboard
  startBroadcastServer();

  // 1. Connect to price feeds
  connectBinance();
  connectPolymarketWs();

  // 2. Wait for BTC price to be available
  log("BOOT", "Waiting for Binance price feed...");
  while (state.btcPrice === 0) {
    await new Promise((r) => setTimeout(r, 500));
  }
  log("BOOT", `BTC price: $${state.btcPrice.toFixed(2)}`);

  // 3. Initial market scan
  log("BOOT", "Scanning for active 5-min BTC markets...");
  await scanMarkets();
  log("BOOT", `Found ${state.markets.size} active markets`);

  // 4. Subscribe to all current market tokens (batched)
  const allTokens: string[] = [];
  for (const [, m] of state.markets) {
    allTokens.push(m.upTokenId, m.downTokenId);
  }
  subscribeToTokens(allTokens);

  // 5. Start the main loops
  // Market scanner (every 15s)
  setInterval(async () => {
    await scanMarkets();
    // Subscribe to any new tokens (batched)
    const tokens: string[] = [];
    for (const [, m] of state.markets) {
      tokens.push(m.upTokenId, m.downTokenId);
    }
    subscribeToTokens(tokens);
  }, CONFIG.scanIntervalMs);

  // Strategy evaluator (every 1s)
  setInterval(() => {
    recordWindowPrices();

    // Record BTC price history for chart
    if (state.btcPrice > 0) {
      priceHistory.push({ t: Date.now(), p: state.btcPrice });
      if (priceHistory.length > MAX_PRICE_HISTORY) priceHistory.shift();
    }

    // Record P&L history for equity curve
    pnlHistory.push({ t: Date.now(), pnl: state.totalPnl });
    if (pnlHistory.length > MAX_PNL_HISTORY) pnlHistory.shift();

    // Only trade if not paused
    if (!paused) {
      evaluateMarkets();
    }

    checkResolutions();
    broadcastState();
  }, 1000);

  // Dashboard (every 30s)
  setInterval(() => {
    printDashboard();
  }, 30_000);

  // Print initial dashboard
  setTimeout(() => printDashboard(), 5000);

  log("BOOT", "Bot is running. Press Ctrl+C to stop.\n");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
