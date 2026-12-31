// Author / Owner: Berke Arslan
// WebRTC server transport: handles room signaling over WebSocket and sends real-time game data
// over an unordered, unreliable UDP DataChannel (no Head-of-Line blocking).

import { createRequire } from 'node:module';
import { WebSocketServer } from 'ws';
import { buildRtcSignalPacket, PACKET_TYPES, safeParsePacket } from '../../shared/protocol.js';
import { MAX_WS_PAYLOAD_BYTES, ServerClientConnection } from './transportInterface.js';

const require = createRequire(import.meta.url);
let cachedPeerConnection = null;

function getPeerConnectionClass() {
  if (!cachedPeerConnection) {
    const ndc = require('node-datachannel');
    cachedPeerConnection = ndc.PeerConnection || ndc.default?.PeerConnection;
  }
  return cachedPeerConnection;
}

const DEFAULT_ICE_SERVERS = (process.env.STUN_SERVERS || 'stun:stun.l.google.com:19302')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const UDP_PORT_MIN = Number(process.env.UDP_PORT_MIN || 40000);
const UDP_PORT_MAX = Number(process.env.UDP_PORT_MAX || 40100);

// Per-client WebRTC peer + unreliable UDP DataChannel connection
class WebRtcClientConnection extends ServerClientConnection {
  constructor(id, ws, onGamePacket) {
    super(id, ws, 'webrtc');
    this.pc = null;
    this.dc = null;
    this.dcOpen = false;
    this.roomStateSent = false;
    this.pendingLocalCandidates = [];
    this.onGamePacket = onGamePacket;
  }

  // Create PeerConnection, bind UDP DataChannel, and return local SDP offer
  async prepareRoomOffer() {
    this.closePeer();
    this.roomStateSent = false;
    this.pendingLocalCandidates = [];

    const rtcConfig = {
      iceServers: DEFAULT_ICE_SERVERS,
      portRangeBegin: UDP_PORT_MIN,
      portRangeEnd: UDP_PORT_MAX,
      maxMessageSize: 65536
    };

    const PeerConnection = getPeerConnectionClass();
    this.pc = new PeerConnection(`sba-${this.id}`, rtcConfig);

    return new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          const desc = this.pc ? this.pc.localDescription() : null;
          if (desc && desc.sdp) {
            resolve({ type: desc.type || 'offer', sdp: desc.sdp });
          } else {
            reject(new Error('WebRTC SDP offer generation timed out'));
          }
        }
      }, 3000);

      this.pc.onLocalDescription((sdp, type) => {
        if (!settled && (type === 'offer' || !type)) {
          settled = true;
          clearTimeout(timeout);
          resolve({ type: 'offer', sdp });
        }
      });

      this.pc.onLocalCandidate((candidate, mid) => {
        if (!candidate) return;
        const icePayload = { candidate, sdpMid: mid || '0' };
        if (this.roomStateSent) {
          this.sendControl(buildRtcSignalPacket({ ice: icePayload }));
        } else {
          this.pendingLocalCandidates.push(icePayload);
        }
      });

      // Unordered + Unreliable UDP DataChannel (eliminates TCP Head-of-Line blocking).
      // A packet lifetime is used instead of `maxRetransmits: 0`: that option only stops retransmission
      // of packets that were already sent, so on a slow, jittery path (300 ms +/- 15 ms) the SCTP layer sends
      // below 60 snapshots/s and the unsent backlog (and RTT) grows without bound. With a lifetime, packets
      // that wait longer than 40 ms are discarded and the newest snapshot always goes out next. Packets that
      // were sent and lost are still not retransmitted in time (40 ms is far below the retransmission timer).
      this.dc = this.pc.createDataChannel('game', {
        unordered: true,
        maxPacketLifeTime: 40
      });

      this.dc.onOpen(() => {
        this.dcOpen = true;
      });

      this.dc.onClosed(() => {
        this.dcOpen = false;
      });

      this.dc.onError(() => {
        this.dcOpen = false;
      });

      // Enforce rate limit, parse packet, and dispatch DataChannel message
      this.dc.onMessage((msg) => {
        const rawStr = typeof msg === 'string' ? msg : Buffer.from(msg).toString('utf8');
        const byteLen = Buffer.byteLength(rawStr, 'utf8');
        const verdict = this.checkIncomingRate(byteLen);
        if (verdict === 'disconnect') {
          this.cleanup();
          return;
        }
        if (verdict === 'drop') return;

        this.bytesReceived += byteLen;
        this.packetsReceived++;

        const packet = safeParsePacket(rawStr);
        if (packet && this.onGamePacket) {
          this.onGamePacket(this, packet, 'dc', byteLen);
        }
      });
    });
  }

  // Flush queued local ICE candidates once ROOM_STATE reaches the client
  onRoomStateSent() {
    this.roomStateSent = true;
    // Drain candidates collected before initial SDP offer response
    while (this.pendingLocalCandidates.length > 0) {
      const ice = this.pendingLocalCandidates.shift();
      this.sendControl(buildRtcSignalPacket({ ice }));
    }
  }

  // Apply remote SDP answer or ICE candidate received via WebSocket signaling
  handleRtcSignal(packet) {
    if (!this.pc) return;
    try {
      if (packet.answer && packet.answer.sdp) {
        this.pc.setRemoteDescription(packet.answer.sdp, packet.answer.type || 'answer');
      }
      if (packet.ice && packet.ice.candidate) {
        this.pc.addRemoteCandidate(packet.ice.candidate, packet.ice.sdpMid || '0');
      }
    } catch (err) {
      console.error(`[WebRTC] Signal error for ${this.id}:`, err.message);
    }
  }

  // Return true once UDP DataChannel is open for snapshots and inputs
  isGameChannelReady() {
    return Boolean(this.dc && this.dcOpen && this.dc.isOpen());
  }

  // Send JSON packet over unreliable DataChannel and update byte/packet counters
  sendGame(packetObj) {
    if (!this.isGameChannelReady()) return false;
    try {
      const raw = JSON.stringify(packetObj);
      const ok = this.dc.sendMessage(raw);
      if (ok) {
        this.bytesSent += Buffer.byteLength(raw, 'utf8');
        this.packetsSent++;
      }
      return ok;
    } catch {
      return false;
    }
  }

  // Tear down DataChannel and PeerConnection resources
  closePeer() {
    this.dcOpen = false;
    try {
      if (this.dc) {
        this.dc.close();
        this.dc = null;
      }
    } catch {
      // ignore
    }
    try {
      if (this.pc) {
        this.pc.close();
        this.pc = null;
      }
    } catch {
      // ignore
    }
  }

  cleanup() {
    this.closePeer();
    super.cleanup();
  }
}

// WebRTC signaling server managing WebSocket control + UDP game peers
export class WebRtcTransportServer {
  constructor(httpServer, { onConnect, onPacket, onDisconnect }) {
    this.mode = 'webrtc';
    this.nextClientId = 1;
    this.clients = new Map();

    this.wss = new WebSocketServer({
      server: httpServer,
      path: '/ws',
      maxPayload: MAX_WS_PAYLOAD_BYTES
    });

    // Accept signaling WebSocket connection for each joining player
    this.wss.on('connection', (ws) => {
      const clientId = `rtc-${this.nextClientId++}`;
      const conn = new WebRtcClientConnection(clientId, ws, onPacket);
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
        if (!packet) return;

        if (packet.type === PACKET_TYPES.RTC_SIGNAL) {
          conn.handleRtcSignal(packet);
          return;
        }

        if (onPacket) {
          onPacket(conn, packet, 'ws', byteLen);
        }
      });

      ws.on('close', () => {
        conn.closePeer();
        this.clients.delete(clientId);
        if (onDisconnect) onDisconnect(conn);
      });

      ws.on('error', () => {
        // Handled on close
      });
    });
  }

  // Close all WebRTC peers/sockets and terminate signaling server
  close() {
    // Clean up every active WebRTC client session
    for (const conn of this.clients.values()) {
      conn.cleanup();
    }
    this.clients.clear();
    this.wss.close();
  }
}
