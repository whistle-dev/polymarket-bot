// ─── Shared Types ───────────────────────────────────────────────────────────

export interface PricePoint {
  t: number;
  p: number;
}

export interface PnlPoint {
  t: number;
  pnl: number;
}

export interface LogEntry {
  t: string;
  cat: string;
  msg: string;
}

// ─── BTC Bot State ───────────────────────────────────────────────────────────

export interface BtcWindow {
  ticker: string;
  secondsLeft: number;
  btcAtStart: number | null;
  direction: "UP" | "DOWN" | null;
  upPrice: number;
  downPrice: number;
  entered: boolean;
}

export interface BtcPendingTrade {
  ticker: string;
  side: "UP" | "DOWN";
  entryPrice: number;
  btcPriceAtEntry: number;
  btcPriceAtWindowStart: number;
  secondsToResolve: number;
}

export interface BtcResolvedTrade {
  timestamp: string;
  ticker: string;
  side: "UP" | "DOWN";
  entryPrice: number;
  won: boolean | null;
  pnl: number;
  fees: number;
}

export interface BtcConfig {
  entryWindowSeconds: number;
  minEdgePercent: number;
  positionSizeUsd: number;
  makerMode: boolean;
  minEntryPrice: number;
  minBtcMovePercent: number;
}

export type BtcSkipReason =
  | "ORDERS_DISABLED"
  | "NO_BTC_PRICE"
  | "TOO_LATE"
  | "NO_START_PRICE"
  | "INVALID_ENTRY_PRICE"
  | "ENTRY_TOO_LOW"
  | "LOW_EDGE"
  | "LOW_BTC_MOVE"
  | "NO_ENTRY_SIGNAL";

export interface BtcState {
  type: "btc-state";
  timestamp: string;
  sessionStartedAt?: string;
  btcPrice: number;
  activeMarkets: number;
  subscribedTokens: number;
  makerMode: boolean;
  currentWindow: BtcWindow | null;
  upcomingWindows: BtcWindow[];
  stats: {
    totalTrades: number;
    wins: number;
    losses: number;
    totalPnl: number;
    sessionPnl?: number;
    allTimePnl?: number;
    winRate: number;
  };
  pendingTrades: BtcPendingTrade[];
  recentTrades: BtcResolvedTrade[];
  currentWindowSkip?: {
    reason: BtcSkipReason;
    detail: string;
  } | null;
  skipStats?: {
    skippedMarkets: number;
    counts: Partial<Record<BtcSkipReason, number>>;
  };
  // V2 fields
  priceHistory: PricePoint[];
  pnlHistory: PnlPoint[];
  logs: LogEntry[];
  paused: boolean;
  config: BtcConfig;
}

// ─── Arb Bot State ───────────────────────────────────────────────────────────

export interface ArbMarketEntry {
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
}

export interface ArbTradeEntry {
  timestamp: string;
  question: string;
  outcomeA: string;
  outcomeB: string;
  askA: number;
  askB: number;
  combinedCost: number;
  gap: number;
  shares: number;
  profit: number;
}

export interface ArbConfig {
  arbThreshold: number;
  minArbCents: number;
  positionSizeUsd: number;
  minLiquidity: number;
}

export interface ArbState {
  type: "arb-state";
  timestamp: string;
  sessionStartedAt?: string;
  matchMarkets: number;
  wsTokens: number;
  orderBooks: number;
  scanCount: number;
  stats: {
    totalArbs: number;
    totalProfit: number;
    sessionProfit?: number;
    allTimeProfit?: number;
    avgProfit: number;
  };
  closestToArb: ArbMarketEntry[];
  recentTrades: ArbTradeEntry[];
  // V2 fields
  pnlHistory: PnlPoint[];
  logs: LogEntry[];
  paused: boolean;
  config: ArbConfig;
}

// ─── Control Messages (Dashboard → Bot) ─────────────────────────────────────

export type ControlMessage =
  | { type: "pause" }
  | { type: "resume" }
  | { type: "config"; key: string; value: number | boolean | string };

// ─── Market Making Bot State ────────────────────────────────────────────────

export interface MmQuote {
  ticker: string;
  tokenId: string;
  side: "BID" | "ASK";
  price: number;
  size: number;
}

export interface MmFill {
  timestamp: string;
  ticker: string;
  side: "BID" | "ASK";
  price: number;
  size: number;
}

export interface MmInventoryEntry {
  tokenId: string;
  quantity: number;
}

export interface MmConfig {
  spreadTargetCents: number;
  positionSizeUsd: number;
  maxInventory: number;
  inventorySkewCents: number;
  minSpreadToQuote: number;
}

export interface MmState {
  type: "mm-state";
  timestamp: string;
  sessionStartedAt?: string;
  btcPrice: number;
  activeMarkets: number;
  outstandingOrders: number;
  stats: {
    totalFills: number;
    realizedPnl: number;
    unrealizedPnl: number;
    sessionRealizedPnl?: number;
    allTimeRealizedPnl?: number;
  };
  activeQuotes: MmQuote[];
  recentFills: MmFill[];
  inventory: MmInventoryEntry[];
  priceHistory: PricePoint[];
  pnlHistory: PnlPoint[];
  logs: LogEntry[];
  paused: boolean;
  config: MmConfig;
}
