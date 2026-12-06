// Author / Owner: Berke Arslan
/**
 * Small-Box Arena // WebSocket (TCP) Transport Pipeline
 * Carries all control AND real-time game traffic over a single reliable, ordered TCP WebSocket.
 */

import { WebSocketServer } from 'ws';
import { safeParsePacket } from '../../shared/protocol.js';
import { MAX_WS_PAYLOAD_BYTES, ServerClientConnection } from './transportInterface.js';

// WebSocket transport server binding /ws with per-client rate limits
export class WsTransportServer {
  constructor(httpServer, { onConnect, onPacket, onDisconnect }) {
    this.mode = 'ws';
    this.nextClientId = 1;
    this.clients = new Map();

    this.wss = new WebSocketServer({
      server: httpServer,
      path: '/ws',
      maxPayload: MAX_WS_PAYLOAD_BYTES
    });

    // Register lifecycle and message handlers for each new WebSocket client
    this.wss.on('connection', (ws) => {
      const clientId = `ws-${this.nextClientId++}`;
      const conn = new ServerClientConnection(clientId, ws, 'ws');
      this.clients.set(clientId, conn);

      if (onConnect) onConnect(conn);

      ws.on('message', (rawBuf) => {
        const byteLen = Buffer.isBuffer(rawBuf)
          ? rawBuf.length
          : Buffer.byteLength(String(rawBuf), 'utf8');

        const verdict = conn.checkIncomingRate(byteLen);
        if (verdict === 'disconnect') {
          ws.close(1008, 'Rate or payload limit exceeded');
          return;
        }
        if (verdict === 'drop') return;

        conn.bytesReceived += byteLen;
        conn.packetsReceived++;

        const packet = safeParsePacket(rawBuf);
        if (packet && onPacket) {
          onPacket(conn, packet, 'ws', byteLen);
        }
      });

      ws.on('close', () => {
        this.clients.delete(clientId);
        if (onDisconnect) onDisconnect(conn);
      });

      ws.on('error', () => {
        // Handled on close
      });
    });
  }

  // Close all active client sockets and shut down WebSocketServer
  close() {
    // Clean up each connected client before closing server socket
    for (const conn of this.clients.values()) {
      conn.cleanup();
    }
    this.clients.clear();
    this.wss.close();
  }
}
