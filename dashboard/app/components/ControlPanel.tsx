"use client";

import { useState, useCallback } from "react";
import type {
  BtcConfig,
  ArbConfig,
  MmConfig,
  ControlMessage,
} from "../types";

// ─── Props ──────────────────────────────────────────────────────────────────

interface ControlPanelProps {
  btcConfig: BtcConfig | null;
  arbConfig: ArbConfig | null;
  mmConfig: MmConfig | null;
  btcPaused: boolean;
  arbPaused: boolean;
  mmPaused: boolean;
  btcConnected: boolean;
  arbConnected: boolean;
  mmConnected: boolean;
  sendBtc: (msg: ControlMessage) => void;
  sendArb: (msg: ControlMessage) => void;
  sendMm: (msg: ControlMessage) => void;
}

// ─── Inline Config Row ──────────────────────────────────────────────────────

function ConfigRow({
  label,
  value,
  unit,
  step,
  min,
  max,
  onSave,
}: {
  label: string;
  value: number;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  onSave: (v: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));

  const commit = useCallback(() => {
    const n = parseFloat(draft);
    if (!isNaN(n) && n !== value) {
      onSave(n);
    }
    setEditing(false);
  }, [draft, onSave, value]);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "6px 0",
        borderBottom: "1px dashed var(--border-default)",
      }}
    >
      <span
        className="mono"
        style={{
          fontSize: 10,
          color: "var(--text-tertiary)",
          fontWeight: 600,
          letterSpacing: "0.05em",
          textTransform: "uppercase"
        }}
      >
        {label}
      </span>
      {editing ? (
        <input
          type="number"
          value={draft}
          step={step}
          min={min}
          max={max}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setEditing(false);
          }}
          autoFocus
          className="mono"
          style={{
            width: 80,
            background: "var(--blue-bg)",
            border: "1px solid var(--blue)",
            color: "var(--blue)",
            padding: "2px 6px",
            fontSize: 11,
            textAlign: "right",
            outline: "none",
            boxShadow: "0 0 10px rgba(0,240,255,0.3) inset",
          }}
        />
      ) : (
        <span
          onClick={() => {
            setDraft(String(value));
            setEditing(true);
          }}
          title="CLICK_TO_MODIFY"
          className="mono hover:bg-white/5"
          style={{
            fontSize: 11,
            color: "var(--text-primary)",
            cursor: "pointer",
            padding: "2px 6px",
            border: "1px solid transparent",
            transition: "all 0.15s",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = "var(--border-strong)";
            e.currentTarget.style.color = "var(--blue)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = "transparent";
            e.currentTarget.style.color = "var(--text-primary)";
          }}
        >
          {value}
          {unit ? (
            <span style={{ color: "var(--text-tertiary)", marginLeft: 4 }}>
              {unit}
            </span>
          ) : null}
        </span>
      )}
    </div>
  );
}

// ─── Bot Section Header ─────────────────────────────────────────────────────

function BotSectionHeader({
  label,
  color,
  paused,
  connected,
  onToggle,
}: {
  label: string;
  color: string;
  paused: boolean;
  connected: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        marginBottom: 8,
        marginTop: 8,
        paddingBottom: 4,
        borderBottom: `2px solid ${color}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span
          className="display-font"
          style={{
            fontSize: 14,
            fontWeight: 700,
            letterSpacing: "0.05em",
            color: color
          }}
        >
          {label}
        </span>
      </div>
      <button
        onClick={onToggle}
        disabled={!connected}
        className="mono"
        style={{
          padding: "2px 8px",
          border: `1px solid ${paused ? "var(--green)" : "var(--amber)"}`,
          background: paused ? "var(--green-bg)" : "var(--amber-bg)",
          color: paused ? "var(--green)" : "var(--amber)",
          fontSize: 10,
          fontWeight: 700,
          cursor: connected ? "pointer" : "not-allowed",
          opacity: connected ? 1 : 0.4,
          boxShadow: paused ? "0 0 8px var(--green-bg)" : "0 0 8px var(--amber-bg)",
          textTransform: "uppercase"
        }}
      >
        {paused ? "SYS_RESUME" : "SYS_HALT"}
      </button>
    </div>
  );
}

// ─── Toggle Row (for boolean config like makerMode) ─────────────────────────

function ToggleRow({
  label,
  value,
  onToggle,
}: {
  label: string;
  value: boolean;
  onToggle: (v: boolean) => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "6px 0",
        borderBottom: "1px dashed var(--border-default)",
      }}
    >
      <span
        className="mono"
        style={{
          fontSize: 10,
          color: "var(--text-tertiary)",
          fontWeight: 600,
          letterSpacing: "0.05em",
          textTransform: "uppercase"
        }}
      >
        {label}
      </span>
      <button
        onClick={() => onToggle(!value)}
        className="mono"
        style={{
          fontSize: 10,
          fontWeight: 700,
          padding: "2px 12px",
          border: `1px solid ${value ? "var(--green)" : "var(--border-strong)"}`,
          background: value ? "var(--green-bg)" : "transparent",
          color: value ? "var(--green)" : "var(--text-tertiary)",
          cursor: "pointer",
          boxShadow: value ? "0 0 8px var(--green-bg)" : "none",
        }}
      >
        {value ? "ENABLED" : "DISABLED"}
      </button>
    </div>
  );
}

// ─── Main Component ─────────────────────────────────────────────────────────

export default function ControlPanel({
  btcConfig,
  arbConfig,
  mmConfig,
  btcPaused,
  arbPaused,
  mmPaused,
  btcConnected,
  arbConnected,
  mmConnected,
  sendBtc,
  sendArb,
  sendMm,
}: ControlPanelProps) {
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", background: "var(--bg-surface)", padding: 0 }}>
      {/* Header */}
      <div
        style={{
          padding: "12px 16px",
          borderBottom: "1px solid var(--border-strong)",
          background: "rgba(0,0,0,0.5)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <span
          className="display-font"
          style={{
            fontWeight: 700,
            fontSize: 16,
            color: "var(--text-primary)",
            letterSpacing: "0.1em",
          }}
        >
          SYS_PARAMETERS
        </span>
        <span
          className="mono animate-pulse"
          style={{
            fontSize: 10,
            color: "var(--blue)",
            fontWeight: 600,
            letterSpacing: "0.05em",
          }}
        >
          [WRITE_ACCESS: OK]
        </span>
      </div>

      {/* Scrollable config sections */}
      <div
        style={{
          padding: "16px 20px",
          flex: 1,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 24,
        }}
      >
        {/* ─── BTC Bot ─── */}
        {btcConfig && (
          <div>
            <BotSectionHeader
              label="BTC_DIRECTIONAL"
              color="var(--orange)"
              paused={btcPaused}
              connected={btcConnected}
              onToggle={() =>
                sendBtc({ type: btcPaused ? "resume" : "pause" })
              }
            />
            <ConfigRow
              label="Entry window"
              value={btcConfig.entryWindowSeconds}
              unit="s"
              step={5}
              min={5}
              max={120}
              onSave={(v) =>
                sendBtc({
                  type: "config",
                  key: "entryWindowSeconds",
                  value: v,
                })
              }
            />
            <ConfigRow
              label="Min edge"
              value={btcConfig.minEdgePercent}
              unit="%"
              step={0.5}
              min={0}
              max={50}
              onSave={(v) =>
                sendBtc({ type: "config", key: "minEdgePercent", value: v })
              }
            />
            <ConfigRow
              label="Position size"
              value={btcConfig.positionSizeUsd}
              unit="$"
              step={5}
              min={1}
              max={1000}
              onSave={(v) =>
                sendBtc({ type: "config", key: "positionSizeUsd", value: v })
              }
            />
            <ConfigRow
              label="Min entry price"
              value={btcConfig.minEntryPrice}
              step={0.01}
              min={0.01}
              max={0.99}
              onSave={(v) =>
                sendBtc({ type: "config", key: "minEntryPrice", value: v })
              }
            />
            <ConfigRow
              label="Min BTC move"
              value={btcConfig.minBtcMovePercent}
              unit="%"
              step={0.01}
              min={0}
              max={1}
              onSave={(v) =>
                sendBtc({
                  type: "config",
                  key: "minBtcMovePercent",
                  value: v,
                })
              }
            />
            <ToggleRow
              label="Maker mode"
              value={btcConfig.makerMode}
              onToggle={(v) =>
                sendBtc({ type: "config", key: "makerMode", value: v })
              }
            />
          </div>
        )}

        {/* ─── ARB Bot ─── */}
        {arbConfig && (
          <div>
            <BotSectionHeader
              label="SPORTS_ARB"
              color="var(--purple)"
              paused={arbPaused}
              connected={arbConnected}
              onToggle={() =>
                sendArb({ type: arbPaused ? "resume" : "pause" })
              }
            />
            <ConfigRow
              label="Arb threshold"
              value={arbConfig.arbThreshold}
              unit="$"
              step={0.01}
              min={0.9}
              max={1.1}
              onSave={(v) =>
                sendArb({ type: "config", key: "arbThreshold", value: v })
              }
            />
            <ConfigRow
              label="Min arb gap"
              value={arbConfig.minArbCents}
              unit="&cent;"
              step={0.1}
              min={0}
              max={10}
              onSave={(v) =>
                sendArb({ type: "config", key: "minArbCents", value: v })
              }
            />
            <ConfigRow
              label="Position size"
              value={arbConfig.positionSizeUsd}
              unit="$"
              step={100}
              min={100}
              max={50000}
              onSave={(v) =>
                sendArb({ type: "config", key: "positionSizeUsd", value: v })
              }
            />
            <ConfigRow
              label="Min liquidity"
              value={arbConfig.minLiquidity}
              unit="sh"
              step={1}
              min={1}
              max={1000}
              onSave={(v) =>
                sendArb({ type: "config", key: "minLiquidity", value: v })
              }
            />
          </div>
        )}

        {/* ─── MM Bot ─── */}
        {mmConfig && (
          <div>
            <BotSectionHeader
              label="MARKET_MAKER"
              color="var(--blue)"
              paused={mmPaused}
              connected={mmConnected}
              onToggle={() =>
                sendMm({ type: mmPaused ? "resume" : "pause" })
              }
            />
            <ConfigRow
              label="Spread target"
              value={mmConfig.spreadTargetCents}
              unit="&cent;"
              step={0.5}
              min={0.5}
              max={20}
              onSave={(v) =>
                sendMm({
                  type: "config",
                  key: "spreadTargetCents",
                  value: v,
                })
              }
            />
            <ConfigRow
              label="Position size"
              value={mmConfig.positionSizeUsd}
              unit="$"
              step={5}
              min={1}
              max={1000}
              onSave={(v) =>
                sendMm({ type: "config", key: "positionSizeUsd", value: v })
              }
            />
            <ConfigRow
              label="Max inventory"
              value={mmConfig.maxInventory}
              step={1}
              min={1}
              max={100}
              onSave={(v) =>
                sendMm({ type: "config", key: "maxInventory", value: v })
              }
            />
            <ConfigRow
              label="Inventory skew"
              value={mmConfig.inventorySkewCents}
              unit="&cent;"
              step={0.5}
              min={0}
              max={10}
              onSave={(v) =>
                sendMm({
                  type: "config",
                  key: "inventorySkewCents",
                  value: v,
                })
              }
            />
            <ConfigRow
              label="Min spread"
              value={mmConfig.minSpreadToQuote}
              step={0.005}
              min={0}
              max={0.5}
              onSave={(v) =>
                sendMm({
                  type: "config",
                  key: "minSpreadToQuote",
                  value: v,
                })
              }
            />
          </div>
        )}

        {/* Disconnected fallback */}
        {!btcConfig && !arbConfig && !mmConfig && (
          <div
            className="mono animate-pulse"
            style={{
              padding: "40px 0",
              textAlign: "center",
              color: "var(--text-tertiary)",
              fontSize: 12,
            }}
          >
            [ DISCONNECTED_FROM_CORE ]
          </div>
        )}
      </div>
    </div>
  );
}

