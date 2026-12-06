// Author / Owner: Emre Eken
/**
 * Small-Box Arena // Authoritative 60 Hz Session Wrapper for Arena Showdown (2 Players)
 */

import { buildServerSnapshotPacket } from '../../shared/protocol.js';
import {
  createShowdownState,
  serializeShowdownSnapshot,
  stepShowdownWorld
} from '../../shared/physics/showdownPhysics.js';

const GAME_DRIVERS = {
  showdown: {
    create: createShowdownState,
    step: stepShowdownWorld,
    serialize: serializeShowdownSnapshot
  }
};

export class ArcadeSession {
  constructor(gameKey, activeSlots, mods = {}) {
    this.gameKey = gameKey;
    if (typeof gameKey !== 'string' || !Object.hasOwn(GAME_DRIVERS, gameKey)) {
      throw new Error(`Unsupported game key: ${String(gameKey)}`);
    }
    this.driver = GAME_DRIVERS[gameKey];

    this.activeSlots = [...activeSlots];
    this.mods = { ...mods };
    this.state = this.driver.create(this.activeSlots, this.mods);

    this.inputQueues = {};
    this.lastQueuedSeq = {};
    this.ackSeq = {};
    this.heldInput = {};

    // Initialize per-slot input queues and latest held input state
    for (const slot of this.state.slots) {
      this.inputQueues[slot] = [];
      this.lastQueuedSeq[slot] = 0;
      this.ackSeq[slot] = 0;
      this.heldInput[slot] = { mask: 0, aim: 0 };
    }
  }

  // Validate and queue ordered inputs from redundant CLIENT_INPUT payload
  enqueueClientInput(slot, packet) {
    if (!packet || !this.inputQueues[slot] || !Array.isArray(packet.inputs)) return;

    const validInputs = packet.inputs
      .slice(0, 16)
      .filter((item) => item && typeof item === 'object' && Number.isFinite(item.seq));

    // Sort oldest -> newest so dropped UDP ticks are recovered in order
    validInputs.sort((a, b) => a.seq - b.seq);
    for (const item of validInputs) {
      if (item.seq > this.lastQueuedSeq[slot]) {
        this.inputQueues[slot].push({
          seq: item.seq,
          tick: Number.isFinite(item.tick) ? item.tick : 0,
          mask: (Number(item.mask) || 0) & 31,
          aim: Number.isFinite(item.aim) ? item.aim : 0
        });
        this.lastQueuedSeq[slot] = item.seq;
      }
    }

    // Cap queue depth against bursty delivery while preserving ACTION bits
    while (this.inputQueues[slot].length > 5) {
      const dropped = this.inputQueues[slot].shift();
      if (this.inputQueues[slot].length > 0) {
        this.inputQueues[slot][0].mask |= dropped.mask & 16;
      }
      this.ackSeq[slot] = dropped.seq;
    }
  }

  // Ignore action events (Showdown triggers Power Strike from ACTION input bit)
  handleActionEvent() {}

  // Recreate Showdown state while preserving cumulative tick count
  restartMatch() {
    const prevTick = this.state.tick;
    for (const slot of this.state.slots) {
      this.inputQueues[slot] = [];
      this.heldInput[slot] = { mask: 0, aim: 0 };
    }
    this.state = this.driver.create(this.activeSlots, this.mods);
    this.state.tick = prevTick;
  }

  // Consume one input per slot, advance physics, and serialize snapshot
  step(serverTime) {
    const tickInputs = {};
    // Pop next queued input per slot or repeat last held input
    for (const slot of this.state.slots) {
      const q = this.inputQueues[slot];
      if (q && q.length > 0) {
        let next = q.shift();
        if (q.length >= 3) {
          const mergedMask = next.mask & 16;
          next = q.shift();
          next.mask |= mergedMask;
        }
        this.heldInput[slot] = { mask: next.mask, aim: next.aim };
        this.ackSeq[slot] = next.seq;
      }
      tickInputs[slot] = this.heldInput[slot];
    }

    const simEvents = this.driver.step(this.state, tickInputs);
    const { entities, arena } = this.driver.serialize(this.state);

    return buildServerSnapshotPacket(
      this.state.tick,
      serverTime,
      { ...this.ackSeq },
      entities,
      arena,
      simEvents
    );
  }
}
