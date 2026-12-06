// Authors: Emre Eken (Owner), Berke Arslan (Contributor - Dual-Transport Mode & ICE Config)
/**
 * Small-Box Arena // Authoritative Server Entrypoint
 * Supports launching identically configured WebSocket (TCP) and WebRTC DataChannel (UDP) sites:
 *   TRANSPORT_MODE=ws     PORT=3001 node server/index.js
 *   TRANSPORT_MODE=webrtc PORT=3002 node server/index.js
 */

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { PROTOCOL_VERSION, TICK_RATE } from '../shared/constants.js';
import { AuthoritativeGameLoop } from './gameLoop.js';
import { RoomManager } from './roomManager.js';
import { WsTransportServer } from './transports/wsTransport.js';
import { WebRtcTransportServer } from './transports/webrtcTransport.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Extract --key=value flag from process arguments
function parseCliArg(prefix) {
  const match = process.argv.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

// Create Express, HTTP server, RoomManager, 60 Hz GameLoop, and active transport server
export function createSmallBoxServer({
  transportMode = parseCliArg('--transport=') || process.env.TRANSPORT_MODE || 'ws',
  port = Number(parseCliArg('--port=') || process.env.PORT || 3000)
} = {}) {
  const normalizedMode = transportMode.toLowerCase() === 'webrtc' ? 'webrtc' : 'ws';

  const app = express();
  app.disable('x-powered-by');

  // Serve shared isomorphic modules at /shared and frontend assets at /
  app.use('/shared', express.static(path.join(ROOT_DIR, 'shared')));
  app.use(express.static(path.join(ROOT_DIR, 'public')));

  // [Contributor: Berke Arslan] Parse STUN URLs and normalize ws/webrtc transport selection
  const stunList = (process.env.STUN_SERVERS || 'stun:stun.l.google.com:19302')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  let gameLoop = null;
  let roomManager = null;

  // Expose transport mode, tick rate, and ICE servers to clients
  app.get('/api/info', (_req, res) => {
    res.json({
      name: 'Small-Box Arena',
      transport: normalizedMode,
      protocolVersion: PROTOCOL_VERSION,
      tickRate: TICK_RATE,
      iceServers: stunList.map((urls) => ({ urls })),
      activeRooms: roomManager ? roomManager.rooms.size : 0
    });
  });

  const httpServer = http.createServer(app);

  gameLoop = new AuthoritativeGameLoop((serverTime) => {
    roomManager.tickAllRooms(serverTime);
  });

  roomManager = new RoomManager(normalizedMode, () => gameLoop.nowMs());

  // [Contributor: Berke Arslan] Instantiate identical game server over WebSocket or WebRTC transport
  const TransportClass = normalizedMode === 'webrtc' ? WebRtcTransportServer : WsTransportServer;
  const transportServer = new TransportClass(httpServer, {
    onConnect: () => {},
    onPacket: (conn, packet) => {
      Promise.resolve(roomManager.handlePacket(conn, packet)).catch((err) => {
        console.error('[Server] Unhandled packet rejection:', err.message);
      });
    },
    onDisconnect: (conn) => {
      roomManager.handleDisconnect(conn);
    }
  });

  return {
    app,
    httpServer,
    transportServer,
    roomManager,
    gameLoop,
    transportMode: normalizedMode,
    port,
    // Start HTTP listener and begin 60 Hz authoritative tick loop
    start() {
      return new Promise((resolve) => {
        httpServer.listen(port, '0.0.0.0', () => {
          const actualPort = httpServer.address().port;
          gameLoop.start();
          console.log('==============================================================');
          console.log('  SMALL-BOX ARENA // AUTHORITATIVE 60 HZ SERVER');
          console.log(`  Transport Site : ${normalizedMode.toUpperCase()} (${normalizedMode === 'webrtc' ? 'UDP DataChannel / Unordered-Unreliable' : 'TCP WebSocket / Ordered-Reliable'})`);
          console.log(`  Listening URL  : http://localhost:${actualPort}`);
          console.log('==============================================================');
          resolve(actualPort);
        });
      });
    },
    // Stop tick scheduler, active connections, and HTTP server
    async stop() {
      gameLoop.stop();
      transportServer.close();
      await new Promise((resolve) => httpServer.close(() => resolve()));
    }
  };
}

// Auto-start when invoked directly from CLI
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const srv = createSmallBoxServer();
  srv.start();
}
