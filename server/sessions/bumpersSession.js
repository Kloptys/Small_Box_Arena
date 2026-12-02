/**
 * Small-Box Arena // Authoritative Server Session for Tier 1: Sumo Bumpers
 */

import { buildServerSnapshotPacket } from '../../shared/protocol.js';
import {
  createBumpersState,
  resetBumpersRound,
  serializeBumpersSnapshot,
  stepBumpersWorld,
  validateAndApplyBumpersDash
} from '../../shared/physics/bumpersPhysics.js';
import { LagCompensator } from '../lagCompensator.js';

export class BumpersSession {
  constructor(activeSlots, mods = {}) {
    this.gameKey = 'bumpers';
    this.state = createBumpersState(activeSlots, mods);
    this.lagCompensator = new LagCompensator();

    // Per-slot input queue & last acknowledged sequence tracking
    this.inputQueues = {};
    this.lastQueuedSeq = {};
    this.ackSeq = {};
    this.heldInput = {};
    this.pendingEvents = [];

    for (const slot of activeSlots) {
      this.inputQueues[slot] = [];
      this.lastQueuedSeq[slot] = 0;
      this.ackSeq[slot] = 0;
      this.heldInput[slot] = { mask: 0, aim: 0 };
    }
  }

  enqueueClientInput(slot, packet) {
    if (!this.inputQueues[slot] || !Array.isArray(packet.inputs)) return;

    // Sort redundant inputs oldest -> newest so any previously dropped UDP packet is recovered in sequence!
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

    // Prevent buffer bloat if client temporarily bursts packets; preserve any ACTION bitmask edges!
    while (this.inputQueues[slot].length > 5) {
      const dropped = this.inputQueues[slot].shift();
      if (this.inputQueues[slot].length > 0) {
        this.inputQueues[slot][0].mask |= dropped.mask & 16; // Preserve boost trigger edge
      }
      this.ackSeq[slot] = dropped.seq;
    }
  }

  handleActionEvent(slot, packet, serverTime) {
    if (packet.action !== 'dash') return;

    this.lagCompensator.stats.totalChecks++;
    const rewoundEntities = this.lagCompensator.getRewoundEntities(packet.viewTime, serverTime);
    if (!rewoundEntities) return;

    const result = validateAndApplyBumpersDash({
      currentState: this.state,
      rewoundEntities,
      attackerSlot: slot,
      targetId: packet.targetId || null,
      dirX: packet.dirX || 0,
      dirY: packet.dirY || 0
    });

    if (result.accepted) {
      this.lagCompensator.stats.acceptedHits++;
      if (result.event) {
        this.pendingEvents.push(result.event);
      }
    } else {
      this.lagCompensator.stats.rejectedHits++;
    }
  }

  restartMatch() {
    for (const slot of this.state.slots) {
      this.state.scores[slot] = 0;
    }
    this.state.winner = null;
    resetBumpersRound(this.state);
    this.lagCompensator.clear();
  }

  step(serverTime) {
    const tickInputs = {};
    for (const slot of this.state.slots) {
      const q = this.inputQueues[slot];
      if (q && q.length > 0) {
        // Drain extra queued item if jitter bunched >3 packets, keeping latency minimal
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

    const simEvents = stepBumpersWorld(this.state, tickInputs);
    if (this.pendingEvents.length > 0) {
      simEvents.push(...this.pendingEvents);
      this.pendingEvents = [];
    }

    // Record authoritative world state into 250 ms history buffer for Lag Compensation
    this.lagCompensator.record(this.state.tick, serverTime, this.state.entities);

    const { entities, arena } = serializeBumpersSnapshot(this.state);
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
