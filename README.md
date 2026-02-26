# Polymarket Dry-Run Trading Bots

Three simulation bots that read live Polymarket + Binance data and log theoretical trades, plus a real-time Next.js dashboard. No real money, no API keys, no wallet required.

## Quick Start

```bash
npm install
cd dashboard && npm install && cd ..

# Run focused setup (BTC + ARB + dashboard)
npm run dashboard

# Run everything including MM
npm run dashboard:all

# Open http://localhost:3000
```

Or run individually:

```bash
npm run bot    # BTC 5-minute directional bot
npm run arb    # Sports arbitrage bot
npm run mm     # Market making bot
npm run gui    # Dashboard only (connect to running bots)
```

All bots run indefinitely. Press `Ctrl+C` to stop.

---

## Dashboard

**Port:** `http://localhost:3000`

A real-time Next.js web dashboard that connects to all three bots via WebSocket. Features:

- **Tab-based layout** — one featured bot at a time with full hero treatment, summary cards for all three always visible
- **BTC Hero** — live BTC price chart, countdown timer, price-to-beat vs current price, UP/DOWN token buttons
- **ARB Hero** — closest-to-arb table, scanner stats, recent arb trades
- **MM Hero** — bid/ask quotes, inventory positions, fill feed, P&L breakdown
- **Activity feed** — unified trade feed from all bots with prominent P&L
- **Controls** — pause/resume each bot, edit config parameters live via bidirectional WebSocket
- **Log viewer** — merged log stream with per-bot filters
- **Alert toasts** — trade notifications with optional sound

### Design

Polymarket-inspired warm dark theme. Plus Jakarta Sans + JetBrains Mono fonts. Color-coded per bot — orange (BTC), purple (ARB), green (MM).

---

## Bot 1: BTC 5-Minute Directional (`npm run bot`)

**File:** `src/bot.ts` | **WS Port:** 3001 | **Trade log:** `data/trades/btc/<session>.jsonl`

**Strategy:** Exploit the lag between real BTC price movement and Polymarket odds on 5-minute up/down markets. In the last ~30 seconds of a window, BTC's direction is largely determined, but Polymarket odds often haven't fully priced this in.

```
Window: 12:00:00 - 12:05:00
At 12:04:35, BTC is up $50 from window start
Polymarket "Up" token: $0.92  (should be ~$0.97)
Buy "Up" at $0.92, collect $1.00 at resolution
Profit: $0.08 per share
```

### How It Works

1. **Scans** Gamma API for active 5-minute BTC up/down markets (created ~24h in advance)
2. **Streams** real-time BTC/USDT price from Binance WebSocket
3. **Monitors** Polymarket order books via CLOB WebSocket — receives `book`, `price_change`, and `last_trade_price` events for each token
4. **Records** BTC price at exact window boundaries (start and end) for accurate resolution
5. **Evaluates** markets in their last 30 seconds — compares Binance price direction against Polymarket odds
6. **Triggers** when net edge > 3% and BTC has moved > 0.01% from window start
7. **Resolves** using captured end-of-window BTC price. Win = token pays $1.00, lose = $0.00

### Order Book Access

The bot subscribes to the Polymarket CLOB WebSocket (`wss://ws-subscriptions-clob.polymarket.com/ws/market`) and receives full order book snapshots on subscribe, plus real-time `price_change` updates. It uses the best ask (taker) or best bid (maker) for entry pricing.

REST fallback: `GET https://clob.polymarket.com/book?token_id={id}` returns the full book with bids (sorted descending by price) and asks (sorted ascending by price).

### Configuration

| Param | Default | Description |
|---|---|---|
| `entryWindowSeconds` | `30` | Enter when this many seconds remain |
| `minEdgePercent` | `3` | Minimum net edge to trigger (%) |
| `positionSizeUsd` | `10` | Simulated position per trade |
| `makerMode` | `true` | Model as maker (0 fees) or taker |
| `scanIntervalMs` | `15,000` | How often to scan for new markets (ms) |

### Fee Model

5-minute crypto markets have taker fees: `fee = C * 0.25 * (p * (1-p))^2`. Max effective rate: 1.56% at p=0.50. Maker orders pay 0 fees and earn rebates. Defaults to maker mode.

---

## Bot 2: Sports Arbitrage (`npm run arb`)

**File:** `src/arb-bot.ts` | **WS Port:** 3002 | **Trade log:** `data/trades/arb/<session>.jsonl`

**Strategy:** Buy both sides of a match market for less than $1.00. One side always wins and pays $1.00. Pocket the difference.

```
Buy Nuggets   @ $0.48
Buy Grizzlies @ $0.51
                ─────
Total cost      $0.99
Payout          $1.00  (whoever wins)
Profit          $0.01 per share
```

Most sports match markets on Polymarket have **fees disabled**, so the arb threshold is exactly $1.00. NCAAB and Serie A markets (created after Feb 18, 2026) have a small taker fee (0.44% max), so the threshold there is $0.98.

### How It Works

1. **Scans** up to 5,000 events across NBA, NHL, NCAA, soccer, esports (LoL, CS:GO, Valorant), cricket, and tennis
2. **Filters** for binary match markets (Team A vs Team B). Excludes Yes/No, Over/Under, spread/handicap
3. **Monitors** order books via WebSocket (top 500 markets by volume) and REST polling (everything else, 10s interval)
4. **Detects** when `bestAsk(A) + bestAsk(B) < threshold` with at least 0.5c gap
5. **Sizes** position as `min(availableLiquidity, $5000 / combinedAsk)`
6. **Logs** simulated trades with shares, cost, and profit

### Configuration

| Param | Default | Description |
|---|---|---|
| `minArbCents` | `0.5` | Minimum gap in cents to trigger |
| `positionSizeUsd` | `5,000` | Max simulated position per trade |
| `scanIntervalMs` | `30,000` | Re-scan for new markets (ms) |
| `maxWsTokens` | `1,000` | Max tokens subscribed via WebSocket |
| `maxPagestoScan` | `10` | Pages of events to scan (500/page) |
| `arbThreshold` | `1.00` | Combined ask threshold (fee-free markets) |
| `arbThresholdWithFees` | `0.98` | Combined ask threshold (fee markets) |

### Background

Modeled after a real Polymarket wallet that made **$619K in 12 months** — roughly 21 trades/day at ~$79 average profit per trade.

---

## Bot 3: Market Making (`npm run mm`)

**File:** `src/mm-bot.ts` | **WS Port:** 3003 | **Trade log:** `data/trades/mm/<session>.jsonl`

**Strategy:** Quote bid and ask on both UP and DOWN tokens of 5-minute BTC markets. Capture the spread when both sides fill. Skew quotes based on inventory to stay balanced.

```
UP token book:  bid $0.50 / ask $0.54
Quote:          bid $0.50 / ask $0.53  (3c target spread)
If both fill:   bought at $0.50, sold at $0.53 = $0.03 profit per share
```

### How It Works

1. **Scans** for active 5-minute BTC markets (same as BTC bot)
2. **Streams** BTC price from Binance and order books from Polymarket CLOB WebSocket
3. **Quotes** both sides of each token when 15s < time to window end < 300s
4. **Skews** quotes based on inventory — shifts prices to offload excess inventory
5. **Simulates fills** when the market price crosses our quote (bid fills when `bestAsk <= ourBid`, etc.)
6. **Pairs fills** — when both UP and DOWN sides are bought, counts as guaranteed spread capture
7. **Stops quoting** with < 15s left to avoid holding into resolution

### Configuration

| Param | Default | Description |
|---|---|---|
| `spreadTargetCents` | `3` | Target spread in cents (half on each side of mid) |
| `positionSizeUsd` | `10` | Dollar amount per side of each quote |
| `maxInventory` | `5` | Max contracts per side before skewing |
| `inventorySkewCents` | `1` | Cents to skew per unit of inventory imbalance |
| `scanIntervalMs` | `15,000` | How often to scan for new markets (ms) |

### Fee Model

Assumes maker mode throughout (0 fees). Maker orders on 5-min crypto markets earn rebates (20% of collected taker fees).

---

## Architecture

```
polymarket/
├── package.json              # Scripts: bot, arb, mm, gui, dashboard
├── tsconfig.json             # NodeNext, ES2022
├── src/
│   ├── bot.ts                # BTC 5-min directional (port 3001)
│   ├── arb-bot.ts            # Sports arbitrage (port 3002)
│   └── mm-bot.ts             # Market making (port 3003)
├── data/
│   └── trades/
│       ├── btc/              # BTC session logs
│       ├── arb/              # Arb session logs
│       ├── mm/               # MM session logs
│       └── archive/          # Archived legacy logs
├── dashboard/
│   ├── package.json          # Next.js 16, React 19, Tailwind 4
│   ├── app/
│   │   ├── globals.css       # Warm dark Polymarket theme
│   │   ├── layout.tsx        # Root layout with fonts
│   │   ├── page.tsx          # Tab-based layout, state management
│   │   ├── types.ts          # BtcState, ArbState, MmState types
│   │   ├── hooks/
│   │   │   └── useWebSocket.ts   # Reconnecting WS hook with send()
│   │   └── components/
│   │       ├── BtcHero.tsx       # BTC chart, countdown, prices
│   │       ├── ArbHero.tsx       # Arb table, scanner stats
│   │       ├── MmHero.tsx        # Quotes, inventory, fills
│   │       ├── BotCard.tsx       # Summary card with sparkline
│   │       ├── ActivityFeed.tsx  # Unified trade feed
│   │       ├── ControlPanel.tsx  # Pause/resume, config editing
│   │       ├── LogViewer.tsx     # Log stream with filters
│   │       └── AlertToast.tsx    # Trade notifications
│   └── ...
└── ...
```

### Data Flow

```
Binance WS ──────► BTC Bot ──► WS :3001 ──┐
                   MM  Bot ──► WS :3003 ──┤
Polymarket CLOB ──► ARB Bot ──► WS :3002 ──┤
  (WS + REST)                              │
                                           ▼
                                    Next.js Dashboard
                                    http://localhost:3000
                                           │
                                    ◄──────┘
                              (pause/resume/config commands
                               sent back over same WS)
```

Each bot runs its own WebSocket server. The dashboard connects to all three and merges the state. Control commands (pause, resume, config changes) flow back over the same WebSocket connections.

---

## APIs Used

All public, no authentication required:

| API | Endpoint | Purpose |
|---|---|---|
| Gamma REST | `gamma-api.polymarket.com/events` | Market discovery (events, markets, outcomes) |
| CLOB REST | `clob.polymarket.com/book` | Order book snapshots (bids, asks, tick size) |
| CLOB REST | `clob.polymarket.com/price` | Best bid/ask price |
| CLOB REST | `clob.polymarket.com/midpoint` | Midpoint price |
| CLOB REST | `clob.polymarket.com/fee-rate` | Fee rate per token |
| CLOB WebSocket | `ws-subscriptions-clob.polymarket.com/ws/market` | Real-time order book, price changes, trades |
| Binance WebSocket | `stream.binance.com:9443/ws/btcusdt@trade` | Real-time BTC/USDT price |

### CLOB WebSocket Events

| Event | Trigger | Data |
|---|---|---|
| `book` | On subscribe + trades | Full order book snapshot |
| `price_change` | Order placed/cancelled | Price level updates with best bid/ask |
| `last_trade_price` | Trade executed | Price, size, side, fee_rate_bps |
| `tick_size_change` | Price hits >0.96 or <0.04 | Old and new tick sizes |
| `best_bid_ask` | Top-of-book changes | Best bid, ask, spread (requires `custom_feature_enabled`) |
| `new_market` | Market created | Question, token IDs, outcomes |
| `market_resolved` | Market resolved | Winning token ID and outcome |

---

## Reading Trade Logs

Trade logs are JSONL (one JSON object per line), grouped by bot and session in `data/trades/`:

```bash
# Latest session file for each bot
ls -t data/trades/btc/*.jsonl | head -1
ls -t data/trades/arb/*.jsonl | head -1
ls -t data/trades/mm/*.jsonl | head -1

# Count trades by bot
wc -l data/trades/btc/*.jsonl data/trades/arb/*.jsonl data/trades/mm/*.jsonl

# Sum arb profit (latest session)
LATEST_ARB=$(ls -t data/trades/arb/*.jsonl | head -1)
cat "$LATEST_ARB" | python3 -c "
import sys, json
trades = [json.loads(l) for l in sys.stdin if l.strip()]
print(f'{len(trades)} trades, \${sum(t[\"actualProfit\"] for t in trades):.2f} total profit')
"

# BTC bot win rate (latest session)
LATEST_BTC=$(ls -t data/trades/btc/*.jsonl | head -1)
cat "$LATEST_BTC" | python3 -c "
import sys, json
trades = [json.loads(l) for l in sys.stdin if l.strip()]
wins = sum(1 for t in trades if t['won'])
print(f'{wins}/{len(trades)} wins ({100*wins/len(trades):.0f}%), P&L: \${sum(t[\"pnl\"] for t in trades):.2f}')
"
```

---

## Important Notes

- **Dry-run only** — these bots never place real orders. They simulate trades against live market data.
- **No API keys needed** — all data comes from public endpoints.
- **Not financial advice** — past opportunities don't guarantee future ones. Market makers adapt.
- **Latency matters** — in real trading, arb windows close in milliseconds. The bots don't model execution latency or slippage.
- **Maker vs taker** — real profitability depends heavily on execution as a maker (0% fees + rebates) vs taker (up to 1.56% fees on 5-min crypto, 0.44% on NCAAB/Serie A). All bots default to modeling maker execution.
