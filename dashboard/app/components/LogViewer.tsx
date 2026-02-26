"use client";

import { useRef, useEffect, useState, useMemo } from "react";
import type { LogEntry } from "../types";

// ─── Category Color Map ─────────────────────────────────────────────────────

const CAT_COLORS: Record<string, string> = {
  TRADE: "var(--green)",
  RESOLVE: "var(--amber)",
  ARB: "var(--green)",
  "ARB-NO": "var(--text-tertiary)",
  SCANNER: "var(--blue)",
  BINANCE: "var(--orange)",
  "POLY-WS": "var(--purple)",
  WS: "var(--purple)",
  BOOT: "var(--blue)",
  CONTROL: "var(--amber)",
  PRICE: "var(--text-tertiary)",
  POLL: "var(--text-tertiary)",
  SHUTDOWN: "var(--red)",
  LOG: "var(--text-tertiary)",
  FILL: "var(--green)",
  QUOTE: "var(--blue)",
  INVENTORY: "var(--amber)",
  MM: "var(--blue)",
};

const SOURCE_META: Record<string, { color: string; label: string }> = {
  BTC: { color: "var(--orange)", label: "BTC" },
  ARB: { color: "var(--purple)", label: "ARB" },
  MM: { color: "var(--blue)", label: "MM" },
};

type SourceFilter = "all" | "btc" | "arb" | "mm";

// ─── Main Component ─────────────────────────────────────────────────────────

export default function LogViewer({
  btcLogs,
  arbLogs,
  mmLogs,
}: {
  btcLogs: LogEntry[];
  arbLogs: LogEntry[];
  mmLogs?: LogEntry[];
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [filterState, setFilterState] = useState<SourceFilter>("all");
  const showMm = (mmLogs?.length ?? 0) > 0;
  
  const filter = (!showMm && filterState === "mm") ? "all" : filterState;
  const filterOptions: SourceFilter[] = showMm ? ["all", "btc", "arb", "mm"] : ["all", "btc", "arb"];

  // Merge, tag, sort, slice — memoized to avoid re-sorting every render
  const visible = useMemo(() => {
    const merged: (LogEntry & { source: "BTC" | "ARB" | "MM" })[] = [];
    for (const l of btcLogs) merged.push({ ...l, source: "BTC" });
    for (const l of arbLogs) merged.push({ ...l, source: "ARB" });
    for (const l of mmLogs ?? []) merged.push({ ...l, source: "MM" });
    merged.sort((a, b) => a.t.localeCompare(b.t));

    const filtered =
      filter === "all"
        ? merged
        : merged.filter((l) => l.source === filter.toUpperCase());

    return filtered.slice(-120);
  }, [btcLogs, arbLogs, mmLogs, filter]);

  // Auto-scroll to bottom on new entries
  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [visible.length, autoScroll]);

  const handleScroll = () => {
    if (!scrollRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
    setAutoScroll(scrollHeight - scrollTop - clientHeight < 30);
  };

  return (
    <div
      className="card"
      style={{ display: "flex", flexDirection: "column", height: 320, minHeight: 0 }}
    >
      {/* ─── Header with filter tabs ─── */}
      <div
        style={{
          padding: "10px 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid var(--border-subtle)",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            className="display-font"
            style={{
              fontSize: 14,
              color: "var(--text-primary)"
            }}
          >
            [ SYSTEM_LOGS ]
          </span>

          {/* Live / Paused indicator */}
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              marginLeft: 8,
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                background: autoScroll ? "var(--green)" : "var(--text-tertiary)",
                boxShadow: autoScroll ? "0 0 8px var(--green)" : "none",
                animation: autoScroll ? "pulse-glow 2s ease-in-out infinite" : "none",
              }}
            />
            <span
              className="mono"
              style={{
                fontSize: 9,
                fontWeight: 600,
                letterSpacing: "0.05em",
                color: autoScroll ? "var(--green)" : "var(--text-tertiary)",
              }}
            >
              {autoScroll ? "LIVE" : "SCROLL"}
            </span>
          </span>
        </div>

        {/* Filter pills */}
        <div
          style={{
            display: "flex",
            gap: 4,
          }}
        >
          {filterOptions.map((f) => {
            const active = filter === f;
            const accentColor =
              f === "btc"
                ? "var(--orange)"
                : f === "arb"
                  ? "var(--purple)"
                  : f === "mm"
                    ? "var(--blue)"
                    : "var(--text-primary)";
            const accentBg =
              f === "btc"
                ? "var(--orange-bg)"
                : f === "arb"
                  ? "var(--purple-bg)"
                  : f === "mm"
                    ? "var(--blue-bg)"
                    : "rgba(255, 255, 255, 0.05)";

            return (
              <button
                key={f}
                onClick={() => setFilterState(f)}
                style={{
                  padding: "4px 8px",
                  background: active ? accentBg : "transparent",
                  border: `1px solid ${active ? accentColor : "var(--border-default)"}`,
                  color: active ? accentColor : "var(--text-tertiary)",
                  fontFamily: "var(--font-mono)",
                  fontSize: 10,
                  fontWeight: 600,
                  letterSpacing: "0.05em",
                  textTransform: "uppercase" as const,
                  cursor: "pointer",
                  transition: "all 0.1s",
                  boxShadow: active ? `inset 0 0 8px ${accentBg}` : "none",
                }}
              >
                {active ? `[${f}]` : f}
              </button>
            );
          })}
        </div>
      </div>

      {/* ─── Log Body ─── */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        style={{
          flex: 1,
          minHeight: 0,
          overflow: "auto",
          padding: "6px 0",
          background: "var(--bg-surface)",
          fontFamily: "var(--font-mono)",
          fontSize: 10.5,
          lineHeight: 1.75,
        }}
      >
        {visible.length === 0 ? (
          <div
            className="animate-pulse"
            style={{
              color: "var(--text-tertiary)",
              padding: "32px 0",
              textAlign: "center",
              fontSize: 11,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
            }}
          >
            AWAITING_STREAM_DATA...
          </div>
        ) : (
          visible.map((entry, i) => {
            const meta = SOURCE_META[entry.source];
            const catColor =
              CAT_COLORS[entry.cat] ?? "var(--text-secondary)";

            return (
              <div
                key={i}
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  gap: 0,
                  padding: "0 12px",
                  whiteSpace: "nowrap",
                  borderLeft: "2px solid transparent",
                  transition: "background 0.1s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-elevated)";
                  e.currentTarget.style.borderLeftColor =
                    meta?.color ?? "var(--text-tertiary)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                  e.currentTarget.style.borderLeftColor = "transparent";
                }}
              >
                {/* Timestamp */}
                <span
                  style={{
                    color: "var(--text-tertiary)",
                    minWidth: 68,
                    fontSize: 10,
                    userSelect: "none",
                  }}
                >
                  {entry.t}
                </span>

                {/* Source badge */}
                <span
                  style={{
                    color: meta?.color ?? "var(--text-secondary)",
                    minWidth: 30,
                    fontWeight: 700,
                    fontSize: 9.5,
                    letterSpacing: "0.03em",
                  }}
                >
                  {meta?.label ?? entry.source}
                </span>

                {/* Category */}
                <span
                  style={{
                    color: catColor,
                    minWidth: 72,
                    fontWeight: 500,
                    fontSize: 10,
                  }}
                >
                  [{entry.cat}]
                </span>

                {/* Message */}
                <span
                  style={{
                    color: "var(--text-secondary)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {entry.msg}
                </span>
              </div>
            );
          })
        )}
      </div>

      {/* ─── Footer status bar ─── */}
      <div
        style={{
          padding: "5px 14px",
          borderTop: "1px solid var(--border-subtle)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexShrink: 0,
        }}
      >
        <span
          className="mono"
          style={{
            fontSize: 10,
            color: "var(--text-tertiary)",
            fontWeight: 600,
            letterSpacing: "0.05em",
          }}
        >
          {String(visible.length).padStart(4, "0")} ENTRIES
          {filter !== "all" ? ` :: ${filter.toUpperCase()}` : ""}
        </span>
        {!autoScroll && (
          <button
            onClick={() => {
              setAutoScroll(true);
              if (scrollRef.current) {
                scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
              }
            }}
            style={{
              padding: "2px 10px",
              borderRadius: 0,
              border: "1px solid var(--green)",
              background: "var(--green-bg)",
              color: "var(--green)",
              fontFamily: "var(--font-mono)",
              fontSize: 9,
              fontWeight: 700,
              cursor: "pointer",
              letterSpacing: "0.05em",
              textTransform: "uppercase",
              boxShadow: "0 0 10px rgba(0, 255, 65, 0.2)",
            }}
          >
            [ SNAP_TO_BOTTOM ]
          </button>
        )}
      </div>
    </div>
  );
}
