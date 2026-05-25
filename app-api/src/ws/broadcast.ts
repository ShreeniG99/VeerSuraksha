/**
 * WebSocket broadcast hub — /ws/flags
 *
 * Usage (in index.ts):
 *   import { initWss } from './ws/broadcast';
 *   const server = http.createServer(app);
 *   initWss(server);
 *
 * All other modules call broadcast() to push messages to connected dashboards:
 *   import { broadcast } from './ws/broadcast';
 *   broadcast('FLAG_CREATED', flagItem);
 */

import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';

export type WsMessageType = 'FLAG_CREATED' | 'FLAG_REVIEWED';

export interface WsMessage {
  type: WsMessageType;
  data: unknown;
}

// Singleton WebSocket server; null until initWss() is called.
let _wss: WebSocketServer | null = null;

/**
 * Attach a WebSocketServer to an existing HTTP server.
 * Idempotent — calling twice on the same server is a no-op.
 */
export function initWss(server: http.Server): WebSocketServer {
  if (_wss) return _wss;

  _wss = new WebSocketServer({ server, path: '/ws/flags' });

  _wss.on('connection', (ws) => {
    // Dashboard connections are receive-only; ignore incoming frames.
    ws.on('error', () => ws.terminate());
  });

  return _wss;
}

/**
 * Send a typed message to all connected dashboard clients.
 * Safe to call when no WS server is attached (test environment).
 */
export function broadcast(type: WsMessageType, data: unknown): void {
  if (!_wss) return;
  const payload = JSON.stringify({ type, data } satisfies WsMessage);
  _wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}

/** Reset singleton — for use in tests only. */
export function _resetWssForTest(): void {
  _wss = null;
}
