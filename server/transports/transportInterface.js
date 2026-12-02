/**
 * Small-Box Arena // Server Transport Layer Common Interface (PDF Section 3.3)
 * Ensures both WebSocket (TCP) and WebRTC DataChannel (UDP) sites share identical server logic.
 */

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
  }

  /**
   * Sends room/signaling control packets (always over WebSocket on both sites).
   */
  sendControl(packetObj) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    const raw = JSON.stringify(packetObj);
    this.ws.send(raw);
    this.bytesSent += Buffer.byteLength(raw, 'utf8');
    this.packetsSent++;
    return true;
  }

  /**
   * Sends real-time game packets (CLIENT_INPUT acks, SERVER_SNAPSHOT, PONG).
   * Overridden by WebRTC transport to transmit strictly over unordered/unreliable DataChannel.
   */
  sendGame(packetObj) {
    return this.sendControl(packetObj);
  }

  /**
   * Prepares transport-specific room negotiation payload (undefined on WS, SDP offer on WebRTC).
   */
  async prepareRoomOffer() {
    return undefined;
  }

  /**
   * Called immediately after ROOM_STATE has been sent so queued trickle ICE candidates can flush.
   */
  onRoomStateSent() {}

  /**
   * Processes incoming RTC_SIGNAL packet (no-op on WS site).
   */
  handleRtcSignal(_packet) {}

  isGameChannelReady() {
    return Boolean(this.ws && this.ws.readyState === 1);
  }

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
