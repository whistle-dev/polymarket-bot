"use client";

import type { BtcState, BtcPendingTrade } from "../types";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function parseWindowTimes(ticker: string): { start: Date; end: Date } | null {
  const match = ticker.match(/(\d+)$/);
  if (!match) return null;
  const startMs = parseInt(match[1]) * 1000;
  return { start: new Date(startMs), end: new Date(startMs + 300_000) };
}

function formatTimeRange(start: Date, end: Date): string {
  const opts: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false };
  const startStr = start.toLocaleTimeString("en-US", opts);
  const endStr = end.toLocaleTimeString("en-US", opts);
  return `[${startStr} - ${endStr}]`;
}

function formatUsd(n: number, decimals = 2): string {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatTimeLabel(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

// ─── Chart Constants ─────────────────────────────────────────────────────────

const CHART_W = 1600;
const CHART_H = 340;
const PAD = { top: 20, right: 80, bottom: 30, left: 20 };
const PLOT_W = CHART_W - PAD.left - PAD.right;
const PLOT_H = CHART_H - PAD.top - PAD.bottom;

// ─── Component ───────────────────────────────────────────────────────────────

export default function BtcHero({ data }: { data: BtcState | null }) {
  if (!data) {
    return (
      <div
        className="card"
        style={{
          height: 400,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "var(--bg-surface)",
          border: "1px dashed var(--border-default)",
        }}
      >
        <div className="mono animate-pulse" style={{ fontSize: 14, color: "var(--orange)", letterSpacing: "0.1em" }}>
          [ AWAITING_BTC_DATA_STREAM ]
        </div>
      </div>
    );
  }

  const { btcPrice, currentWindow, priceHistory, pendingTrades } = data;
  const windowTimes = currentWindow ? parseWindowTimes(currentWindow.ticker) : null;
  const currentSkip = data.currentWindowSkip;

  const topSkip = data.skipStats
    ? Object.entries(data.skipStats.counts)
        .filter((entry): entry is [string, number] => typeof entry[1] === "number" && entry[1] > 0)
        .sort((a, b) => b[1] - a[1])[0]
    : null;

  // Price delta from window start
  const priceDelta =
    currentWindow?.btcAtStart != null ? btcPrice - currentWindow.btcAtStart : null;

  // Countdown
  const secondsLeft = currentWindow?.secondsLeft ?? 0;
  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const isUrgent = secondsLeft <= 30 && secondsLeft > 10;
  const isCritical = secondsLeft <= 10;

  // Chart
  const hasChart = priceHistory.length >= 2;

  return (
    <div
      className="card animate-fade-in"
      style={{
        position: "relative",
        background: "var(--bg-surface)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Scanline background specific to Hero */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(rgba(247, 147, 26, 0.02) 1px, transparent 1px)",
          backgroundSize: "100% 4px",
          pointerEvents: "none",
          zIndex: 0,
        }}
      />

      {/* ─── Header Panel ─── */}
      <div style={{ padding: "24px 32px", borderBottom: "1px solid var(--border-default)", position: "relative", zIndex: 1, display: "flex", justifyContent: "space-between" }}>
        
        {/* Left Side: Identity */}
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div
              className="display-font"
              style={{
                width: 48, height: 48,
                background: "var(--orange)",
                color: "var(--bg-base)",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 24, fontWeight: 700,
                boxShadow: "0 0 15px var(--orange)",
              }}
            >
              B&#8383;
            </div>
            <div>
              <h2
                className="display-font"
                style={{
                  fontSize: 24, fontWeight: 700, color: "var(--text-primary)", margin: 0,
                  letterSpacing: "0.05em", textTransform: "uppercase"
                }}
              >
                BTC_DIRECTIONAL_5M
              </h2>
              {windowTimes && (
                <div className="mono" style={{ fontSize: 12, color: "var(--orange)", marginTop: 4, letterSpacing: "0.05em" }}>
                  WINDOW: {formatTimeRange(windowTimes.start, windowTimes.end)}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Side: Data Modules */}
        <div style={{ display: "flex", gap: 40, alignItems: "flex-start" }}>
          
          {/* Target Price */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
            <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)", marginBottom: 4 }}>TARGET_ANCHOR</span>
            <span className="display-font" style={{ fontSize: 24, fontWeight: 600, color: "var(--text-secondary)" }}>
              {currentWindow?.btcAtStart != null ? `$${formatUsd(currentWindow.btcAtStart)}` : "STANDBY"}
            </span>
          </div>

          {/* Current Price */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>LIVE_INDEX</span>
              {priceDelta !== null && (
                <span className="mono" style={{ fontSize: 10, color: priceDelta >= 0 ? "var(--green)" : "var(--red)", background: priceDelta >= 0 ? "var(--green-bg)" : "var(--red-bg)", padding: "2px 4px" }}>
                  {priceDelta >= 0 ? "+" : "-"}${formatUsd(Math.abs(priceDelta))}
                </span>
              )}
            </div>
            <span
              className="display-font"
              style={{
                fontSize: 32, fontWeight: 700, lineHeight: 1,
                color: priceDelta !== null ? (priceDelta >= 0 ? "var(--green)" : "var(--red)") : "var(--orange)"
              }}
            >
              ${formatUsd(btcPrice)}
            </span>
          </div>

          {/* Countdown */}
          {currentWindow && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", minWidth: 120 }}>
              <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)", marginBottom: 4 }}>T_MINUS</span>
              <div
                className={`display-font ${isCritical ? "animate-pulse" : ""}`}
                style={{
                  fontSize: 42, fontWeight: 700, lineHeight: 0.8,
                  color: isCritical ? "var(--red)" : isUrgent ? "var(--amber)" : "var(--orange)",
                  letterSpacing: "0.02em"
                }}
              >
                {String(mins).padStart(2, "0")}:{String(secs).padStart(2, "0")}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ─── Chart Area ─── */}
      <div style={{ padding: "24px 0", position: "relative", zIndex: 1, background: "rgba(0,0,0,0.4)" }}>
        {hasChart ? (
          <PriceChart
            priceHistory={priceHistory}
            targetPrice={currentWindow?.btcAtStart ?? null}
            pendingTrades={pendingTrades}
          />
        ) : (
          <div className="mono" style={{ height: CHART_H, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-tertiary)", fontSize: 12 }}>
            [ BUFFERING_TELEMETRY ]
          </div>
        )}
      </div>

      {/* ─── Action Ribbon ─── */}
      {currentWindow && (
        <div style={{ padding: "16px 32px", borderTop: "1px solid var(--border-default)", position: "relative", zIndex: 1, display: "flex", justifyContent: "space-between", alignItems: "center", background: "var(--bg-card)" }}>
          
          <div style={{ display: "flex", gap: 16 }}>
            {/* UP Button Visual */}
            <div style={{
              padding: "8px 24px",
              border: `1px solid ${currentWindow.direction === "UP" ? "var(--green)" : "var(--border-default)"}`,
              background: currentWindow.direction === "UP" ? "var(--green-bg)" : "transparent",
              color: currentWindow.direction === "UP" ? "var(--green)" : "var(--text-tertiary)",
              display: "flex", alignItems: "center", gap: 12,
              boxShadow: currentWindow.direction === "UP" ? "0 0 15px rgba(0,255,65,0.2) inset" : "none"
            }}>
              <span className="mono" style={{ fontSize: 14 }}>&#9650; UP_PROB</span>
              <span className="display-font" style={{ fontSize: 20, fontWeight: 700 }}>{currentWindow.upPrice.toFixed(1)}&cent;</span>
            </div>

            {/* DOWN Button Visual */}
            <div style={{
              padding: "8px 24px",
              border: `1px solid ${currentWindow.direction === "DOWN" ? "var(--red)" : "var(--border-default)"}`,
              background: currentWindow.direction === "DOWN" ? "var(--red-bg)" : "transparent",
              color: currentWindow.direction === "DOWN" ? "var(--red)" : "var(--text-tertiary)",
              display: "flex", alignItems: "center", gap: 12,
              boxShadow: currentWindow.direction === "DOWN" ? "0 0 15px rgba(255,51,0,0.2) inset" : "none"
            }}>
              <span className="mono" style={{ fontSize: 14 }}>&#9660; DN_PROB</span>
              <span className="display-font" style={{ fontSize: 20, fontWeight: 700 }}>{currentWindow.downPrice.toFixed(1)}&cent;</span>
            </div>
          </div>

          <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
            {currentWindow.entered && (
              <span className="mono" style={{
                padding: "6px 12px", border: "1px solid var(--green)", background: "var(--green-bg)", color: "var(--green)", fontSize: 12, fontWeight: 600,
                boxShadow: "0 0 10px var(--green)"
              }}>
                POSITION_ACTIVE
              </span>
            )}
            {!currentWindow.entered && currentSkip && (
              <span
                className="mono"
                style={{
                  padding: "6px 12px",
                  border: "1px solid var(--amber)",
                  background: "var(--amber-bg)",
                  color: "var(--amber)",
                  fontSize: 11,
                  maxWidth: 520,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                title={`${currentSkip.reason}: ${currentSkip.detail}`}
              >
                SKIP_REASON: {currentSkip.reason} | {currentSkip.detail}
              </span>
            )}
            {!currentWindow.entered && !currentSkip && (
              <span className="mono" style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                SKIP_REASON: WAITING_FOR_ENTRY_WINDOW
              </span>
            )}
            {topSkip && (
              <span className="mono" style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                TOP_SKIP: {topSkip[0]} ({String(topSkip[1]).padStart(3, "0")})
              </span>
            )}
            <span className="mono" style={{ fontSize: 12, color: pendingTrades.length > 0 ? "var(--orange)" : "var(--text-tertiary)" }}>
              OPEN_ORDERS: {pendingTrades.length.toString().padStart(2, "0")}
            </span>
          </div>

        </div>
      )}
    </div>
  );
}

// ─── Inline Price Chart ──────────────────────────────────────────────────────

function PriceChart({
  priceHistory,
  targetPrice,
  pendingTrades,
}: {
  priceHistory: { t: number; p: number }[];
  targetPrice: number | null;
  pendingTrades: BtcPendingTrade[];
}) {
  const prices = priceHistory.map((p) => p.p);
  const times = priceHistory.map((p) => p.t);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);

  // Include target in range if present
  const rangeMin = targetPrice != null ? Math.min(minP, targetPrice) : minP;
  const rangeMax = targetPrice != null ? Math.max(maxP, targetPrice) : maxP;
  const paddedRange = (rangeMax - rangeMin) * 0.05; // Tight zoom
  const yMin = rangeMin - paddedRange;
  const yMax = rangeMax + paddedRange;
  const yRange = yMax - yMin || 1;

  const minT = times[0]!;
  const maxT = times[times.length - 1]!;
  const tRange = maxT - minT || 1;

  const sx = (t: number) => PAD.left + ((t - minT) / tRange) * PLOT_W;
  const sy = (p: number) => PAD.top + PLOT_H - ((p - yMin) / yRange) * PLOT_H;

  // Build smooth path
  let pathPts = "";
  for (let i = 0; i < priceHistory.length; i++) {
    const pt = priceHistory[i];
    if (i === 0) {
      pathPts += `${sx(pt.t).toFixed(1)},${sy(pt.p).toFixed(1)}`;
    } else {
      // Linear line, no stepping
      pathPts += ` L${sx(pt.t).toFixed(1)},${sy(pt.p).toFixed(1)}`;
    }
  }

  const linePath = `M${pathPts}`;
  const areaPath = `${linePath} L${sx(maxT).toFixed(1)},${(PAD.top + PLOT_H).toFixed(1)} L${sx(minT).toFixed(1)},${(PAD.top + PLOT_H).toFixed(1)} Z`;

  const lastPrice = prices[prices.length - 1]!;

  // Y axis ticks
  const yStep = yRange / 4;
  const yTicks = Array.from({ length: 5 }, (_, i) => yMin + yStep * i);

  // X axis ticks
  const xStep = tRange / 6;
  const xTicks = Array.from({ length: 7 }, (_, i) => minT + xStep * i);

  return (
    <svg
      viewBox={`0 0 ${CHART_W} ${CHART_H}`}
      width="100%"
      height="100%"
      style={{ display: "block", maxHeight: CHART_H }}
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <linearGradient id="btc-area-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--orange)" stopOpacity="0.4" />
          <stop offset="100%" stopColor="var(--orange)" stopOpacity="0.0" />
        </linearGradient>
      </defs>

      {/* Background Grid */}
      <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
        <path d="M 40 0 L 0 0 0 40" fill="none" stroke="var(--border-subtle)" strokeWidth="0.5" />
      </pattern>
      <rect x={PAD.left} y={PAD.top} width={PLOT_W} height={PLOT_H} fill="url(#grid)" />

      {/* Y Grid lines & Labels */}
      {yTicks.map((p, i) => (
        <g key={`ygrid-${i}`}>
          <line x1={PAD.left} y1={sy(p)} x2={PAD.left + PLOT_W} y2={sy(p)} stroke="var(--border-default)" strokeWidth="1" strokeDasharray="4 4" />
          <text x={PAD.left + PLOT_W + 10} y={sy(p) + 4} fill="var(--text-tertiary)" fontSize="11" fontFamily="var(--font-mono)">
            ${formatUsd(p, 0)}
          </text>
        </g>
      ))}

      {/* Target Price Line */}
      {targetPrice != null && (
        <g>
          <line x1={PAD.left} y1={sy(targetPrice)} x2={PAD.left + PLOT_W} y2={sy(targetPrice)} stroke="var(--green)" strokeWidth="2" />
          <rect x={PAD.left} y={sy(targetPrice) - 10} width={70} height={20} fill="var(--green)" />
          <text x={PAD.left + 35} y={sy(targetPrice) + 4} fill="var(--bg-base)" fontSize="10" fontFamily="var(--font-mono)" fontWeight="700" textAnchor="middle">
            ANCHOR
          </text>
        </g>
      )}

      {/* Area fill */}
      <path d={areaPath} fill="url(#btc-area-grad)" />

      {/* Price line (Stepped) */}
      <path d={linePath} fill="none" stroke="var(--orange)" strokeWidth="2" style={{ filter: "drop-shadow(0 0 4px var(--orange))" }} />

      {/* Live Indicator */}
      <rect x={sx(maxT) - 4} y={sy(lastPrice) - 4} width={8} height={8} fill="var(--bg-base)" stroke="var(--orange)" strokeWidth="2" />
      <rect x={sx(maxT) - 2} y={sy(lastPrice) - 2} width={4} height={4} fill="var(--orange)" className="animate-pulse" />

      {/* Open Orders Markers */}
      {pendingTrades.map((trade, i) => {
        const tradeY = sy(trade.btcPriceAtEntry);
        if (tradeY < PAD.top || tradeY > PAD.top + PLOT_H) return null;
        const isUpTrade = trade.side === "UP";
        const color = isUpTrade ? "var(--green)" : "var(--red)";

        return (
          <g key={`trade-${i}`}>
            <line x1={PAD.left} y1={tradeY} x2={PAD.left + PLOT_W} y2={tradeY} stroke={color} strokeWidth="1" strokeDasharray="2 6" opacity="0.5" />
            <rect x={PAD.left + PLOT_W - 80} y={tradeY - 12} width={70} height={24} fill={isUpTrade ? "var(--green-bg)" : "var(--red-bg)"} stroke={color} strokeWidth="1" />
            <text x={PAD.left + PLOT_W - 45} y={tradeY + 4} fill={color} fontSize="11" fontFamily="var(--font-mono)" fontWeight="700" textAnchor="middle">
              {trade.side} @ {(1 / trade.entryPrice * 10).toFixed(0)}&cent;
            </text>
          </g>
        );
      })}

      {/* X axis labels */}
      {xTicks.map((t, i) => (
        <text key={`xlabel-${i}`} x={sx(t)} y={PAD.top + PLOT_H + 20} fill="var(--text-tertiary)" fontSize="10" fontFamily="var(--font-mono)" textAnchor="middle">
          {formatTimeLabel(t)}
        </text>
      ))}
    </svg>
  );
}
