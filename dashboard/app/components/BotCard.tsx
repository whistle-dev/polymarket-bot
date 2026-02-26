"use client";

import type { PnlPoint } from "../types";

// ─── Sparkline ───────────────────────────────────────────────────────────────

function Sparkline({ data, color, height = 48 }: { data: PnlPoint[]; color: string; height?: number }) {
  if (data.length < 2) {
    return (
      <div
        className="mono"
        style={{
          height,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 10,
          color: "var(--text-tertiary)",
          background: "rgba(0,0,0,0.2)",
          borderTop: "1px dashed var(--border-default)",
        }}
      >
        [ NO_DATA_STREAM ]
      </div>
    );
  }

  const w = 300;
  const h = height;
  const pad = 4;
  const values = data.map((d) => d.pnl);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const range = max - min || 1;

  const points = data
    .map((d, i) => {
      const x = pad + (i / (data.length - 1)) * (w - pad * 2);
      const y = pad + (h - pad * 2) - ((d.pnl - min) / range) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  // Zero line Y
  const zeroY = pad + (h - pad * 2) - ((0 - min) / range) * (h - pad * 2);

  // Fill path
  const fillPath = `M${pad},${zeroY.toFixed(1)} L${points} L${(pad + ((data.length - 1) / (data.length - 1)) * (w - pad * 2)).toFixed(1)},${zeroY.toFixed(1)} Z`;

  return (
    <div style={{ position: "relative", height, background: "rgba(0,0,0,0.4)", borderTop: "1px solid var(--border-subtle)", borderBottom: "1px solid var(--border-subtle)" }}>
      {/* Grid background */}
      <div style={{
        position: "absolute", inset: 0,
        backgroundImage: "linear-gradient(rgba(255,255,255,0.02) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.02) 1px, transparent 1px)",
        backgroundSize: "10px 10px"
      }} />
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} style={{ display: "block", position: "relative", zIndex: 1 }} preserveAspectRatio="none">
        <defs>
          <linearGradient id={`spark-grad-${color.replace(/[^a-z]/g, "")}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.3" />
            <stop offset="100%" stopColor={color} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        {/* Zero line */}
        <line x1={0} y1={zeroY} x2={w} y2={zeroY} stroke={min < 0 ? "rgba(255,255,255,0.2)" : "transparent"} strokeWidth="1" strokeDasharray="2 2" />
        {/* Fill */}
        <path d={fillPath} fill={`url(#spark-grad-${color.replace(/[^a-z]/g, "")})`} />
        {/* Line */}
        <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="miter" />
        {/* End dot */}
        <circle 
          cx={(pad + (w - pad * 2)).toFixed(1)} 
          cy={(pad + (h - pad * 2) - ((data[data.length-1].pnl - min) / range) * (h - pad * 2)).toFixed(1)} 
          r="2.5" fill={color} 
        />
      </svg>
    </div>
  );
}

// ─── Bot Card ────────────────────────────────────────────────────────────────

interface BotCardProps {
  name: string;
  badge: string;
  badgeColor: string;
  connected: boolean;
  paused: boolean;
  pnl: number;
  pnlLabel?: string;
  stats: { label: string; value: string | number; color?: string }[];
  sparkData: PnlPoint[];
  sparkColor: string;
  subtitle?: string;
  selected?: boolean;
  onClick?: () => void;
}

export default function BotCard({
  name,
  badge,
  badgeColor,
  connected,
  paused,
  pnl,
  pnlLabel = "Total P&L",
  stats,
  sparkData,
  sparkColor,
  subtitle,
  selected = false,
  onClick,
}: BotCardProps) {
  if (!connected) {
    return (
      <div
        className="card"
        onClick={onClick}
        style={{
          padding: 24,
          background: "var(--bg-surface)",
          cursor: onClick ? "pointer" : "default",
          borderColor: selected ? badgeColor : "var(--border-default)",
          filter: "grayscale(100%) opacity(0.5)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <div style={{ width: 8, height: 8, background: "var(--border-strong)" }} />
          <span className="display-font" style={{ fontWeight: 600, fontSize: 16, color: "var(--text-secondary)" }}>{name}</span>
        </div>
        <div className="mono" style={{ fontSize: 12, color: "var(--text-tertiary)", display: "flex", gap: 8 }}>
          <span>STATUS:</span> <span className="animate-pulse">OFFLINE_NO_SIGNAL</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="card"
      onClick={onClick}
      style={{
        cursor: onClick ? "pointer" : "default",
        borderColor: selected ? badgeColor : "var(--border-default)",
        boxShadow: selected ? `0 0 15px ${badgeColor}33, inset 0 0 20px ${badgeColor}11` : undefined,
        background: selected ? "var(--bg-elevated)" : "var(--bg-surface)",
        padding: 0,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Header Bar */}
      <div style={{ 
        padding: "12px 16px", 
        borderBottom: "1px solid var(--border-subtle)",
        display: "flex", 
        alignItems: "center", 
        justifyContent: "space-between",
        background: `linear-gradient(90deg, ${badgeColor}15 0%, transparent 100%)`
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="status-dot online" style={{ background: badgeColor, boxShadow: `0 0 10px ${badgeColor}` }} />
          <span className="display-font" style={{ fontWeight: 700, fontSize: 18, color: "var(--text-primary)", letterSpacing: "0.05em" }}>
            {name}
          </span>
          <span
            className="mono"
            style={{
              fontSize: 10,
              fontWeight: 700,
              padding: "2px 6px",
              border: `1px solid ${badgeColor}`,
              color: "var(--bg-base)",
              background: badgeColor,
            }}
          >
            {badge}
          </span>
          {paused && (
            <span
              className="mono animate-pulse"
              style={{
                fontSize: 10,
                fontWeight: 700,
                padding: "2px 6px",
                border: "1px solid var(--amber)",
                color: "var(--amber)",
                background: "var(--amber-bg)",
              }}
            >
              HALTED
            </span>
          )}
        </div>
        {subtitle && (
          <span className="mono" style={{ fontSize: 11, color: badgeColor }}>
            {subtitle}
          </span>
        )}
      </div>

      {/* Main Stats Area */}
      <div style={{ padding: "20px 24px", display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <div className="mono" style={{ fontSize: 11, color: "var(--text-tertiary)", marginBottom: 4, letterSpacing: "0.05em" }}>
            {pnlLabel}
          </div>
          <div
            className="display-font"
            style={{
              fontSize: 36,
              fontWeight: 700,
              color: pnl >= 0 ? "var(--green)" : "var(--red)",
              lineHeight: 1
            }}
          >
            {pnl >= 0 ? "+" : "-"}${Math.abs(pnl).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>

        {/* Small Data Grid */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px 24px", textAlign: "right" }}>
          {stats.map((s, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
              <div className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>
                {s.label}
              </div>
              <div
                className="mono"
                style={{ fontSize: 14, fontWeight: 600, color: s.color ?? "var(--text-primary)" }}
              >
                {s.value}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Sparkline */}
      <Sparkline data={sparkData} color={sparkColor} />
      
      {/* Bottom Accent */}
      {selected && (
        <div style={{ height: 2, background: badgeColor, width: "100%", boxShadow: `0 0 10px ${badgeColor}` }} />
      )}
    </div>
  );
}

