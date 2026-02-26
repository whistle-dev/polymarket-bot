"use client";

import { useState } from "react";
import { useWebSocket } from "./hooks/useWebSocket";
import type { BtcState, ArbState } from "./types";
import BtcHero from "./components/BtcHero";
import ArbHero from "./components/ArbHero";
import BotCard from "./components/BotCard";
import ActivityFeed from "./components/ActivityFeed";
import ControlPanel from "./components/ControlPanel";
import AlertToast from "./components/AlertToast";
import LogViewer from "./components/LogViewer";

type Tab = "btc" | "arb";

export default function Dashboard() {
  const btc = useWebSocket<BtcState>({ url: "ws://localhost:3001" });
  const arb = useWebSocket<ArbState>({ url: "ws://localhost:3002" });
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>("btc");

  const btcSessionPnl = btc.data?.stats.sessionPnl ?? btc.data?.stats.totalPnl ?? 0;
  const btcAllTimePnl = btc.data?.stats.allTimePnl ?? btcSessionPnl;

  const arbSessionProfit = arb.data?.stats.sessionProfit ?? arb.data?.stats.totalProfit ?? 0;
  const arbAllTimeProfit = arb.data?.stats.allTimeProfit ?? arbSessionProfit;

  const sessionPnl = btcSessionPnl + arbSessionProfit;
  const allTimePnl = btcAllTimePnl + arbAllTimeProfit;

  const formatSessionTime = (iso?: string) => {
    if (!iso) return "--:--:--";
    return iso.slice(11, 19);
  };

  const sessionStartBreakdown = [
    `BTC [${formatSessionTime(btc.data?.sessionStartedAt)}]`,
    `ARB [${formatSessionTime(arb.data?.sessionStartedAt)}]`,
  ].join("  ");

  const totalTrades =
    (btc.data?.stats.totalTrades ?? 0) +
    (arb.data?.stats.totalArbs ?? 0);

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--bg-base)",
        padding: "0 0 60px",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* ─── Alert Toasts ─── */}
      <AlertToast
        btcTrades={btc.data?.recentTrades ?? []}
        arbTrades={arb.data?.recentTrades ?? []}
        soundEnabled={soundEnabled}
      />

      {/* ─── Top Bar - Industrial Header ─── */}
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 100,
          borderBottom: "1px solid var(--border-accent)",
          background: "rgba(2, 2, 2, 0.9)",
          backdropFilter: "blur(10px)",
          WebkitBackdropFilter: "blur(10px)",
          boxShadow: "0 4px 20px rgba(0, 240, 255, 0.05)",
        }}
      >
        {/* Top Decorative Line */}
        <div style={{ height: 2, background: "var(--blue)", width: "100%", opacity: 0.8 }} />
        
        <div
          style={{
            maxWidth: 1600,
            margin: "0 auto",
            padding: "0 24px",
            height: 56,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          {/* Logo / System Status */}
          <div className="flex items-center gap-4">
            <div className="display-font animate-pulse" style={{ color: "var(--blue)", fontSize: 22, fontWeight: 700, textShadow: "none"}}>
              RASMUS_TERMINAL
            </div>
            
            <span
              className="display-font"
              style={{
                fontSize: 12,
                fontWeight: 700,
                padding: "2px 8px",
                border: "1px solid var(--red)",
                color: "var(--bg-base)",
                background: "var(--red)",
                boxShadow: "0 0 10px var(--red)",
              }}
            >
              DRY RUN
            </span>
            {(btc.data?.paused || arb.data?.paused) && (
              <span
                className="display-font animate-pulse"
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  padding: "2px 8px",
                  border: "1px solid var(--amber)",
                  color: "var(--amber)",
                  background: "var(--amber-bg)",
                }}
              >
                SYS_PAUSED
              </span>
            )}
          </div>

          {/* Aggregate stats */}
          <div className="flex items-center gap-8">
            <div className="flex flex-col items-end">
              <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>SESSION_PNL</span>
              <span
                className="mono"
                style={{
                  fontSize: 18,
                  fontWeight: 700,
                  color: sessionPnl >= 0 ? "var(--green)" : "var(--red)",
                }}
              >
                {sessionPnl >= 0 ? "+" : ""}${Math.abs(sessionPnl).toFixed(2)}
              </span>
            </div>
            
            <div className="flex flex-col items-end">
              <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>ALL_TIME_PNL</span>
              <span
                className="mono"
                style={{
                  fontSize: 18,
                  fontWeight: 700,
                  color: allTimePnl >= 0 ? "var(--green)" : "var(--red)",
                }}
              >
                {allTimePnl >= 0 ? "+" : ""}${Math.abs(allTimePnl).toFixed(2)}
              </span>
            </div>
            
            <div className="flex flex-col items-end">
              <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>TOTAL_TRADES</span>
              <span className="mono" style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)" }}>
                {totalTrades.toString().padStart(4, "0")}
              </span>
            </div>
            
            <div className="flex flex-col items-end">
              <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>SESSION_START</span>
              <span className="mono" style={{ fontSize: 12, fontWeight: 500, color: "var(--text-secondary)" }}>
                {sessionStartBreakdown}
              </span>
            </div>

            {/* Divider */}
            <div style={{ width: 1, height: 30, background: "var(--border-strong)" }} />

            {/* Sound toggle */}
            <button
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="mono hover:bg-white/5 transition-colors"
              style={{
                padding: "4px 12px",
                border: `1px solid ${soundEnabled ? "var(--green)" : "var(--border-default)"}`,
                background: soundEnabled ? "var(--green-bg)" : "transparent",
                color: soundEnabled ? "var(--green)" : "var(--text-tertiary)",
                fontSize: 11,
                cursor: "pointer",
                boxShadow: soundEnabled ? "0 0 8px var(--green-bg)" : "none",
              }}
            >
              AUDIO_{soundEnabled ? "ON" : "OFF"}
            </button>

            {/* Connection indicators */}
            <div className="flex items-center gap-4">
              {(
                [
                  { key: "BTC", connected: btc.connected },
                  { key: "ARB", connected: arb.connected },
                ] as const
              ).map(({ key, connected }) => (
                <div key={key} className="flex items-center gap-2">
                  <div
                    style={{
                      width: 6,
                      height: 12,
                      background: connected ? "var(--green)" : "var(--red)",
                      boxShadow: `0 0 8px ${connected ? "var(--green)" : "var(--red)"}`,
                    }}
                  />
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      color: connected ? "var(--text-primary)" : "var(--text-tertiary)",
                    }}
                  >
                    {key}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* ─── Main Content ─── */}
      <main style={{ maxWidth: 1600, margin: "0 auto", padding: "32px 24px", width: "100%", flex: 1 }}>
        
        {/* Subsystem Selectors / Overview */}
        <div style={{ display: "flex", gap: 24, marginBottom: 32 }}>
          <div style={{ flex: 1 }}>
            <BotCard
              name="BTC_5MIN_DIRECTIONAL"
              badge="SYS_01"
              badgeColor="var(--orange)"
              connected={btc.connected}
              paused={btc.data?.paused ?? false}
              pnl={btcSessionPnl}
              pnlLabel="SESSION_PNL"
              stats={[
                { label: "TRADES", value: (btc.data?.stats.totalTrades ?? 0).toString().padStart(3, "0") },
                { label: "WINS", value: (btc.data?.stats.wins ?? 0).toString().padStart(3, "0"), color: "var(--green)" },
                {
                  label: "WIN_RATE",
                  value: btc.data?.stats.totalTrades ? `${((btc.data.stats.winRate ?? 0) * 100).toFixed(1)}%` : "00.0%",
                },
                {
                  label: "ALL_TIME",
                  value: `${btcAllTimePnl >= 0 ? "+" : "-"}$${Math.abs(btcAllTimePnl).toFixed(2)}`,
                  color: btcAllTimePnl >= 0 ? "var(--green)" : "var(--red)",
                },
              ]}
              sparkData={btc.data?.pnlHistory ?? []}
              sparkColor="var(--orange)"
              subtitle={`ACTIVE_MKTS: ${(btc.data?.activeMarkets ?? 0).toString().padStart(2, "0")}`}
              selected={activeTab === "btc"}
              onClick={() => setActiveTab("btc")}
            />
          </div>

          <div style={{ flex: 1 }}>
            <BotCard
              name="SPORTS_ARBITRAGE"
              badge="SYS_02"
              badgeColor="var(--purple)"
              connected={arb.connected}
              paused={arb.data?.paused ?? false}
              pnl={arbSessionProfit}
              pnlLabel="SESSION_PROFIT"
              stats={[
                { label: "ARBS", value: (arb.data?.stats.totalArbs ?? 0).toString().padStart(3, "0"), color: "var(--green)" },
                {
                  label: "AVG_PROFIT",
                  value: arb.data?.stats.avgProfit ? `$${arb.data.stats.avgProfit.toFixed(2)}` : "$0.00",
                },
                {
                  label: "ALL_TIME",
                  value: `${arbAllTimeProfit >= 0 ? "+" : "-"}$${Math.abs(arbAllTimeProfit).toFixed(2)}`,
                  color: arbAllTimeProfit >= 0 ? "var(--green)" : "var(--red)",
                },
                { label: "MONITORED_MKTS", value: (arb.data?.matchMarkets ?? 0).toString().padStart(4, "0") },
              ]}
              sparkData={arb.data?.pnlHistory ?? []}
              sparkColor="var(--purple)"
              subtitle={`SCAN_SEQ: ${(arb.data?.scanCount ?? 0).toString().padStart(6, "0")}`}
              selected={activeTab === "arb"}
              onClick={() => setActiveTab("arb")}
            />
          </div>
        </div>

        {/* Hero Section — switches based on active tab */}
        <div style={{ marginBottom: 32, animation: "fade-in 0.3s ease-out" }}>
          {activeTab === "btc" && <BtcHero data={btc.data} />}
          {activeTab === "arb" && <ArbHero data={arb.data} />}
        </div>

        {/* Activity Feed — full width */}
        <div style={{ marginBottom: 32 }}>
          <ActivityFeed
            btcTrades={btc.data?.recentTrades ?? []}
            btcPending={btc.data?.pendingTrades ?? []}
            arbTrades={arb.data?.recentTrades ?? []}
            mmFills={[]}
          />
        </div>

        {/* Controls + Logs */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "320px 1fr",
            gridTemplateRows: "360px",
            gap: 24,
          }}
        >
          <ControlPanel
            btcConfig={btc.data?.config ?? null}
            arbConfig={arb.data?.config ?? null}
            mmConfig={null}
            btcPaused={btc.data?.paused ?? false}
            arbPaused={arb.data?.paused ?? false}
            mmPaused={false}
            btcConnected={btc.connected}
            arbConnected={arb.connected}
            mmConnected={false}
            sendBtc={btc.send}
            sendArb={arb.send}
            sendMm={() => {}}
          />
          <LogViewer
            btcLogs={btc.data?.logs ?? []}
            arbLogs={arb.data?.logs ?? []}
          />
        </div>
      </main>

      {/* ─── Footer ─── */}
      <footer
        style={{
          borderTop: "1px solid var(--border-default)",
          background: "var(--bg-surface)",
          padding: "12px 24px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          position: "fixed",
          bottom: 0,
          width: "100%",
          zIndex: 90,
        }}
      >
        <div className="flex items-center gap-6">
          <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>
            SIMULATION_MODE_ACTIVE // NO_REAL_FUNDS_AT_RISK
          </span>
          <span className="mono" style={{ fontSize: 10, color: "var(--text-tertiary)" }}>
            SYS_VERSION: 2.1.0_DRY
          </span>
        </div>
        <span
          className="mono"
          style={{
            fontSize: 10,
            color: btc.connected || arb.connected ? "var(--green)" : "var(--red)",
          }}
        >
          {btc.data?.timestamp
            ? `LAST_SYNC: ${btc.data.timestamp.slice(11, 23)}`
            : "AWAITING_UPLINK..."}
        </span>
      </footer>
    </div>
  );
}
