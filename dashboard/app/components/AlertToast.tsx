"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import type { BtcResolvedTrade, ArbTradeEntry } from "../types";

interface Toast {
  id: number;
  message: string;
  type: "win" | "loss" | "arb";
  timestamp: number;
}

const TOAST_DURATION = 5000;
let nextId = 0;

// Web Audio API beep
function playBeep(type: "win" | "loss" | "arb") {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === "win") {
      osc.frequency.value = 880;
      gain.gain.value = 0.08;
    } else if (type === "loss") {
      osc.frequency.value = 220;
      gain.gain.value = 0.06;
    } else {
      osc.frequency.value = 660;
      gain.gain.value = 0.07;
    }

    osc.type = "sine";
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  } catch {
    // Audio not supported or blocked
  }
}

export default function AlertToast({
  btcTrades,
  arbTrades,
  soundEnabled,
}: {
  btcTrades: BtcResolvedTrade[];
  arbTrades: ArbTradeEntry[];
  soundEnabled: boolean;
}) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const prevBtcCount = useRef(0);
  const prevArbCount = useRef(0);

  const addToast = useCallback(
    (message: string, type: Toast["type"]) => {
      const id = nextId++;
      setToasts((prev) => [...prev, { id, message, type, timestamp: Date.now() }]);
      if (soundEnabled) playBeep(type);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, TOAST_DURATION);
    },
    [soundEnabled]
  );

  // Watch for new BTC trades
  useEffect(() => {
    if (btcTrades.length > prevBtcCount.current && prevBtcCount.current > 0) {
      const newTrades = btcTrades.slice(0, btcTrades.length - prevBtcCount.current);
      for (const t of newTrades) {
        const type = t.won ? "win" : "loss";
        const pnlStr = t.pnl >= 0 ? `+$${t.pnl.toFixed(4)}` : `-$${Math.abs(t.pnl).toFixed(4)}`;
        addToast(`EXEC::${t.side} => ${t.won ? "PROFIT" : "LOSS"} ${pnlStr}`, type);
      }
    }
    prevBtcCount.current = btcTrades.length;
  }, [btcTrades, addToast]);

  // Watch for new ARB trades
  useEffect(() => {
    if (arbTrades.length > prevArbCount.current && prevArbCount.current > 0) {
      const newTrades = arbTrades.slice(0, arbTrades.length - prevArbCount.current);
      for (const t of newTrades) {
        addToast(
          `ARB_CAPTURE => +$${t.profit.toFixed(2)} [${t.question.slice(0, 24)}...]`,
          "arb"
        );
      }
    }
    prevArbCount.current = arbTrades.length;
  }, [arbTrades, addToast]);

  if (toasts.length === 0) return null;

  return (
    <div
      style={{
        position: "fixed",
        top: 60,
        right: 16,
        zIndex: 1000,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        pointerEvents: "none",
      }}
    >
      {toasts.map((toast) => {
        const isWin = toast.type === "win";
        const isLoss = toast.type === "loss";
        
        const borderColor = isWin
          ? "var(--green)"
          : isLoss
            ? "var(--red)"
            : "var(--blue)";
            
        const textColor = isWin
          ? "var(--green)"
          : isLoss
            ? "var(--red)"
            : "var(--blue)";

        const bgColor = isWin
          ? "var(--green-bg)"
          : isLoss
            ? "var(--red-bg)"
            : "var(--blue-bg)";

        return (
          <div
            key={toast.id}
            className="animate-slide-in"
            style={{
              padding: "12px 16px",
              background: "var(--bg-card)",
              border: `1px solid ${borderColor}`,
              boxShadow: `4px 4px 0px rgba(0,0,0,0.8), inset 0 0 15px ${bgColor}`,
              fontFamily: "var(--font-mono)",
              fontSize: 13,
              color: "var(--text-primary)",
              fontWeight: 600,
              whiteSpace: "nowrap",
              pointerEvents: "auto",
              display: "flex",
              alignItems: "center",
              gap: 12,
              textTransform: "uppercase",
            }}
          >
            <div style={{
              width: 8,
              height: 8,
              background: textColor,
              boxShadow: `0 0 8px ${textColor}`
            }} />
            <span>
              <span style={{ color: textColor, marginRight: 8 }}>[SYS_ALERT]</span>
              {toast.message}
            </span>
          </div>
        );
      })}
    </div>
  );
}
