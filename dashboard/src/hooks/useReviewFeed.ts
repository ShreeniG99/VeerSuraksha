/**
 * useReviewFeed — WebSocket feed for the review queue.
 *
 * Connects to the app-api WS endpoint (T22: /ws/flags).
 * Reconnects with exponential back-off on disconnect.
 * In development (VITE_MOCK_FEED=true or no WS URL set), injects mock items.
 *
 * Incoming WS message shape:
 *   { type: "FLAG_CREATED" | "FLAG_REVIEWED", data: FlagItem }
 *
 * The hook merges incoming items into the list (dedup by jobId).
 * Items already reviewed are updated in-place.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { type FlagItem, type WsStatus } from '../types';
import { MOCK_FLAGS } from '../mockData';

const WS_URL =
  (import.meta.env.VITE_WS_URL as string | undefined) ??
  'ws://localhost:4000/ws/flags';

const USE_MOCK =
  import.meta.env.VITE_MOCK_FEED === 'true' || import.meta.env.DEV;

const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS  = 30_000;

export function useReviewFeed() {
  const [items, setItems]     = useState<FlagItem[]>([]);
  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const wsRef   = useRef<WebSocket | null>(null);
  const attempt = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Merge helper ─────────────────────────────────────────────────────────
  const mergeItem = useCallback((incoming: FlagItem) => {
    setItems(prev => {
      const idx = prev.findIndex(i => i.jobId === incoming.jobId);
      if (idx === -1) return [incoming, ...prev];
      const updated = [...prev];
      updated[idx] = incoming;
      return updated;
    });
  }, []);

  // ── WebSocket connection ──────────────────────────────────────────────────
  const connect = useCallback(() => {
    if (USE_MOCK) return;   // real WS skipped in mock mode

    setWsStatus('connecting');
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsStatus('connected');
      attempt.current = 0;
    };

    ws.onmessage = (ev: MessageEvent<string>) => {
      try {
        const msg = JSON.parse(ev.data) as { type: string; data: FlagItem };
        if (msg.type === 'FLAG_CREATED' || msg.type === 'FLAG_REVIEWED') {
          mergeItem(msg.data);
        }
      } catch {
        // ignore malformed messages
      }
    };

    ws.onclose = () => {
      setWsStatus('disconnected');
      const delay = Math.min(
        RECONNECT_BASE_MS * Math.pow(2, attempt.current),
        RECONNECT_MAX_MS,
      );
      attempt.current += 1;
      timerRef.current = setTimeout(connect, delay);
    };

    ws.onerror = () => ws.close();
  }, [mergeItem]);

  // ── Mock feed (development) ───────────────────────────────────────────────
  useEffect(() => {
    if (!USE_MOCK) return;

    // Seed with all mock items immediately
    setItems(MOCK_FLAGS);
    setWsStatus('connected');

    // Drip in a new random item every 8 seconds to simulate live updates
    let mockIdx = 0;
    const interval = setInterval(() => {
      const item: FlagItem = {
        ...MOCK_FLAGS[mockIdx % MOCK_FLAGS.length],
        jobId: `mock-live-${Date.now()}`,
        timestamp: new Date().toISOString(),
      };
      mergeItem(item);
      mockIdx += 1;
    }, 8_000);

    return () => clearInterval(interval);
  }, [mergeItem]);

  // ── Real WS lifecycle ─────────────────────────────────────────────────────
  useEffect(() => {
    if (USE_MOCK) return;
    connect();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      wsRef.current?.close();
    };
  }, [connect]);

  return { items, wsStatus, mergeItem };
}
