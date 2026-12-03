/**
 * Small-Box Arena // Application-Layer Message Protocol
 * Defines packet types, builders, and validators used across both WebSocket and WebRTC sites.
 */

import { PROTOCOL_VERSION, TICK_RATE } from './constants.js';
import { round2, round3 } from './math2d.js';

export const PACKET_TYPES = {
  // Room & Signaling Packets (Always over WebSocket)
  JOIN_ROOM: 'JOIN_ROOM',
  ROOM_STATE: 'ROOM_STATE',
  RTC_SIGNAL: 'RTC_SIGNAL',
  ROOM_ACTION: 'ROOM_ACTION', // Lobby actions: CLAIM_ROLE, START_MATCH, RESTART_MATCH, EXIT_MATCH

  // Real-Time Game Traffic (WS on WebSocket site; UDP DataChannel on WebRTC site)
  CLIENT_INPUT: 'CLIENT_INPUT',
  SERVER_SNAPSHOT: 'SERVER_SNAPSHOT',
  ACTION_EVENT: 'ACTION_EVENT',
  PING: 'PING',
  PONG: 'PONG',
  ERROR: 'ERROR'
};

export function isControlPacket(type) {
  return (
    type === PACKET_TYPES.JOIN_ROOM ||
    type === PACKET_TYPES.ROOM_STATE ||
    type === PACKET_TYPES.RTC_SIGNAL ||
    type === PACKET_TYPES.ROOM_ACTION ||
    type === PACKET_TYPES.ERROR
  );
}

export function buildJoinRoomPacket(roomCode, create = false) {
  const pkt = {
    type: PACKET_TYPES.JOIN_ROOM,
    roomCode: String(roomCode || ''),
    clientVer: PROTOCOL_VERSION
  };
  if (create) pkt.create = true;
  return pkt;
}

export function buildRoomStatePacket({
  roomCode,
  memberId,
  slot,
  players,
  members = [],
  matchPlayers = [],
  matchId = 0,
  hostSlot = 'p1',
  hostMemberId = null,
  isHost = false,
  transport = 'ws',
  activeGame = null,
  mods = {},
  offer = undefined
}) {
  const pkt = {
    type: PACKET_TYPES.ROOM_STATE,
    roomCode,
    memberId,
    slot, // 'p1'|'p2'|'p3'|'p4'|'spectator'
    tickRate: TICK_RATE,
    transport,
    hostSlot,
    hostMemberId,
    isHost,
    players,
    members,
    matchPlayers,
    matchId,
    activeGame,
    mods
  };
  if (offer !== undefined) {
    pkt.offer = offer;
  }
  return pkt;
}

export function buildRtcSignalPacket({ answer, ice }) {
  const pkt = { type: PACKET_TYPES.RTC_SIGNAL };
  if (answer !== undefined) pkt.answer = answer;
  if (ice !== undefined) pkt.ice = ice;
  return pkt;
}

export function buildClientInputPacket(seq, tick, timestampMs, recentInputs) {
  return {
    type: PACKET_TYPES.CLIENT_INPUT,
    seq,
    tick,
    t: round2(timestampMs),
    inputs: recentInputs.map((inp) => ({
      seq: inp.seq,
      tick: inp.tick,
      mask: inp.mask | 0,
      aim: inp.aim !== undefined ? round3(inp.aim) : 0
    }))
  };
}

export function buildServerSnapshotPacket(tick, serverTimeMs, ackMap, entities, arena, events = undefined) {
  const pkt = {
    type: PACKET_TYPES.SERVER_SNAPSHOT,
    tick,
    serverTime: round2(serverTimeMs),
    ack: ackMap,
    entities,
    arena
  };
  if (events && events.length > 0) {
    pkt.events = events;
  }
  return pkt;
}

export function buildActionEventPacket({
  action,
  seq,
  targetId = null,
  viewTime,
  dirX = 0,
  dirY = 0,
  angle = 0
}) {
  const pkt = {
    type: PACKET_TYPES.ACTION_EVENT,
    action,
    viewTime: round2(viewTime)
  };
  if (targetId) pkt.targetId = targetId;
  if (seq !== undefined) pkt.seq = seq;
  if (dirX || dirY) {
    pkt.dirX = round3(dirX);
    pkt.dirY = round3(dirY);
  }
  if (angle) {
    pkt.angle = round3(angle);
  }
  return pkt;
}

export function buildPingPacket(sendTimeMs) {
  return {
    type: PACKET_TYPES.PING,
    sendTime: round2(sendTimeMs)
  };
}

export function buildPongPacket(sendTimeMs, serverTimeMs) {
  return {
    type: PACKET_TYPES.PONG,
    sendTime: round2(sendTimeMs),
    serverTime: round2(serverTimeMs)
  };
}

export function safeParsePacket(raw) {
  try {
    const str = typeof raw === 'string' ? raw : raw.toString('utf8');
    const obj = JSON.parse(str);
    if (!obj || typeof obj.type !== 'string') return null;
    return obj;
  } catch {
    return null;
  }
}
