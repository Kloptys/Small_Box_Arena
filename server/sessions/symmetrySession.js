/**
 * Small-Box Arena // Authoritative Server Session for Symmetry Clash
 * Projectiles travel physically and eliminate opponents strictly on live hitbox contact
 * after a fast (~100 ms) outward knockback animation.
 */

import { buildServerSnapshotPacket } from '../../shared/protocol.js';
import {
  createSymmetryState,
  serializeSymmetrySnapshot,
  stepSymmetryWorld
} from '../../shared/physics/symmetryPhysics.js';

export class SymmetrySession {
  constructor(activeSlots, mods = {}) {
    this.gameKey = 'symmetryclash';
    this.state = createSymmetryState(activeSlots, mods);

    this.inputQueues = {};
    this.lastQueuedSeq = {};
    this.ackSeq = {};
    this.heldInput = {};

    for (const slot of activeSlots) {
      this.inputQueues[slot] = [];
      this.lastQueuedSeq[slot] = 0;
      this.ackSeq[slot] = 0;
      this.heldInput[slot] = { mask: 0, aim: 0 };
    }
  }

  enqueueClientInput(slot, packet) {
    if (!packet || !this.inputQueues[slot] || !Array.isArray(packet.inputs)) return;

    const validInputs = packet.inputs
      .slice(0, 16)
      .filter((item) => item && typeof item === 'object' && Number.isFinite(item.seq));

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

    while (this.inputQueues[slot].length > 5) {
      const dropped = this.inputQueues[slot].shift();
      if (this.inputQueues[slot].length > 0) {
        this.inputQueues[slot][0].mask |= dropped.mask & 16;
      }
      this.ackSeq[slot] = dropped.seq;
    }
  }

  handleActionEvent() {
    // Hits are resolved strictly on live projectile-hitbox contact inside stepSymmetryWorld
  }

  restartMatch() {
    const prevTick = this.state.tick;
    for (const slot of this.state.slots) {
      this.inputQueues[slot] = [];
      this.heldInput[slot] = { mask: 0, aim: 0 };
    }
    this.state = createSymmetryState(this.state.slots, this.state.mods);
    this.state.tick = prevTick;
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

    const simEvents = stepSymmetryWorld(this.state, tickInputs);

    const { entities, arena } = serializeSymmetrySnapshot(this.state);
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
