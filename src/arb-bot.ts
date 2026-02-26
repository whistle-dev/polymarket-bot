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

  // Strategy params
  scanIntervalMs: 30_000, // How often to re-scan for new markets
  arbThreshold: 1.0, // Combined ask price must be below this for arb (1.0 for fee-free markets)
  arbThresholdWithFees: 0.98, // For markets with 2% fee on winning payout
  minArbCents: 0.5, // Minimum gap in cents to trigger a trade
  positionSizeUsd: 5_000, // Simulated position size per side
  maxPagestoScan: 10, // How many pages of events to scan (500 per page)
  maxWsTokens: 1_000, // Max tokens to subscribe via WebSocket (top by volume)
  minLiquidity: 5, // Minimum shares available on both sides to trigger trade

  // Persistence
  tradeLogFile: `data/trades/arb/${SESSION_ID}.jsonl`,
};

// ─── Types ───────────────────────────────────────────────────────────────────

interface MatchMarket {
  eventId: string;
  eventTitle: string;
  conditionId: string;
  question: string;
  outcomeA: string;
  outcomeB: string;
  tokenIdA: string;
  tokenIdB: string;
  priceA: number;
  priceB: number;
  endDate: string;
  volume: number;
  feesEnabled: boolean;
  acceptingOrders: boolean;
}

interface OrderBook {
  bestBid: number;
  bestAsk: number;
  bestBidSize: number;
  bestAskSize: number;
  levels: { price: number; size: number }[];
}

interface ArbOpportunity {
  timestamp: Date;
  market: MatchMarket;
  bestAskA: number;
  bestAskB: number;
  combinedAsk: number;
  gap: number; // how much below threshold
  maxShares: number; // limited by smallest ask size
  liquidityA: number;
  liquidityB: number;
}

interface ArbTrade {
  timestamp: string;
  eventTitle: string;
  question: string;
  outcomeA: string;
  outcomeB: string;
  askA: number;
  askB: number;
  combinedCost: number;
  gap: number;
  shares: number;
  theoreticalProfit: number;
  resolved: boolean;
  actualProfit: number | null;
}

// ─── State ───────────────────────────────────────────────────────────────────

const state = {
  // All discovered match markets
  markets: new Map<string, MatchMarket>(),

  // Order books (keyed by tokenId)
  orderbooks: new Map<string, OrderBook>(),

  // Arb opportunities detected
  opportunities: [] as ArbOpportunity[],

  // Simulated trades
  trades: [] as ArbTrade[],

  // Markets we already traded (don't double-enter)
  enteredMarkets: new Set<string>(),

  // Cooldown: timestamp of last arb entry per market (prevent rapid re-entry)
  lastEntryTime: new Map<string, number>(),

  // Stats
  totalArbs: 0,
  totalProfit: 0,
  allTimeProfitBase: 0,
  scanCount: 0,
};

// ─── Utilities ───────────────────────────────────────────────────────────────

const MAX_LOG_BUFFER = 200;
const MAX_PNL_HISTORY = 300;

const logBuffer: { t: string; cat: string; msg: string }[] = [];
const pnlHistory: { t: number; pnl: number }[] = [];
let paused = false;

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

function loadAllTimeProfitBase() {
  const files = [
    ...listJsonlFiles("data/trades/arb"),
    ...listJsonlFiles("data/trades/archive", "arb-trades"),
    "arb-trades.jsonl", // legacy root path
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
        if (typeof record.actualProfit !== "number") continue;
        total += record.actualProfit;
        count++;
      } catch {
        // ignore malformed lines
      }
    }
  }

  state.allTimeProfitBase = total;
  log("LOG", `All-time ARB base loaded: $${total.toFixed(2)} across ${count} trades`);
}

function parseOrderBook(data: any): OrderBook {
  const bids: { price: number; size: number }[] = (data.bids || []).map((b: any) => ({
    price: parseFloat(b.price),
    size: parseFloat(b.size),
  }));
  const asks: { price: number; size: number }[] = (data.asks || []).map((a: any) => ({
    price: parseFloat(a.price),
    size: parseFloat(a.size),
  }));

  // CLOB API: bids sorted ascending (last = best bid), asks sorted descending (last = best ask)
  const bestBid = bids.length > 0 ? bids[bids.length - 1]!.price : 0;
  const bestBidSize = bids.length > 0 ? bids[bids.length - 1]!.size : 0;
  const bestAsk = asks.length > 0 ? asks[asks.length - 1]!.price : 1;
  const bestAskSize = asks.length > 0 ? asks[asks.length - 1]!.size : 0;

  return { bestBid, bestAsk, bestBidSize, bestAskSize, levels: asks };
}

// ─── Market Scanner ──────────────────────────────────────────────────────────

async function fetchMatchMarkets(offset: number): Promise<MatchMarket[]> {
  const url = `${CONFIG.gammaApi}/events?active=true&closed=false&limit=500&offset=${offset}`;

  try {
    const resp = await fetch(url);
    if (!resp.ok) {
      log("SCANNER", `API error at offset ${offset}: ${resp.status}`);
      return [];
    }

    const events: any[] = await resp.json();
    const markets: MatchMarket[] = [];

    for (const event of events) {
      for (const m of event.markets || []) {
        if (!m.acceptingOrders) continue;

        const outcomes: string[] = JSON.parse(m.outcomes || "[]");
        const prices: string[] = JSON.parse(m.outcomePrices || "[]");
        const tokenIds: string[] = JSON.parse(m.clobTokenIds || "[]");

        // Binary match: exactly 2 non-Yes/No outcomes
        if (outcomes.length !== 2 || tokenIds.length !== 2) continue;
        if (outcomes[0] === "Yes" && outcomes[1] === "No") continue;
        if (outcomes[0] === "Over" && outcomes[1] === "Under") continue;

        // Filter out spread/handicap/totals markets (not proper binary match outcomes)
        const question = (m.question || "").toLowerCase();
        if (question.includes("spread") || question.includes("handicap") || 
            question.includes("total points") || question.includes("over/under")) continue;

        const p0 = parseFloat(prices[0] ?? "0.5") || 0.5;
        const p1 = parseFloat(prices[1] ?? "0.5") || 0.5;

        markets.push({
          eventId: event.id,
          eventTitle: event.title || "",
          conditionId: m.conditionId,
          question: m.question || "",
          outcomeA: outcomes[0]!,
          outcomeB: outcomes[1]!,
          tokenIdA: tokenIds[0]!,
          tokenIdB: tokenIds[1]!,
          priceA: p0,
          priceB: p1,
          endDate: m.endDate || "",
          volume: parseFloat(m.volume || "0") || 0,
          feesEnabled: m.feesEnabled || false,
          acceptingOrders: m.acceptingOrders,
        });
      }
    }

    return markets;
  } catch (err) {
    log("SCANNER", `Fetch error at offset ${offset}: ${err}`);
    return [];
  }
}

async function scanAllMarkets() {
  state.scanCount++;
  log("SCANNER", `Scan #${state.scanCount}: Fetching match markets...`);

  let totalNew = 0;
  for (let page = 0; page < CONFIG.maxPagestoScan; page++) {
    const offset = page * 500;
    const markets = await fetchMatchMarkets(offset);

    if (markets.length === 0 && page > 0) break; // no more events

    for (const m of markets) {
      const key = m.conditionId;
      if (!state.markets.has(key)) {
        totalNew++;
      }
      state.markets.set(key, m);
    }
  }

  // Remove markets that are no longer accepting orders or have ended
  const now = new Date();
  for (const [key, m] of state.markets) {
    const endDate = new Date(m.endDate);
    if (endDate < now || !m.acceptingOrders) {
      state.markets.delete(key);
      state.enteredMarkets.delete(key);
    }
  }

  log("SCANNER", `Found ${totalNew} new markets. Total tracked: ${state.markets.size}`);
}

// ─── Order Book Fetcher ──────────────────────────────────────────────────────

async function fetchOrderBook(tokenId: string): Promise<OrderBook | null> {
  try {
    const resp = await fetch(`${CONFIG.clobApi}/book?token_id=${tokenId}`);
    if (!resp.ok) return null;
    const data = await resp.json();
    return parseOrderBook(data);
  } catch {
    return null;
  }
}

// ─── WebSocket Order Book Feed ───────────────────────────────────────────────

let polyWs: WebSocket | null = null;
let subscribedTokens = new Set<string>();

function connectPolymarketWs() {
  log("WS", "Connecting to Polymarket orderbook stream...");

  polyWs = new WebSocket(CONFIG.clobWs);

  polyWs.on("open", () => {
    log("WS", "Connected");
    resubscribeAll();
  });

  polyWs.on("message", (data: WebSocket.Data) => {
    try {
      const msg = JSON.parse(data.toString());
      handleWsMessage(msg);
    } catch {
      // ignore parse errors
    }
  });

  polyWs.on("close", () => {
    log("WS", "Disconnected. Reconnecting in 3s...");
    setTimeout(connectPolymarketWs, 3000);
  });

  polyWs.on("error", (err) => {
    log("WS", `Error: ${err.message}`);
  });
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
    log("WS", `Subscribed to ${newTokens.length} new tokens (total: ${subscribedTokens.size})`);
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
    log("WS", `Re-subscribed to ${subscribedTokens.size} tokens`);
  }
}

function handleWsMessage(msg: any) {
  if (msg.event_type === "book") {
    const book = parseOrderBook(msg);
    state.orderbooks.set(msg.asset_id, book);
    // Check for arb on every book update
    checkArbForToken(msg.asset_id);
  } else if (msg.event_type === "price_change") {
    for (const pc of msg.price_changes || []) {
      const existing = state.orderbooks.get(pc.asset_id);
      if (existing && pc.best_bid && pc.best_ask) {
        existing.bestBid = parseFloat(pc.best_bid);
        existing.bestAsk = parseFloat(pc.best_ask);
        checkArbForToken(pc.asset_id);
      }
    }
  } else if (msg.event_type === "best_bid_ask") {
    const existing = state.orderbooks.get(msg.asset_id) || {
      bestBid: 0,
      bestAsk: 1,
      bestBidSize: 0,
      bestAskSize: 0,
      levels: [],
    };
    existing.bestBid = parseFloat(msg.best_bid || "0");
    existing.bestAsk = parseFloat(msg.best_ask || "1");
    state.orderbooks.set(msg.asset_id, existing);
    checkArbForToken(msg.asset_id);
  }
}

// ─── Arb Detection Engine ────────────────────────────────────────────────────

function checkArbForToken(tokenId: string) {
  if (paused) return;

  // Find which market this token belongs to
  for (const [key, market] of state.markets) {
    if (market.tokenIdA !== tokenId && market.tokenIdB !== tokenId) continue;
    if (state.enteredMarkets.has(key)) continue;

    // Need BOTH order books to evaluate
    const bookA = state.orderbooks.get(market.tokenIdA);
    const bookB = state.orderbooks.get(market.tokenIdB);
    if (!bookA || !bookB) continue;

    checkArbOpportunity(key, market, bookA, bookB);
    break;
  }
}

function checkArbOpportunity(
  key: string,
  market: MatchMarket,
  bookA: OrderBook,
  bookB: OrderBook
) {
  // --- YES ARB: buy both sides ---
  // Combined ask < threshold → buy A + B, one pays $1
  const combinedAsk = bookA.bestAsk + bookB.bestAsk;
  const threshold = market.feesEnabled ? CONFIG.arbThresholdWithFees : CONFIG.arbThreshold;
  const gap = threshold - combinedAsk;

  if (gap >= CONFIG.minArbCents / 100) {
    // ARB FOUND!
    const maxShares = Math.min(bookA.bestAskSize, bookB.bestAskSize);

    // Skip if insufficient liquidity on either side
    if (maxShares < CONFIG.minLiquidity) {
      log(
        "ARB",
        `Arb signal but LOW LIQUIDITY: ${market.question} | Combined: ${combinedAsk.toFixed(4)} | Gap: ${(gap * 100).toFixed(2)}c | Shares: ${maxShares.toFixed(2)} < min ${CONFIG.minLiquidity}`
      );
      return;
    }

    // Double-check we haven't already entered (guard against race conditions)
    if (state.enteredMarkets.has(key)) return;

    const opp: ArbOpportunity = {
      timestamp: new Date(),
      market,
      bestAskA: bookA.bestAsk,
      bestAskB: bookB.bestAsk,
      combinedAsk,
      gap,
      maxShares,
      liquidityA: bookA.bestAskSize,
      liquidityB: bookB.bestAskSize,
    };
    state.opportunities.push(opp);

    executeDryRunArb(key, opp);
  }

  // --- NO ARB: combined bids > $1 → sell both sides ---
  // (Equivalent to: if you held both tokens, sell for > $1 combined)
  const combinedBid = bookA.bestBid + bookB.bestBid;
  const noGap = combinedBid - (market.feesEnabled ? 1.02 : 1.0);

  if (noGap >= CONFIG.minArbCents / 100) {
    log(
      "ARB-NO",
      `NO-ARB detected: ${market.question} | Combined bids: ${combinedBid.toFixed(4)} | Gap: ${(noGap * 100).toFixed(2)}c`
    );
    // In dry-run, we'd need to already hold tokens to execute NO arb
    // For now just log it as a signal
  }
}

// ─── Dry-Run Execution ──────────────────────────────────────────────────────

function executeDryRunArb(key: string, opp: ArbOpportunity) {
  // Cooldown: don't re-enter same market within 60s
  const lastEntry = state.lastEntryTime.get(key);
  if (lastEntry && Date.now() - lastEntry < 60_000) return;

  state.enteredMarkets.add(key);
  state.lastEntryTime.set(key, Date.now());

  const shares = Math.min(
    opp.maxShares,
    CONFIG.positionSizeUsd / opp.combinedAsk
  );
  const costPerPair = opp.combinedAsk;
  const totalCost = shares * costPerPair;
  const payout = shares * 1.0; // one side pays $1
  // For fee-enabled markets, fee is max ~0.44% on newer sports (NCAAB, Serie A)
  // Use conservative 2% estimate for fee-enabled markets
  const fees = opp.market.feesEnabled ? payout * 0.02 : 0;
  const profit = payout - fees - totalCost;

  const trade: ArbTrade = {
    timestamp: new Date().toISOString(),
    eventTitle: opp.market.eventTitle,
    question: opp.market.question,
    outcomeA: opp.market.outcomeA,
    outcomeB: opp.market.outcomeB,
    askA: opp.bestAskA,
    askB: opp.bestAskB,
    combinedCost: costPerPair,
    gap: opp.gap,
    shares,
    theoreticalProfit: profit,
    resolved: true, // arb is risk-free, resolve immediately
    actualProfit: profit,
  };
  state.trades.push(trade);
  state.totalArbs++;
  state.totalProfit += profit;

  // Persist
  appendTradeLog(trade);

  log("ARB", `${"=".repeat(60)}`);
  log("ARB", `ARB DETECTED: ${opp.market.question}`);
  log("ARB", `  ${opp.market.outcomeA} ask: $${opp.bestAskA.toFixed(4)}`);
  log("ARB", `  ${opp.market.outcomeB} ask: $${opp.bestAskB.toFixed(4)}`);
  log("ARB", `  Combined: $${costPerPair.toFixed(4)} | Gap: ${(opp.gap * 100).toFixed(2)}c`);
  log("ARB", `  Shares: ${shares.toFixed(2)} | Cost: $${totalCost.toFixed(2)}`);
  log("ARB", `  Fees: $${fees.toFixed(2)} | Profit: $${profit.toFixed(2)}`);
  log(
    "ARB",
    `  Liquidity: ${opp.liquidityA.toFixed(0)} / ${opp.liquidityB.toFixed(0)} shares`
  );
  log("ARB", `  Running total: ${state.totalArbs} arbs | $${state.totalProfit.toFixed(2)} profit`);
  log("ARB", `${"=".repeat(60)}`);
}

// ─── Periodic Order Book Polling ─────────────────────────────────────────────
// WebSocket gives real-time updates, but we also poll periodically
// to catch any markets not yet subscribed via WS

async function pollOrderBooks() {
  const markets = [...state.markets.values()];
  let arbsFound = 0;

  for (const market of markets) {
    const key = market.conditionId;
    if (state.enteredMarkets.has(key)) continue;

    // Only poll if we don't have recent WS data
    const hasWsData =
      state.orderbooks.has(market.tokenIdA) && state.orderbooks.has(market.tokenIdB);

    if (!hasWsData) {
      // Fetch order books via REST
      const [bookA, bookB] = await Promise.all([
        fetchOrderBook(market.tokenIdA),
        fetchOrderBook(market.tokenIdB),
      ]);

      if (bookA) state.orderbooks.set(market.tokenIdA, bookA);
      if (bookB) state.orderbooks.set(market.tokenIdB, bookB);
    }

    const bookA = state.orderbooks.get(market.tokenIdA);
    const bookB = state.orderbooks.get(market.tokenIdB);
    if (!bookA || !bookB) continue;

    const combinedAsk = bookA.bestAsk + bookB.bestAsk;
    const threshold = market.feesEnabled ? CONFIG.arbThresholdWithFees : CONFIG.arbThreshold;
    const gap = threshold - combinedAsk;

    if (gap >= CONFIG.minArbCents / 100) {
      arbsFound++;
      if (!state.enteredMarkets.has(key)) {
        checkArbOpportunity(key, market, bookA, bookB);
      }
    }
  }

  if (arbsFound > 0) {
    log("POLL", `Found ${arbsFound} arb opportunities in polling pass`);
  }
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

function printDashboard() {
  const now = new Date();
  console.log("\n" + "=".repeat(70));
  console.log("  POLYMARKET SPORTS ARB BOT (DRY RUN)");
  console.log("=".repeat(70));
  console.log(`  Time:             ${now.toISOString()}`);
  console.log(`  Match Markets:    ${state.markets.size}`);
  console.log(`  WS Tokens:        ${subscribedTokens.size}`);
  console.log(`  Order Books:      ${state.orderbooks.size}`);
  console.log(`  Scan Count:       ${state.scanCount}`);
  console.log("-".repeat(70));
  console.log(`  Arbs Detected:    ${state.totalArbs}`);
  console.log(`  Total Profit:     $${state.totalProfit.toFixed(2)}`);
  console.log(`  Avg Profit/Arb:   $${state.totalArbs > 0 ? (state.totalProfit / state.totalArbs).toFixed(2) : "0.00"}`);
  console.log("-".repeat(70));

  // Show top markets by volume with current spreads
  const marketsWithBooks: {
    market: MatchMarket;
    combinedAsk: number;
    gap: number;
  }[] = [];

  for (const [, m] of state.markets) {
    const bookA = state.orderbooks.get(m.tokenIdA);
    const bookB = state.orderbooks.get(m.tokenIdB);
    if (bookA && bookB) {
      const combined = bookA.bestAsk + bookB.bestAsk;
      const threshold = m.feesEnabled ? CONFIG.arbThresholdWithFees : CONFIG.arbThreshold;
      marketsWithBooks.push({
        market: m,
        combinedAsk: combined,
        gap: threshold - combined,
      });
    }
  }

  // Sort by gap (closest to arb)
  marketsWithBooks.sort((a, b) => b.gap - a.gap);

  console.log("  Closest to arb (top 10):");
  for (const item of marketsWithBooks.slice(0, 10)) {
    const m = item.market;
    const bookA = state.orderbooks.get(m.tokenIdA)!;
    const bookB = state.orderbooks.get(m.tokenIdB)!;
    const entered = state.enteredMarkets.has(m.conditionId) ? " [TRADED]" : "";
    console.log(
      `    ${m.question.slice(0, 45).padEnd(45)} | ` +
        `A: ${bookA.bestAsk.toFixed(2)} B: ${bookB.bestAsk.toFixed(2)} | ` +
        `Sum: ${item.combinedAsk.toFixed(4)} | ` +
        `Gap: ${(item.gap * 100).toFixed(2)}c${entered}`
    );
  }

  if (marketsWithBooks.length === 0) {
    console.log("    No order book data yet...");
  }

  // Show recent trades
  if (state.trades.length > 0) {
    console.log("-".repeat(70));
    console.log("  Recent trades:");
    for (const t of state.trades.slice(-5)) {
      console.log(
        `    ${t.timestamp.slice(11, 19)} | ${t.question.slice(0, 40)} | ` +
          `$${t.combinedCost.toFixed(4)} | +$${t.theoreticalProfit?.toFixed(2)}`
      );
    }
  }

  console.log("=".repeat(70) + "\n");
}

// ─── Trade Persistence ──────────────────────────────────────────────────────

function appendTradeLog(trade: ArbTrade) {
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
    let totalProfit = 0;
    let arbCount = 0;
    for (const line of lines) {
      const record = JSON.parse(line);
      if (typeof record.actualProfit === "number") {
        totalProfit += record.actualProfit;
        arbCount++;
      }
    }

    // Restore stats to state so dashboard shows cumulative totals
    state.totalProfit = totalProfit;
    state.totalArbs = arbCount;

    // Note: we don't restore enteredMarkets because arb opportunities are ephemeral.
    // The same market can have multiple arb windows as prices shift.
    // However, we DO want to prevent duplicate entries within the same scan cycle.
    log("LOG", `Restored ${arbCount} historical arb trades | Total profit: $${totalProfit.toFixed(2)}`);
  } catch (err) {
    log("LOG", `Failed to read trade log: ${err}`);
  }
}

// ─── Graceful Shutdown ──────────────────────────────────────────────────────

function shutdown() {
  console.log("\n");
  log("SHUTDOWN", "Shutting down...");
  log("SHUTDOWN", `Final stats: ${state.totalArbs} arbs detected`);
  log("SHUTDOWN", `Total profit: $${state.totalProfit.toFixed(2)}`);
  log("SHUTDOWN", `Trade log: ${CONFIG.tradeLogFile}`);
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

const BROADCAST_PORT = 3002;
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
  // Build closest-to-arb list
  const marketsWithBooks: {
    question: string;
    eventTitle: string;
    outcomeA: string;
    outcomeB: string;
    askA: number;
    askB: number;
    combinedAsk: number;
    gap: number;
    volume: number;
    entered: boolean;
    liquidityA: number;
    liquidityB: number;
  }[] = [];

  for (const [, m] of state.markets) {
    const bookA = state.orderbooks.get(m.tokenIdA);
    const bookB = state.orderbooks.get(m.tokenIdB);
    if (bookA && bookB) {
      const combined = bookA.bestAsk + bookB.bestAsk;
      const threshold = m.feesEnabled ? CONFIG.arbThresholdWithFees : CONFIG.arbThreshold;
      marketsWithBooks.push({
        question: m.question,
        eventTitle: m.eventTitle,
        outcomeA: m.outcomeA,
        outcomeB: m.outcomeB,
        askA: bookA.bestAsk,
        askB: bookB.bestAsk,
        combinedAsk: combined,
        gap: threshold - combined,
        volume: m.volume,
        entered: state.enteredMarkets.has(m.conditionId),
        liquidityA: bookA.bestAskSize,
        liquidityB: bookB.bestAskSize,
      });
    }
  }

  marketsWithBooks.sort((a, b) => b.gap - a.gap);

  // Recent trades (last 20)
  const recentTrades = state.trades
    .slice(-20)
    .reverse()
    .map((t) => ({
      timestamp: t.timestamp,
      question: t.question,
      outcomeA: t.outcomeA,
      outcomeB: t.outcomeB,
      askA: t.askA,
      askB: t.askB,
      combinedCost: t.combinedCost,
      gap: t.gap,
      shares: t.shares,
      profit: t.theoreticalProfit,
    }));

  return {
    type: "arb-state",
    timestamp: new Date().toISOString(),
    sessionStartedAt: SESSION_STARTED_AT,
    matchMarkets: state.markets.size,
    wsTokens: subscribedTokens.size,
    orderBooks: state.orderbooks.size,
    scanCount: state.scanCount,
    stats: {
      totalArbs: state.totalArbs,
      totalProfit: state.totalProfit,
      sessionProfit: state.totalProfit,
      allTimeProfit: state.allTimeProfitBase + state.totalProfit,
      avgProfit: state.totalArbs > 0 ? state.totalProfit / state.totalArbs : 0,
    },
    closestToArb: marketsWithBooks.slice(0, 20),
    recentTrades,
    // V2 fields for dashboard
    pnlHistory,
    logs: logBuffer,
    paused,
    config: {
      arbThreshold: CONFIG.arbThreshold,
      minArbCents: CONFIG.minArbCents,
      positionSizeUsd: CONFIG.positionSizeUsd,
      minLiquidity: CONFIG.minLiquidity,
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
  log("BOOT", "Starting Polymarket Sports Arb Bot (DRY RUN MODE)");
  log("BOOT", `Arb threshold: $${CONFIG.arbThreshold} (fee-free) / $${CONFIG.arbThresholdWithFees} (with fees)`);
  log("BOOT", `Min arb gap: ${CONFIG.minArbCents}c`);
  log("BOOT", `Position size: $${CONFIG.positionSizeUsd} per trade`);
  log("BOOT", `Trade log: ${CONFIG.tradeLogFile}`);
  log("BOOT", "");

  loadAllTimeProfitBase();

  // 0. Load historical stats
  loadTradeStats();

  // 0.5. Start broadcast server for dashboard
  startBroadcastServer();

  // 1. Connect WebSocket
  connectPolymarketWs();

  // 2. Initial market scan (all pages)
  await scanAllMarkets();

  // 3. Subscribe top markets by volume to WebSocket (cap for efficiency)
  const sortedByVolume = [...state.markets.values()].sort(
    (a, b) => b.volume - a.volume
  );
  const wsMarkets = sortedByVolume.slice(0, CONFIG.maxWsTokens / 2); // each market = 2 tokens
  const wsTokens: string[] = [];
  for (const m of wsMarkets) {
    wsTokens.push(m.tokenIdA, m.tokenIdB);
  }
  subscribeToTokens(wsTokens);

  // 4. Initial order book fetch for high-volume markets
  log("BOOT", "Fetching initial order books...");
  // Fetch top 50 by volume first
  let fetched = 0;
  for (const m of sortedByVolume.slice(0, 50)) {
    const [bookA, bookB] = await Promise.all([
      fetchOrderBook(m.tokenIdA),
      fetchOrderBook(m.tokenIdB),
    ]);
    if (bookA) state.orderbooks.set(m.tokenIdA, bookA);
    if (bookB) state.orderbooks.set(m.tokenIdB, bookB);
    fetched++;

    // Check for arb immediately
    if (bookA && bookB) {
      checkArbOpportunity(m.conditionId, m, bookA, bookB);
    }
  }
  log("BOOT", `Fetched ${fetched} order book pairs`);

  // 5. Start the main loops

  // Re-scan for new markets every scanInterval
  setInterval(async () => {
    await scanAllMarkets();
    // Subscribe top markets by volume (cap WS tokens)
    const sorted = [...state.markets.values()].sort((a, b) => b.volume - a.volume);
    const topMarkets = sorted.slice(0, CONFIG.maxWsTokens / 2);
    const tokens: string[] = [];
    for (const m of topMarkets) {
      tokens.push(m.tokenIdA, m.tokenIdB);
    }
    subscribeToTokens(tokens);
  }, CONFIG.scanIntervalMs);

  // Poll order books for markets without WS data (every 10s, batch of 20)
  let pollOffset = 0;
  setInterval(async () => {
    const markets = [...state.markets.values()];
    const batch = markets.slice(pollOffset, pollOffset + 20);
    pollOffset = (pollOffset + 20) % Math.max(markets.length, 1);

    for (const m of batch) {
      if (state.enteredMarkets.has(m.conditionId)) continue;
      const [bookA, bookB] = await Promise.all([
        fetchOrderBook(m.tokenIdA),
        fetchOrderBook(m.tokenIdB),
      ]);
      if (bookA) state.orderbooks.set(m.tokenIdA, bookA);
      if (bookB) state.orderbooks.set(m.tokenIdB, bookB);
      if (bookA && bookB) {
        checkArbOpportunity(m.conditionId, m, bookA, bookB);
      }
    }
  }, 10_000);

  // Dashboard (every 30s)
  setInterval(() => {
    printDashboard();
  }, 30_000);

  // Broadcast state to GUI dashboard (every 1s)
  setInterval(() => {
    // Record P&L history for equity curve
    pnlHistory.push({ t: Date.now(), pnl: state.totalProfit });
    if (pnlHistory.length > MAX_PNL_HISTORY) pnlHistory.shift();

    broadcastState();
  }, 1000);

  // Print initial dashboard after 10s
  setTimeout(() => printDashboard(), 10_000);

  log("BOOT", "Bot is running. Press Ctrl+C to stop.\n");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
