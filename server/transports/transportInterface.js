// Author / Owner: Berke Arslan
// Base client connection shared by WebSocket and WebRTC transports with packet size and rate limits.

export const MAX_WS_PAYLOAD_BYTES = 16 * 1024; // 16 KB (SDP offers/answers < 5 KB, game packets < 1 KB)
export const MAX_INCOMING_PKTS_PER_SEC = 240;  // 60 Hz inputs + actions + ping ≈ 65 pps; 240 gives safe burst margin
export const ABUSE_DISCONNECT_PKTS_PER_SEC = 600;

export class ServerClientConnection {
  constructor(id, ws, transportMode) {
    this.id = id;
    this.ws = ws;
    this.transportMode = transportMode; // 'ws' | 'webrtc'
    this.roomCode = null;
    this.slot = null;

    // Network metrics per client
    this.bytesSent = 0;
    this.bytesReceived = 0;
    this.packetsSent = 0;
    this.packetsReceived = 0;

    // Per-connection sliding 1-second rate window
    this._rateWindowStartMs = performance.now();
    this._rateWindowCount = 0;
  }

  /**
   * Checks per-connection incoming packet rate.
   * Returns 'allow', 'drop', or 'disconnect'.
   */
  checkIncomingRate(byteLen) {
    if (byteLen > MAX_WS_PAYLOAD_BYTES) {
      return 'disconnect';
    }
    const now = performance.now();
    if (now - this._rateWindowStartMs >= 1000) {
      this._rateWindowStartMs = now;
      this._rateWindowCount = 0;
    }
    this._rateWindowCount++;
    if (this._rateWindowCount > ABUSE_DISCONNECT_PKTS_PER_SEC) {
      return 'disconnect';
    }
    if (this._rateWindowCount > MAX_INCOMING_PKTS_PER_SEC) {
      return 'drop';
    }
    return 'allow';
  }

  // Serialize and send reliable control message over WebSocket
  sendControl(packetObj) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    const raw = JSON.stringify(packetObj);
    this.ws.send(raw);
    this.bytesSent += Buffer.byteLength(raw, 'utf8');
    this.packetsSent++;
    return true;
  }

  // Send real-time game packet (overridden by WebRTC DataChannel connection)
  sendGame(packetObj) {
    return this.sendControl(packetObj);
  }

  // Return transport handshake payload (SDP offer for WebRTC; none for WebSocket)
  async prepareRoomOffer() {
    return undefined;
  }

  // Hook invoked after initial ROOM_STATE delivery
  onRoomStateSent() {}

  // Handle inbound WebRTC signaling message (overridden in WebRTC subclass)
  handleRtcSignal(_packet) {}

  // Check whether game packet channel is ready to transmit
  isGameChannelReady() {
    return Boolean(this.ws && this.ws.readyState === 1);
  }

  // Close underlying transport resources on disconnect
  cleanup() {
    try {
      if (this.ws && this.ws.readyState === 1) {
        this.ws.close();
      }
    } catch {
      // ignore close errors
    }
  }
}
