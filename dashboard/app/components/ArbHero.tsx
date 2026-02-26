"use client";

import type { ArbState, ArbMarketEntry } from "../types";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatUsd(n: number, decimals = 2): string {
  return Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function gapColor(gap: number): string {
  if (gap >= 0) return "var(--green)";
  if (gap >= -1) return "var(--amber)";
  return "var(--text-tertiary)";
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function ArbHero({ data }: { data: ArbState | null }) {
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
        <div className="mono animate-pulse" style={{ fontSize: 14, color: "var(--purple)", letterSpacing: "0.1em" }}>
          [ INITIATING_ARB_SCANNER ]
        </div>
      </div>
    );
  }

  const { stats, closestToArb, recentTrades, matchMarkets, wsTokens, orderBooks, scanCount } = data;

  return (
    <div className="card animate-fade-in" style={{ position: "relative", background: "var(--bg-surface)", display: "flex", flexDirection: "column" }}>
      
      {/* Scanline background */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(rgba(167, 139, 250, 0.02) 1px, transparent 1px)",
          backgroundSize: "100% 4px",
          pointerEvents: "none",
          zIndex: 0,
        }}
      />

      {/* ─── Header Panel ─── */}
      <div style={{ padding: "24px 32px", borderBottom: "1px solid var(--border-default)", position: "relative", zIndex: 1, display: "flex", justifyContent: "space-between" }}>
        
        {/* Left Side: Identity */}
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div
            className="display-font"
            style={{
              width: 48, height: 48,
              background: "var(--purple)",
              color: "var(--bg-base)",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 24, fontWeight: 700,
              boxShadow: "0 0 15px var(--purple)",
            }}
          >
            &#916;
          </div>
          <div>
            <h2
              className="display-font"
              style={{
                fontSize: 24, fontWeight: 700, color: "var(--text-primary)", margin: 0,
                letterSpacing: "0.05em", textTransform: "uppercase"
              }}
            >
              SPORTS_ARB_SCANNER
            </h2>
            <div className="mono animate-pulse" style={{ fontSize: 12, color: "var(--purple)", marginTop: 4, letterSpacing: "0.05em" }}>
              SEQ: {scanCount.toString().padStart(6, "0")} | ACTIVE_MKTS: {matchMarkets.toString().padStart(4, "0")}
            </div>
          </div>
        </div>

        {/* Right Side: Key Stats */}
        <div style={{ display: "flex", gap: 40, alignItems: "flex-end" }}>
          
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
            <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)", marginBottom: 4 }}>DETECTED_ARBS</span>
            <span className="display-font" style={{ fontSize: 24, fontWeight: 600, color: "var(--green)" }}>
              {stats.totalArbs.toString().padStart(3, "0")}
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
            <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)", marginBottom: 4 }}>AVG_PROFIT</span>
            <span className="display-font" style={{ fontSize: 24, fontWeight: 600, color: "var(--text-secondary)" }}>
              {stats.avgProfit ? `$${formatUsd(stats.avgProfit)}` : "$0.00"}
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", minWidth: 120 }}>
            <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)", marginBottom: 4 }}>SESSION_YIELD</span>
            <div
              className="display-font"
              style={{
                fontSize: 42, fontWeight: 700, lineHeight: 0.8,
                color: stats.totalProfit >= 0 ? "var(--green)" : "var(--red)",
                letterSpacing: "0.02em"
              }}
            >
              {stats.totalProfit >= 0 ? "+" : ""}${formatUsd(stats.totalProfit)}
            </div>
          </div>

        </div>
      </div>

      {/* ─── Scanner Feed & Table Area ─── */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 340px", gap: 0, position: "relative", zIndex: 1 }}>
        
        {/* Main Table: Closest to Arb */}
        <div style={{ borderRight: "1px solid var(--border-default)", background: "rgba(0,0,0,0.2)" }}>
          <div
            style={{
              padding: "8px 24px",
              borderBottom: "1px solid var(--border-default)",
              background: "var(--bg-elevated)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center"
            }}
          >
            <span className="mono" style={{ fontSize: 11, color: "var(--purple)", fontWeight: 700, letterSpacing: "0.1em" }}>
              [ OPPORTUNITY_MATRIX : TOP_{closestToArb.length} ]
            </span>
            <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>
              WS_TOKENS: {wsTokens} {"//"} ORDERBOOKS: {orderBooks}
            </span>
          </div>

          <div style={{ overflow: "hidden" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontFamily: "var(--font-mono)",
                fontSize: 11,
              }}
            >
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border-subtle)", background: "rgba(0,0,0,0.5)" }}>
                  {["MARKET_ID", "ASK_A", "ASK_B", "COMBINED", "GAP"].map((h) => (
                    <th
                      key={h}
                      style={{
                        padding: "10px 16px",
                        textAlign: h === "MARKET_ID" ? "left" : "right",
                        fontWeight: 600,
                        color: "var(--text-tertiary)",
                        fontSize: 10,
                        letterSpacing: "0.05em",
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {closestToArb.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: "40px", textAlign: "center" }}>
                      <div className="animate-pulse" style={{ color: "var(--purple)" }}>[ SCANNING_FOR_INEFFICIENCIES ]</div>
                    </td>
                  </tr>
                ) : (
                  closestToArb.map((m, i) => <ArbRow key={i} market={m} />)
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Side Panel: Recent Captures */}
        <div style={{ background: "rgba(0,0,0,0.4)", display: "flex", flexDirection: "column" }}>
          <div
            style={{
              padding: "8px 20px",
              borderBottom: "1px solid var(--border-default)",
              background: "var(--bg-elevated)",
            }}
          >
            <span className="mono" style={{ fontSize: 11, color: "var(--green)", fontWeight: 700, letterSpacing: "0.1em" }}>
              [ RECENT_CAPTURES ]
            </span>
          </div>
          
          <div style={{ padding: "16px 20px", flex: 1, overflowY: "auto" }}>
            {recentTrades.length === 0 ? (
              <div className="mono" style={{ color: "var(--text-tertiary)", fontSize: 10, textAlign: "center", marginTop: 20 }}>
                NO_RECENT_CAPTURES
              </div>
            ) : (
              recentTrades.slice(0, 8).map((t, i) => (
                <div
                  key={i}
                  className="animate-fade-in"
                  style={{
                    marginBottom: 16,
                    padding: "12px",
                    border: "1px solid var(--green)",
                    background: "var(--green-bg)",
                    animationDelay: `${i * 50}ms`,
                    position: "relative",
                  }}
                >
                  <div style={{ position: "absolute", top: -1, left: -1, width: 4, height: 4, borderTop: "1px solid var(--green)", borderLeft: "1px solid var(--green)" }} />
                  <div style={{ position: "absolute", bottom: -1, right: -1, width: 4, height: 4, borderBottom: "1px solid var(--green)", borderRight: "1px solid var(--green)" }} />
                  
                  <div className="mono" style={{ fontSize: 10, color: "var(--green)", marginBottom: 8, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={t.question}>
                    {t.question}
                  </div>
                  
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
                    <div className="mono" style={{ fontSize: 10, color: "var(--text-secondary)" }}>
                      {t.askA.toFixed(2)} + {t.askB.toFixed(2)} = <span style={{ color: "var(--text-primary)" }}>{t.combinedCost.toFixed(3)}</span>
                    </div>
                    <div className="display-font" style={{ fontSize: 18, fontWeight: 700, color: "var(--green)", textShadow: "none"}}>
                      +${formatUsd(t.profit)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

      </div>
    </div>
  );
}

// ─── Table Row ───────────────────────────────────────────────────────────────

function ArbRow({ market }: { market: ArbMarketEntry }) {
  const gap = market.gap;
  const isArb = gap > 0;

  return (
    <tr
      style={{
        borderBottom: "1px solid var(--border-subtle)",
        background: isArb ? "var(--green-bg)" : "transparent",
        transition: "background 0.2s",
      }}
    >
      <td
        className="mono"
        style={{
          padding: "12px 16px",
          maxWidth: 280,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          color: isArb ? "var(--green)" : "var(--text-secondary)",
          fontSize: 11,
        }}
        title={market.question}
      >
        {market.question}
      </td>
      <td
        className="mono"
        style={{
          padding: "12px 16px",
          textAlign: "right",
          color: "var(--text-primary)",
        }}
      >
        {market.askA.toFixed(2)}
      </td>
      <td
        className="mono"
        style={{
          padding: "12px 16px",
          textAlign: "right",
          color: "var(--text-primary)",
        }}
      >
        {market.askB.toFixed(2)}
      </td>
      <td
        className="mono"
        style={{
          padding: "12px 16px",
          textAlign: "right",
          fontWeight: 700,
          color: market.combinedAsk < 1.0 ? "var(--green)" : "var(--text-primary)",
          textShadow: "none",
        }}
      >
        ${market.combinedAsk.toFixed(4)}
      </td>
      <td
        className="mono"
        style={{
          padding: "12px 16px",
          textAlign: "right",
          fontWeight: 700,
          color: gapColor(gap),
        }}
      >
        {gap >= 0 ? "+" : ""}{gap.toFixed(2)}&cent;
      </td>
    </tr>
  );
}
