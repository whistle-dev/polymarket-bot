"use client";

import type { MmState, MmQuote, MmInventoryEntry } from "../types";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatUsd(n: number, decimals = 2): string {
  return Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function timeAgo(timestamp: string): string {
  const diff = Date.now() - new Date(timestamp).getTime();
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

function shortTicker(ticker: string): string {
  // btc-updown-5m-1772129400 -> ...9400
  const m = ticker.match(/(\d+)$/);
  return m ? `...${m[1].slice(-4)}` : ticker.slice(-8);
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function MmHero({ data }: { data: MmState | null }) {
  if (!data) {
    return (
      <div
        className="card"
        style={{
          padding: "60px 40px",
          textAlign: "center",
          background: "var(--bg-card)",
        }}
      >
        <div
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 13,
            color: "var(--text-tertiary)",
          }}
        >
          Connecting to MM bot...
        </div>
      </div>
    );
  }

  const { btcPrice, stats, activeMarkets, outstandingOrders, activeQuotes, recentFills, inventory } = data;
  const totalPnl = stats.realizedPnl + stats.unrealizedPnl;

  // Split quotes into bids and asks
  const bids = activeQuotes.filter((q) => q.side === "BID").sort((a, b) => b.price - a.price);
  const asks = activeQuotes.filter((q) => q.side === "ASK").sort((a, b) => a.price - b.price);

  // Inventory positions with quantity != 0
  const positions = inventory.filter((p) => p.quantity !== 0);

  return (
    <div className="card animate-fade-in" style={{ position: "relative", overflow: "hidden" }}>
      {/* Subtle glow */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: "50%",
          transform: "translateX(-50%)",
          width: "60%",
          height: "40%",
          background: "radial-gradient(ellipse, rgba(77, 166, 255, 0.04) 0%, transparent 70%)",
          pointerEvents: "none",
        }}
      />

      {/* ─── Header ─── */}
      <div style={{ padding: "20px 24px 0" }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: "50%",
                  background: "var(--blue-bg)",
                  border: "1px solid rgba(77, 166, 255, 0.2)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 15,
                  fontWeight: 700,
                  color: "var(--blue)",
                  fontFamily: "var(--font-mono)",
                }}
              >
                M
              </div>
              <div>
                <h2
                  style={{
                    fontSize: 18,
                    fontWeight: 700,
                    color: "var(--text-primary)",
                    margin: 0,
                    letterSpacing: "-0.01em",
                  }}
                >
                  Market Maker
                </h2>
                <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 2 }}>
                  {activeMarkets} markets &middot; BTC ${btcPrice.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                </div>
              </div>
            </div>
          </div>

          {/* Right: P&L */}
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 4, fontWeight: 500 }}>
              Total P&L
            </div>
            <div
              className="mono"
              style={{
                fontSize: 32,
                fontWeight: 700,
                letterSpacing: "-0.02em",
                lineHeight: 1,
                color: totalPnl >= 0 ? "var(--green)" : "var(--red)",
              }}
            >
              {totalPnl >= 0 ? "+" : "-"}${formatUsd(totalPnl)}
            </div>
          </div>
        </div>

        {/* Stats row */}
        <div
          style={{
            display: "flex",
            gap: 32,
            marginTop: 20,
            paddingBottom: 16,
          }}
        >
          {[
            { label: "Total Fills", value: String(stats.totalFills) },
            {
              label: "Realized",
              value: `$${formatUsd(stats.realizedPnl)}`,
              color: stats.realizedPnl >= 0 ? "var(--green)" : "var(--red)",
            },
            {
              label: "Unrealized",
              value: `$${formatUsd(stats.unrealizedPnl)}`,
              color: stats.unrealizedPnl >= 0 ? "var(--green)" : "var(--red)",
            },
            { label: "Outstanding", value: `${outstandingOrders} orders` },
          ].map((s, i) => (
            <div key={i}>
              <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginBottom: 2, fontWeight: 500 }}>
                {s.label}
              </div>
              <div
                className="mono"
                style={{ fontSize: 16, fontWeight: 600, color: s.color ?? "var(--text-primary)" }}
              >
                {s.value}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ─── Active Quotes (Order Book View) ─── */}
      <div style={{ borderTop: "1px solid var(--border-subtle)" }}>
        <div
          style={{
            padding: "12px 24px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
            Active Quotes
          </span>
          <span className="mono" style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
            {bids.length} bids &middot; {asks.length} asks
          </span>
        </div>

        {activeQuotes.length === 0 ? (
          <div
            style={{
              padding: "24px",
              textAlign: "center",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              color: "var(--text-tertiary)",
            }}
          >
            No active quotes
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 1,
              padding: "0 24px 16px",
            }}
          >
            {/* Bids side */}
            <div>
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  letterSpacing: "0.04em",
                  textTransform: "uppercase" as const,
                  color: "var(--green)",
                  marginBottom: 8,
                  fontFamily: "var(--font-mono)",
                }}
              >
                Bids
              </div>
              {bids.slice(0, 8).map((q, i) => (
                <QuoteRow key={`bid-${i}`} quote={q} />
              ))}
              {bids.length === 0 && (
                <div style={{ fontSize: 11, color: "var(--text-tertiary)", padding: "8px 0" }}>
                  No bids
                </div>
              )}
            </div>

            {/* Asks side */}
            <div>
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  letterSpacing: "0.04em",
                  textTransform: "uppercase" as const,
                  color: "var(--red)",
                  marginBottom: 8,
                  fontFamily: "var(--font-mono)",
                }}
              >
                Asks
              </div>
              {asks.slice(0, 8).map((q, i) => (
                <QuoteRow key={`ask-${i}`} quote={q} />
              ))}
              {asks.length === 0 && (
                <div style={{ fontSize: 11, color: "var(--text-tertiary)", padding: "8px 0" }}>
                  No asks
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ─── Inventory ─── */}
      {positions.length > 0 && (
        <div style={{ borderTop: "1px solid var(--border-subtle)" }}>
          <div style={{ padding: "12px 24px" }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
              Inventory ({positions.length} positions)
            </span>
          </div>
          <div style={{ padding: "0 24px 16px", display: "flex", flexWrap: "wrap", gap: 8 }}>
            {positions.map((p, i) => (
              <InventoryPill key={i} entry={p} />
            ))}
          </div>
        </div>
      )}

      {/* ─── Recent Fills ─── */}
      {recentFills.length > 0 && (
        <div style={{ borderTop: "1px solid var(--border-subtle)" }}>
          <div style={{ padding: "12px 24px" }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
              Recent Fills
            </span>
          </div>
          <div style={{ padding: "0 24px 16px" }}>
            {recentFills.slice(0, 8).map((f, i) => (
              <div
                key={i}
                className="animate-fade-in"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "8px 0",
                  borderBottom:
                    i < Math.min(recentFills.length, 8) - 1
                      ? "1px solid var(--border-subtle)"
                      : "none",
                  animationDelay: `${i * 30}ms`,
                }}
              >
                <span
                  className="mono"
                  style={{
                    fontWeight: 700,
                    fontSize: 12,
                    color: f.side === "BID" ? "var(--green)" : "var(--red)",
                    width: 32,
                  }}
                >
                  {f.side}
                </span>
                <span
                  className="mono"
                  style={{ fontSize: 12, color: "var(--text-secondary)" }}
                >
                  {shortTicker(f.ticker)}
                </span>
                <span
                  className="mono"
                  style={{ fontSize: 12, color: "var(--text-primary)" }}
                >
                  @{f.price.toFixed(2)}&cent; &times; {f.size.toFixed(0)}
                </span>
                <span
                  style={{
                    marginLeft: "auto",
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                  }}
                >
                  {timeAgo(f.timestamp)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function QuoteRow({ quote }: { quote: MmQuote }) {
  const isBid = quote.side === "BID";
  const color = isBid ? "var(--green)" : "var(--red)";
  const bg = isBid ? "var(--green-bg)" : "var(--red-bg)";

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "5px 10px",
        marginBottom: 2,
        borderRadius: "var(--radius-sm)",
        background: bg,
        fontFamily: "var(--font-mono)",
        fontSize: 11,
      }}
    >
      <span style={{ color, fontWeight: 600 }}>
        {quote.price.toFixed(2)}&cent;
      </span>
      <span style={{ color: "var(--text-secondary)" }}>
        {quote.size.toFixed(0)} qty
      </span>
      <span style={{ color: "var(--text-tertiary)", fontSize: 10 }}>
        {shortTicker(quote.ticker)}
      </span>
    </div>
  );
}

function InventoryPill({ entry }: { entry: MmInventoryEntry }) {
  const isLong = entry.quantity > 0;
  return (
    <div
      className="mono"
      style={{
        padding: "6px 12px",
        borderRadius: "var(--radius-md)",
        background: isLong ? "var(--green-bg)" : "var(--red-bg)",
        border: `1px solid ${isLong ? "rgba(0, 210, 106, 0.15)" : "rgba(255, 71, 87, 0.15)"}`,
        fontSize: 11,
        fontWeight: 600,
        color: isLong ? "var(--green)" : "var(--red)",
      }}
    >
      {isLong ? "+" : ""}{entry.quantity} &middot; {entry.tokenId.slice(-6)}
    </div>
  );
}
