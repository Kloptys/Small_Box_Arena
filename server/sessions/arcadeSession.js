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
    this.driver = GAME_DRIVERS[gameKey];
    if (!this.driver) {
      throw new Error(`Unsupported game key: ${gameKey}`);
    }

    this.activeSlots = [...activeSlots];
    this.mods = { ...mods };
    this.state = this.driver.create(this.activeSlots, this.mods);

    this.inputQueues = {};
    this.lastQueuedSeq = {};
    this.ackSeq = {};
    this.heldInput = {};

    for (const slot of this.state.slots) {
      this.inputQueues[slot] = [];
      this.lastQueuedSeq[slot] = 0;
      this.ackSeq[slot] = 0;
      this.heldInput[slot] = { mask: 0, aim: 0 };
    }
  }

  enqueueClientInput(slot, packet) {
    if (!this.inputQueues[slot] || !Array.isArray(packet.inputs)) return;

    const sorted = [...packet.inputs].sort((a, b) => a.seq - b.seq);
    for (const item of sorted) {
      if (typeof item.seq === 'number' && item.seq > this.lastQueuedSeq[slot]) {
        this.inputQueues[slot].push({
          seq: item.seq,
          tick: item.tick || 0,
          mask: item.mask | 0,
          aim: item.aim || 0
        });
        this.lastQueuedSeq[slot] = item.seq;
      }
    }

    while (this.inputQueues[slot].length > 5) {
      const dropped = this.inputQueues[slot].shift();
      if (this.inputQueues[slot].length > 0) {
        this.inputQueues[slot][0].mask |= dropped.mask & 16;
      }
      this.ackSeq[slot] = dropped.seq;
    }
  }

  handleActionEvent() {}

  restartMatch() {
    this.state = this.driver.create(this.activeSlots, this.mods);
  }

  step(serverTime) {
    const tickInputs = {};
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
