"use client";

import type { BtcResolvedTrade, BtcPendingTrade, ArbTradeEntry, MmFill } from "../types";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function timeAgo(timestamp: string): string {
  const diff = Date.now() - new Date(timestamp).getTime();
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

function formatUsd(n: number, decimals = 2): string {
  return Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

// ─── Unified trade entry type ────────────────────────────────────────────────

type FeedItem =
  | { kind: "btc-resolved"; trade: BtcResolvedTrade }
  | { kind: "btc-pending"; trade: BtcPendingTrade }
  | { kind: "arb"; trade: ArbTradeEntry }
  | { kind: "mm-fill"; fill: MmFill };

// ─── Component ───────────────────────────────────────────────────────────────

export default function ActivityFeed({
  btcTrades,
  btcPending,
  arbTrades,
  mmFills,
}: {
  btcTrades: BtcResolvedTrade[];
  btcPending: BtcPendingTrade[];
  arbTrades: ArbTradeEntry[];
  mmFills: MmFill[];
}) {
  // Build and sort feed items
  const items: (FeedItem & { sortKey: string })[] = [
    ...btcTrades.map((t) => ({ kind: "btc-resolved" as const, trade: t, sortKey: t.timestamp })),
    ...btcPending.map((t) => ({ kind: "btc-pending" as const, trade: t, sortKey: new Date().toISOString() })),
    ...arbTrades.map((t) => ({ kind: "arb" as const, trade: t, sortKey: t.timestamp })),
    ...mmFills.map((f) => ({ kind: "mm-fill" as const, fill: f, sortKey: f.timestamp })),
  ];
  items.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

  const visible = items.slice(0, 20);

  if (visible.length === 0) {
    return (
      <div className="card" style={{ padding: "32px 24px", textAlign: "center", background: "var(--bg-surface)" }}>
        <div className="mono animate-pulse" style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
          [ AWAITING_TRADE_TELEMETRY ]
        </div>
      </div>
    );
  }

  return (
    <div className="card" style={{ background: "var(--bg-surface)", padding: 0 }}>
      <div
        style={{
          padding: "12px 20px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid var(--border-strong)",
          background: "rgba(0,0,0,0.5)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span className="status-dot online" style={{ background: "var(--text-primary)", boxShadow: "0 0 10px var(--text-primary)" }} />
          <span className="display-font" style={{ fontWeight: 700, fontSize: 16, color: "var(--text-primary)", letterSpacing: "0.1em" }}>
            GLOBAL_TRANSACTION_FEED
          </span>
        </div>
        <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>
          LOG_COUNT: {items.length.toString().padStart(4, "0")}
        </span>
      </div>

      <div style={{ maxHeight: 360, overflowY: "auto", overflowX: "hidden" }}>
        {visible.map((item, i) => (
          <FeedRow key={i} item={item} index={i} />
        ))}
      </div>
    </div>
  );
}

// ─── Feed Row ────────────────────────────────────────────────────────────────

function FeedRow({ item, index }: { item: FeedItem; index: number }) {
  const baseStyle: React.CSSProperties = {
    padding: "10px 20px",
    display: "flex",
    alignItems: "center",
    gap: 16,
    borderBottom: "1px solid var(--border-subtle)",
    animationDelay: `${index * 30}ms`,
    background: index % 2 === 0 ? "transparent" : "rgba(255,255,255,0.01)",
    transition: "background 0.2s",
  };

  if (item.kind === "btc-resolved") {
    const t = item.trade;
    const isWin = t.won === true;
    return (
      <div className="animate-fade-in hover:bg-white/5" style={baseStyle}>
        <span
          className="display-font"
          style={{
            width: 48,
            textAlign: "center",
            fontSize: 12,
            fontWeight: 700,
            padding: "4px 0",
            border: "1px solid var(--orange)",
            background: "var(--orange-bg)",
            color: "var(--orange)",
          }}
        >
          SYS_01
        </span>
        <span
          className="mono"
          style={{
            width: 80,
            fontWeight: 700,
            fontSize: 12,
            color: t.side === "UP" ? "var(--green)" : "var(--red)",
          }}
        >
          {t.side === "UP" ? "\u25B2 UP_TRD" : "\u25BC DN_TRD"}
        </span>
        <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", width: 90 }}>
          @{t.entryPrice.toFixed(2)}&cent;
        </span>
        <span
          className="mono"
          style={{
            padding: "2px 8px",
            fontSize: 10,
            fontWeight: 700,
            border: `1px solid ${isWin ? "var(--green)" : "var(--red)"}`,
            color: isWin ? "var(--green)" : "var(--red)",
            background: isWin ? "var(--green-bg)" : "var(--red-bg)",
            textShadow: "none",
          }}
        >
          {isWin ? "PROFIT_SECURED" : "CAPITAL_LOST"}
        </span>
        <span
          className="display-font"
          style={{
            marginLeft: "auto",
            fontSize: 18,
            fontWeight: 700,
            color: t.pnl >= 0 ? "var(--green)" : "var(--red)",
            textShadow: "none",
          }}
        >
          {t.pnl >= 0 ? "+" : "-"}${formatUsd(t.pnl)}
        </span>
        <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)", width: 60, textAlign: "right" }}>
          {timeAgo(t.timestamp)}
        </span>
      </div>
    );
  }

  if (item.kind === "btc-pending") {
    const t = item.trade;
    return (
      <div className="animate-fade-in" style={{ ...baseStyle, borderLeft: "4px solid var(--amber)", background: "var(--amber-bg)" }}>
        <span
          className="display-font"
          style={{
            width: 48,
            textAlign: "center",
            fontSize: 12,
            fontWeight: 700,
            padding: "4px 0",
            border: "1px solid var(--orange)",
            background: "rgba(247,147,26,0.3)",
            color: "var(--orange)",
          }}
        >
          SYS_01
        </span>
        <span
          className="mono"
          style={{
            width: 80,
            fontWeight: 700,
            fontSize: 12,
            color: t.side === "UP" ? "var(--green)" : "var(--red)",
          }}
        >
          {t.side === "UP" ? "\u25B2 UP_TRD" : "\u25BC DN_TRD"}
        </span>
        <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", width: 90 }}>
          @{t.entryPrice.toFixed(2)}&cent;
        </span>
        <span
          className="mono animate-pulse"
          style={{
            padding: "2px 8px",
            fontSize: 10,
            fontWeight: 700,
            border: "1px solid var(--amber)",
            color: "var(--amber)",
            background: "transparent",
            boxShadow: "0 0 10px rgba(251,191,36,0.2) inset"
          }}
        >
          AWAITING_RESOLVE
        </span>
        <span
          className="mono"
          style={{
            marginLeft: "auto",
            fontSize: 12,
            fontWeight: 600,
            color: "var(--amber)",
          }}
        >
          T_MINUS: {t.secondsToResolve}s
        </span>
      </div>
    );
  }

  if (item.kind === "arb") {
    const t = item.trade;
    return (
      <div className="animate-fade-in hover:bg-white/5" style={baseStyle}>
        <span
          className="display-font"
          style={{
            width: 48,
            textAlign: "center",
            fontSize: 12,
            fontWeight: 700,
            padding: "4px 0",
            border: "1px solid var(--purple)",
            background: "var(--purple-bg)",
            color: "var(--purple)",
          }}
        >
          SYS_02
        </span>
        <span
          className="mono"
          style={{
            flex: 1,
            fontSize: 11,
            color: "var(--text-secondary)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
          title={t.question}
        >
          {t.question}
        </span>
        <span
          className="mono"
          style={{
            padding: "2px 8px",
            fontSize: 10,
            fontWeight: 700,
            border: "1px solid var(--green)",
            color: "var(--green)",
            background: "var(--green-bg)",
          }}
        >
          ARBITRAGE_EXECUTED
        </span>
        <span
          className="display-font"
          style={{
            fontSize: 18,
            fontWeight: 700,
            color: "var(--green)",
            textShadow: "none"}}
        >
          +${formatUsd(t.profit)}
        </span>
        <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)", width: 60, textAlign: "right" }}>
          {timeAgo(t.timestamp)}
        </span>
      </div>
    );
  }

  // Fallback for mm-fill
  return null;
}

