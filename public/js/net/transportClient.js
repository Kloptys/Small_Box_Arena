// Author / Owner: Berke Arslan
/**
 * Small-Box Arena // Unified Client Transport Layer (WebSocket TCP vs. WebRTC UDP DataChannel)
 */

import { PING_INTERVAL_MS } from '../../../shared/constants.js';
import {
  buildJoinRoomPacket,
  buildPingPacket,
  buildRtcSignalPacket,
  isControlPacket,
  PACKET_TYPES
} from '../../../shared/protocol.js';
import { diagnostics } from './diagnostics.js';

export class TransportClient {
  constructor() {
    this.ws = null;
    this.pc = null;
    this.dc = null;
    this.siteTransport = 'ws';
    this.iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];

    this.isConnected = false;
    this.isDataChannelOpen = false;
    this.roomCode = null;
    this.memberId = null;
    this.slot = null; // 'p1'|'p2'|'p3'|'p4'|'spectator'
    this.isHost = false;
    this.hostMemberId = null;
    this.players = [];
    this.members = [];
    this.matchPlayers = [];
    this.matchId = 0;

    this._pingInterval = null;
    this._pendingRemoteCandidates = [];
    this._remoteDescSet = false;

    this.onStatus = null;
    this.onRoomState = null;
    this.onGameSnapshot = null;
    this.onErrorPacket = null;
    this.onDisconnect = null;
  }

  // Query /api/info for server transport mode (ws/webrtc) and STUN servers
  async detectSiteInfo() {
    try {
      const res = await fetch('/api/info');
      if (res.ok) {
        const info = await res.json();
        this.siteTransport = info.transport === 'webrtc' ? 'webrtc' : 'ws';
        if (Array.isArray(info.iceServers) && info.iceServers.length > 0) {
          this.iceServers = info.iceServers;
        }
        diagnostics.transportMode = this.siteTransport;
      }
    } catch {
      // Fallback to ws
    }
    return this.siteTransport;
  }

  // Build WS or WSS signaling endpoint matching current page origin
  getWsUrl() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  // Open WebSocket signaling connection and join or host a lobby
  connectAndJoin({ roomCode = '', create = false }) {
    this.disconnect(true);
    this._emitStatus('Connecting...', 'muted');
    diagnostics.channelStatus = 'CONNECTING';

    const wsUrl = this.getWsUrl();
    this.ws = new WebSocket(wsUrl);

    this.ws.onopen = () => {
      const joinPkt = buildJoinRoomPacket(roomCode, create);
      this._sendWsRaw(joinPkt);
      this._startPingLoop();
    };

    this.ws.onmessage = async (ev) => {
      const raw = typeof ev.data === 'string' ? ev.data : '';
      diagnostics.recordRx(raw.length);
      let packet;
      try {
        packet = JSON.parse(raw);
      } catch {
        return;
      }
      await this._dispatchIncoming(packet);
    };

    this.ws.onclose = () => {
      this._handleClosed();
    };

    this.ws.onerror = () => {
      this._emitStatus('Connection error', 'red');
      if (this.onErrorPacket) {
        this.onErrorPacket({ code: 'CONN_ERR', message: 'Unable to reach server.' });
      }
    };
  }

  // Request lobby color or spectator role switch
  claimRole(role) {
    if (!this.isConnected) return;
    this.send({
      type: PACKET_TYPES.ROOM_ACTION,
      action: 'CLAIM_ROLE',
      role
    });
  }

  // Route parsed control or game packet from WebSocket or DataChannel
  async _dispatchIncoming(packet) {
    switch (packet.type) {
      case PACKET_TYPES.ROOM_STATE: {
        this.isConnected = true;
        this.roomCode = packet.roomCode;
        this.memberId = packet.memberId || this.memberId;
        this.slot = packet.slot;
        this.isHost = Boolean(packet.isHost);
        this.hostMemberId = packet.hostMemberId || null;
        this.players = packet.players || [];
        this.members = packet.members || [];
        this.matchPlayers = packet.matchPlayers || [];
        this.matchId = packet.matchId ?? 0;

        if (packet.transport) {
          this.siteTransport = packet.transport;
          diagnostics.transportMode = packet.transport;
        }

        if (this.siteTransport === 'ws') {
          diagnostics.channelStatus = 'WS OPEN (TCP)';
        }

        if (packet.offer && packet.offer.sdp) {
          await this._setupWebRtcFromOffer(packet.offer);
        }

        if (this.onRoomState) {
          this.onRoomState(packet);
        }
        break;
      }

      case PACKET_TYPES.RTC_SIGNAL: {
        if (packet.ice && packet.ice.candidate) {
          if (this.pc && this._remoteDescSet) {
            try {
              await this.pc.addIceCandidate(packet.ice);
            } catch {
              // ignore duplicate/late candidate
            }
          } else {
            this._pendingRemoteCandidates.push(packet.ice);
          }
        }
        break;
      }

      case PACKET_TYPES.SERVER_SNAPSHOT: {
        // UDP snapshots can arrive after the ROOM_STATE that started the next match
        if (packet.matchId !== this.matchId) break;
        diagnostics.observeSnapshotTime(packet.serverTime, packet.tick);
        if (this.onGameSnapshot) {
          this.onGameSnapshot(packet);
        }
        break;
      }

      case PACKET_TYPES.PONG: {
        diagnostics.onPong(packet.sendTime, packet.serverTime);
        break;
      }

      case PACKET_TYPES.ERROR: {
        this._emitStatus(packet.message || packet.code || 'Error', 'red');
        if (this.onErrorPacket) {
          this.onErrorPacket(packet);
        }
        if (!this.isConnected) {
          this.disconnect(true);
        }
        break;
      }

      default:
        break;
    }
  }

  // Initialize WebRTC PeerConnection from server SDP offer and wire DataChannel handlers
  async _setupWebRtcFromOffer(offer) {
    this._closePeerConnection();
    this._remoteDescSet = false;
    this._pendingRemoteCandidates = [];
    diagnostics.channelStatus = 'RTC NEGOTIATING...';

    this.pc = new RTCPeerConnection({
      iceServers: this.iceServers
    });

    this.pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this._sendWsRaw(
          buildRtcSignalPacket({
            ice: {
              candidate: ev.candidate.candidate,
              sdpMid: ev.candidate.sdpMid || '0'
            }
          })
        );
      }
    };

    this.pc.onconnectionstatechange = () => {
      if (!this.pc) return;
      if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'closed') {
        this.isDataChannelOpen = false;
        diagnostics.channelStatus = `RTC ${this.pc.connectionState.toUpperCase()}`;
      }
    };

    this.pc.ondatachannel = (ev) => {
      const channel = ev.channel;
      this.dc = channel;

      channel.onopen = () => {
        this.isDataChannelOpen = true;
        diagnostics.channelStatus = 'DATACHANNEL (UDP)';
      };

      channel.onclose = () => {
        this.isDataChannelOpen = false;
        diagnostics.channelStatus = 'DC CLOSED';
      };

      channel.onmessage = (msgEv) => {
        const raw = typeof msgEv.data === 'string'
          ? msgEv.data
          : new TextDecoder().decode(msgEv.data);
        diagnostics.recordRx(raw.length);
        try {
          const pkt = JSON.parse(raw);
          this._dispatchIncoming(pkt);
        } catch {
          // ignore malformed datagram
        }
      };
    };

    await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
    this._remoteDescSet = true;

    // Drain early remote ICE candidates once remote SDP description is ready
    while (this._pendingRemoteCandidates.length > 0) {
      const c = this._pendingRemoteCandidates.shift();
      try {
        await this.pc.addIceCandidate(c);
      } catch {
        // ignore
      }
    }

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);

    this._sendWsRaw(
      buildRtcSignalPacket({
        answer: {
          type: answer.type,
          sdp: answer.sdp
        }
      })
    );
  }

  // Route control packets via WS and real-time packets via UDP DataChannel when ready
  send(packetObj) {
    if (isControlPacket(packetObj.type) || this.siteTransport === 'ws') {
      return this._sendWsRaw(packetObj);
    }

    if (this.dc && this.dc.readyState === 'open') {
      const raw = JSON.stringify(packetObj);
      try {
        this.dc.send(raw);
        diagnostics.recordTx(raw.length);
        return true;
      } catch {
        return false;
      }
    }

    if (packetObj.type === PACKET_TYPES.PING) {
      return this._sendWsRaw(packetObj);
    }
    return false;
  }

  // Send serialized packet over WebSocket and record TX telemetry
  _sendWsRaw(packetObj) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const raw = JSON.stringify(packetObj);
    this.ws.send(raw);
    diagnostics.recordTx(raw.length);
    return true;
  }

  // Periodically transmit PING packets for RTT, jitter, and clock-offset tracking
  _startPingLoop() {
    this._stopPingLoop();
    this._pingInterval = setInterval(() => {
      if (this.isConnected) {
        this.send(buildPingPacket(performance.now()));
      }
    }, PING_INTERVAL_MS);
  }

  _stopPingLoop() {
    if (this._pingInterval) {
      clearInterval(this._pingInterval);
      this._pingInterval = null;
    }
  }

  // Close DataChannel and RTCPeerConnection handles
  _closePeerConnection() {
    this.isDataChannelOpen = false;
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

  _handleClosed() {
    this._stopPingLoop();
    this._closePeerConnection();
    const wasConnected = this.isConnected;
    this.isConnected = false;
    this.roomCode = null;
    this.memberId = null;
    this.slot = null;
    this.isHost = false;
    this.hostMemberId = null;
    this.players = [];
    this.members = [];
    this.matchPlayers = [];
    diagnostics.channelStatus = 'OFFLINE';
    if (wasConnected && this.onDisconnect) {
      this.onDisconnect();
    }
  }

  // Cleanly tear down transport connections and notify disconnect listeners
  disconnect(silent = false) {
    this._stopPingLoop();
    this._closePeerConnection();
    if (this.ws) {
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.isConnected = false;
    this.roomCode = null;
    this.memberId = null;
    this.slot = null;
    this.isHost = false;
    this.hostMemberId = null;
    this.players = [];
    this.members = [];
    this.matchPlayers = [];
    diagnostics.channelStatus = 'OFFLINE';
    if (!silent && this.onDisconnect) {
      this.onDisconnect();
    }
  }

  _emitStatus(msg, color) {
    if (this.onStatus) this.onStatus(msg, color);
  }
}

export const transportClient = new TransportClient();
export default transportClient;
