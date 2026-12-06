// Author / Owner: Emre Eken
/**
 * Small-Box Arena // Room Session Lifecycle, Role/Color Selection & Spectator Overflow
 */

import {
  GAMES_CATALOG,
  MAX_LOBBY_MEMBERS,
  PLAYER_SLOTS,
  SPECTATOR_ROLE
} from '../shared/constants.js';
import {
  buildPongPacket,
  buildRoomStatePacket,
  PACKET_TYPES
} from '../shared/protocol.js';
import { BumpersSession } from './sessions/bumpersSession.js';
import { SymmetrySession } from './sessions/symmetrySession.js';
import { ArcadeSession } from './sessions/arcadeSession.js';

export class RoomManager {
  constructor(transportMode, getServerTime) {
    this.transportMode = transportMode;
    this.getServerTime = getServerTime;
    this.rooms = new Map(); // roomCode -> Room
  }

  // Generate a unique 4-digit lobby code
  generateRoomCode() {
    let code;
    do {
      code = String(Math.floor(1000 + Math.random() * 9000));
    } while (this.rooms.has(code));
    return code;
  }

  // Allocate and register a new lobby room state
  createRoom(roomCode) {
    const room = {
      roomCode,
      members: new Map(), // connId -> { id, conn, number, label, role }
      nextMemberNum: 1,
      hostMemberId: null,
      activeGame: null,
      matchId: 0,
      matchPlayers: [], // Exact slots playing in current match (others spectate)
      mods: {},
      session: null
    };
    this.rooms.set(roomCode, room);
    return room;
  }

  // Collect color slots currently claimed by room members
  getOccupiedColorRoles(room) {
    const taken = new Set();
    for (const m of room.members.values()) {
      if (PLAYER_SLOTS.includes(m.role)) {
        taken.add(m.role);
      }
    }
    return taken;
  }

  // Return occupied color slots in canonical p1..p4 order
  getActiveColorSlots(room) {
    const taken = this.getOccupiedColorRoles(room);
    return PLAYER_SLOTS.filter((s) => taken.has(s));
  }

  // Serialize roster metadata for lobby UI rendering
  serializeMembers(room) {
    return Array.from(room.members.values()).map((m) => ({
      id: m.id,
      label: m.label,
      role: m.role,
      isHost: m.id === room.hostMemberId
    }));
  }

  // Resolve current host role for client UI display
  getHostSlot(room) {
    const host = room.members.get(room.hostMemberId);
    return host ? host.role : 'p1';
  }

  // Route validated incoming packet to the matching room handler
  async handlePacket(conn, packet) {
    if (!packet || typeof packet !== 'object' || typeof packet.type !== 'string') return;
    try {
      switch (packet.type) {
        case PACKET_TYPES.JOIN_ROOM:
          await this.handleJoinRoom(conn, packet);
          break;

        case PACKET_TYPES.ROOM_ACTION:
          this.handleRoomAction(conn, packet);
          break;

        case PACKET_TYPES.CLIENT_INPUT:
          this.handleClientInput(conn, packet);
          break;

        case PACKET_TYPES.ACTION_EVENT:
          this.handleActionEvent(conn, packet);
          break;

        case PACKET_TYPES.PING:
          this.handlePing(conn, packet);
          break;

        default:
          break;
      }
    } catch (err) {
      console.error(`[RoomManager] Packet handling error (${packet.type}):`, err.message);
    }
  }

  // Create or join a room, assign initial role/host status, and initiate transport offer
  async handleJoinRoom(conn, packet) {
    if (conn.roomCode) {
      this.handleDisconnect(conn);
    }

    let requestedCode = String(packet.roomCode || '').trim();
    const wantsCreate = Boolean(packet.create) || requestedCode === '' || requestedCode === 'NEW';

    let room = null;
    if (wantsCreate) {
      if (!/^\d{4}$/.test(requestedCode) || this.rooms.has(requestedCode)) {
        requestedCode = this.generateRoomCode();
      }
      room = this.createRoom(requestedCode);
    } else {
      room = this.rooms.get(requestedCode);
      if (!room) {
        conn.sendControl({
          type: PACKET_TYPES.ERROR,
          code: 'ROOM_NOT_FOUND',
          message: `Lobby ${requestedCode} not found`
        });
        return;
      }
    }

    if (room.members.size >= MAX_LOBBY_MEMBERS) {
      conn.sendControl({
        type: PACKET_TYPES.ERROR,
        code: 'ROOM_FULL',
        message: `Lobby is full (max ${MAX_LOBBY_MEMBERS} people)`
      });
      return;
    }

    // Assign first open color slot, or Spectator if all 4 colors are occupied or a match is already running
    const takenColors = this.getOccupiedColorRoles(room);
    const assignedRole = room.session
      ? SPECTATOR_ROLE
      : (PLAYER_SLOTS.find((s) => !takenColors.has(s)) || SPECTATOR_ROLE);

    const memberNum = room.nextMemberNum++;
    const isHost = room.hostMemberId === null;
    if (isHost) {
      room.hostMemberId = conn.id;
    }

    const member = {
      id: conn.id,
      conn,
      number: memberNum,
      label: `Player ${memberNum}`,
      role: assignedRole
    };

    room.members.set(conn.id, member);
    conn.roomCode = room.roomCode;
    conn.slot = assignedRole;

    // Prepare WebRTC SDP offer if on the WebRTC site (undefined on WebSocket site)
    let offer;
    try {
      offer = await conn.prepareRoomOffer();
    } catch (err) {
      console.error(`[Room ${room.roomCode}] Failed to prepare transport offer:`, err.message);
      room.members.delete(conn.id);
      conn.roomCode = null;
      conn.slot = null;
      conn.sendControl({
        type: PACKET_TYPES.ERROR,
        code: 'RTC_INIT_FAILED',
        message: err.message
      });
      return;
    }

    conn.sendControl(
      buildRoomStatePacket({
        roomCode: room.roomCode,
        memberId: conn.id,
        slot: member.role,
        players: this.getActiveColorSlots(room),
        members: this.serializeMembers(room),
        matchPlayers: [...room.matchPlayers],
        matchId: room.matchId,
        hostSlot: this.getHostSlot(room),
        hostMemberId: room.hostMemberId,
        isHost: conn.id === room.hostMemberId,
        transport: this.transportMode,
        activeGame: room.activeGame,
        mods: room.mods,
        offer
      })
    );
    conn.onRoomStateSent();

    this.broadcastRoomState(room, conn.id);
  }

  // Broadcast updated lobby roster and match metadata to room members
  broadcastRoomState(room, excludeConnId = null) {
    const players = this.getActiveColorSlots(room);
    const members = this.serializeMembers(room);
    const hostSlot = this.getHostSlot(room);

    // Send personalized ROOM_STATE with each recipient's own memberId and slot
    for (const member of room.members.values()) {
      if (member.id === excludeConnId) continue;
      member.conn.sendControl(
        buildRoomStatePacket({
          roomCode: room.roomCode,
          memberId: member.id,
          slot: member.role,
          players,
          members,
          matchPlayers: [...room.matchPlayers],
          matchId: room.matchId,
          hostSlot,
          hostMemberId: room.hostMemberId,
          isHost: member.id === room.hostMemberId,
          transport: this.transportMode,
          activeGame: room.activeGame,
          mods: room.mods
        })
      );
    }
  }

  // Process lobby role claims and host-only match start/restart/exit commands
  handleRoomAction(conn, packet) {
    if (!conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room) return;

    const member = room.members.get(conn.id);
    if (!member) return;

    // 1. Any member in the lobby may choose an unoccupied color or switch to Spectator
    if (packet.action === 'CLAIM_ROLE') {
      if (room.session) return; // Lock roles while a match is running
      const desired = packet.role;
      if (desired === SPECTATOR_ROLE) {
        member.role = SPECTATOR_ROLE;
        conn.slot = SPECTATOR_ROLE;
        this.broadcastRoomState(room);
        return;
      }

      if (PLAYER_SLOTS.includes(desired)) {
        const occupiedByOther = Array.from(room.members.values()).some(
          (m) => m.id !== member.id && m.role === desired
        );
        if (occupiedByOther) {
          conn.sendControl({
            type: PACKET_TYPES.ERROR,
            code: 'ROLE_TAKEN',
            message: 'That color is already selected by another player.'
          });
          return;
        }
        member.role = desired;
        conn.slot = desired;
        this.broadcastRoomState(room);
      }
      return;
    }

    // 2. Match lifecycle actions are strictly HOST-ONLY
    if (conn.id !== room.hostMemberId) {
      conn.sendControl({
        type: PACKET_TYPES.ERROR,
        code: 'HOST_ONLY',
        message: 'Only the lobby host can select or control games.'
      });
      return;
    }

    if (packet.action === 'START_MATCH') {
      const requestedKey = packet.gameKey;
      const gameKey =
        typeof requestedKey === 'string' && Object.hasOwn(GAMES_CATALOG, requestedKey)
          ? requestedKey
          : 'bumpers';
      const gameMeta = GAMES_CATALOG[gameKey];

      const readyColorSlots = this.getActiveColorSlots(room);
      if (readyColorSlots.length < gameMeta.minPlayers) {
        conn.sendControl({
          type: PACKET_TYPES.ERROR,
          code: 'NOT_ENOUGH_PLAYERS',
          message: `At least ${gameMeta.minPlayers} active players must select a color to start ${gameMeta.title}.`
        });
        return;
      }

      if (readyColorSlots.length > gameMeta.maxPlayers) {
        const excess = readyColorSlots.length - gameMeta.maxPlayers;
        conn.sendControl({
          type: PACKET_TYPES.ERROR,
          code: 'TOO_MANY_PLAYERS',
          message: `${gameMeta.title} supports at most ${gameMeta.maxPlayers} active players. ${excess} player${excess > 1 ? 's' : ''} must switch to Spectator first.`
        });
        return;
      }

      const rawMods = packet.mods && typeof packet.mods === 'object' ? packet.mods : {};
      const cleanMods = {
        turbo: Boolean(rawMods.turbo),
        lunar: Boolean(rawMods.lunar),
        chaos: Boolean(rawMods.chaos),
        dvd: Boolean(rawMods.dvd),
        pinball: Boolean(rawMods.pinball),
        blackhole: Boolean(rawMods.blackhole)
      };

      const matchSlots = [...readyColorSlots];
      room.matchId++;
      room.activeGame = gameKey;
      room.matchPlayers = matchSlots;
      room.mods = cleanMods;

      if (gameKey === 'bumpers') {
        room.session = new BumpersSession(matchSlots, room.mods);
      } else if (gameKey === 'symmetryclash') {
        room.session = new SymmetrySession(matchSlots, room.mods);
      } else {
        room.session = new ArcadeSession(gameKey, matchSlots, room.mods);
      }

      this.broadcastRoomState(room);
    } else if (packet.action === 'RESTART_MATCH') {
      if (room.session) {
        room.matchId++;
        room.session.restartMatch();
        this.broadcastRoomState(room);
      }
    } else if (packet.action === 'EXIT_MATCH') {
      room.activeGame = null;
      room.matchPlayers = [];
      room.session = null;
      this.broadcastRoomState(room);
    }
  }

  // Forward player input window to the active game session
  handleClientInput(conn, packet) {
    if (!conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room || !room.session) return;
    const member = room.members.get(conn.id);
    if (!member || !room.matchPlayers.includes(member.role)) return; // Spectators cannot send inputs
    room.session.enqueueClientInput(member.role, packet);
  }

  // Forward player ACTION_EVENT with authoritative timestamp to the active game session
  handleActionEvent(conn, packet) {
    if (!conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    if (!room || !room.session) return;
    const member = room.members.get(conn.id);
    if (!member || !room.matchPlayers.includes(member.role)) return;
    room.session.handleActionEvent(member.role, packet, this.getServerTime());
  }

  // Reply to clock/RTT ping over the active game transport channel
  handlePing(conn, packet) {
    const pong = buildPongPacket(packet.sendTime || 0, this.getServerTime());
    if (conn.isGameChannelReady()) {
      conn.sendGame(pong);
    } else {
      conn.sendControl(pong);
    }
  }

  // Clean up leaving member, reassign host if needed, and end match if <2 active players
  handleDisconnect(conn) {
    if (!conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    conn.roomCode = null;
    conn.slot = null;

    if (!room) return;
    const departing = room.members.get(conn.id);
    room.members.delete(conn.id);

    if (room.members.size === 0) {
      this.rooms.delete(room.roomCode);
      return;
    }

    // Reassign host if the host left
    if (room.hostMemberId === conn.id) {
      const nextHost = room.members.values().next().value;
      room.hostMemberId = nextHost ? nextHost.id : null;
    }

    // If an active playing participant left and fewer than 2 active match players remain, return to lobby
    if (room.session && departing && room.matchPlayers.includes(departing.role)) {
      const stillPresentMatchPlayers = room.matchPlayers.filter((slot) =>
        Array.from(room.members.values()).some((m) => m.role === slot)
      );
      if (stillPresentMatchPlayers.length < 2) {
        room.activeGame = null;
        room.matchPlayers = [];
        room.session = null;
      }
    }

    this.broadcastRoomState(room);
  }

  /**
   * Executed at exactly 60 Hz by AuthoritativeGameLoop.
   * Broadcasts snapshots to ALL active players AND Spectators in the room.
   */
  tickAllRooms(serverTime) {
    // Advance each active room session once per tick and fan out snapshots
    for (const room of this.rooms.values()) {
      if (!room.session) continue;
      const snapshotPacket = room.session.step(serverTime);
      snapshotPacket.matchId = room.matchId;
      for (const member of room.members.values()) {
        if (member.conn.isGameChannelReady()) {
          member.conn.sendGame(snapshotPacket);
        }
      }
    }
  }
}
