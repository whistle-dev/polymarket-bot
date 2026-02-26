"use client";

import { useEffect, useRef, useState, useCallback } from "react";

interface UseWebSocketOptions<T> {
  url: string;
  onMessage?: (data: T) => void;
  reconnectInterval?: number;
}

interface UseWebSocketReturn<T> {
  data: T | null;
  connected: boolean;
  lastUpdate: number;
  send: (msg: unknown) => void;
}

export function useWebSocket<T>({
  url,
  onMessage,
  reconnectInterval = 3000,
}: UseWebSocketOptions<T>): UseWebSocketReturn<T> {
  const [data, setData] = useState<T | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const connect = useCallback(function doConnect() {
    if (!mountedRef.current) return;

    try {
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (mountedRef.current) {
          setConnected(true);
        }
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        try {
          const parsed = JSON.parse(event.data) as T;
          setData(parsed);
          setLastUpdate(Date.now());
          onMessage?.(parsed);
        } catch {
          // ignore parse errors
        }
      };

      ws.onclose = () => {
        if (mountedRef.current) {
          setConnected(false);
          reconnectTimeoutRef.current = setTimeout(doConnect, reconnectInterval);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      if (mountedRef.current) {
        reconnectTimeoutRef.current = setTimeout(doConnect, reconnectInterval);
      }
    }
  }, [url, reconnectInterval, onMessage]);

  useEffect(() => {
    mountedRef.current = true;
    connect();

    return () => {
      mountedRef.current = false;
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [connect]);

  const send = useCallback((msg: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  return { data, connected, lastUpdate, send };
}
