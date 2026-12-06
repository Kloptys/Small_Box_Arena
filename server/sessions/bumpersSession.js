// Authors: Emre Eken (Owner), Çağan Kırmızı (Contributor - Dash Lag Compensation Queue)
// Server session for Sumo Bumpers: queues dash events until their matching input sequence runs.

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
    this.pendingDashEvents = {};

    // Initialize per-slot input and pending dash buffers
    for (const slot of activeSlots) {
      this.inputQueues[slot] = [];
      this.lastQueuedSeq[slot] = 0;
      this.ackSeq[slot] = 0;
      this.heldInput[slot] = { mask: 0, aim: 0 };
      this.pendingDashEvents[slot] = [];
    }
  }

  // Buffer new inputs from redundant CLIENT_INPUT window in strict seq order
  enqueueClientInput(slot, packet) {
    if (!packet || !this.inputQueues[slot] || !Array.isArray(packet.inputs)) return;

    const validInputs = packet.inputs
      .slice(0, 16)
      .filter((item) => item && typeof item === 'object' && Number.isFinite(item.seq));

    // Sort redundant inputs oldest -> newest so any previously dropped UDP packet is recovered in sequence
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

    // Prevent buffer bloat if client temporarily bursts packets; preserve any ACTION bitmask edges
    while (this.inputQueues[slot].length > 5) {
      const dropped = this.inputQueues[slot].shift();
      if (this.inputQueues[slot].length > 0) {
        this.inputQueues[slot][0].mask |= dropped.mask & 16;
      }
      this.ackSeq[slot] = dropped.seq;
    }
  }

  // [Contributor: Çağan Kırmızı] Buffer incoming dash event until its paired seq runs
  handleActionEvent(slot, packet, _serverTime) {
    if (!packet || packet.action !== 'dash' || !this.pendingDashEvents[slot]) return;

    const queue = this.pendingDashEvents[slot];
    if (queue.length >= 4) {
      queue.shift();
    }

    queue.push({
      seq: Number.isFinite(packet.seq) ? packet.seq : null,
      viewTime: Number.isFinite(packet.viewTime) ? packet.viewTime : null,
      targetId: typeof packet.targetId === 'string' ? packet.targetId : null,
      dirX: Number.isFinite(packet.dirX) ? packet.dirX : 0,
      dirY: Number.isFinite(packet.dirY) ? packet.dirY : 0,
      waitTicks: 0
    });
  }

  // Reset scores, queues, and lag-compensation buffer while keeping monotonic seqs
  restartMatch() {
    for (const slot of this.state.slots) {
      this.state.scores[slot] = 0;
      this.inputQueues[slot] = [];
      this.heldInput[slot] = { mask: 0, aim: 0 };
      this.pendingDashEvents[slot] = [];
    }
    this.state.winner = null;
    resetBumpersRound(this.state);
    this.lagCompensator.clear();
  }

  // Advance one 60 Hz server tick: inputs -> physics -> lag-comp dash -> history -> snapshot
  step(serverTime) {
    const tickInputs = {};
    // Pop one input per player (skipping minor burst buildup while keeping ACTION bit)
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

    // 1. Run authoritative 60 Hz physics first (consumes boost energy and applies forward dash velocity)
    const simEvents = stepBumpersWorld(this.state, tickInputs);

    // Clear stale pre-reset dash events if a new round just started
    if (simEvents.some((ev) => ev.kind === 'roundReset')) {
      for (const slot of this.state.slots) {
        this.pendingDashEvents[slot] = [];
      }
    }

    // 2. Evaluate queued ACTION_EVENT dash validations AFTER their matching seq CLIENT_INPUT executed
    for (const slot of this.state.slots) {
      const queue = this.pendingDashEvents[slot];
      if (!queue || queue.length === 0) continue;

      const remaining = [];
      for (const ev of queue) {
        ev.waitTicks++;
        const seqReached = ev.seq === null || this.ackSeq[slot] >= ev.seq;
        const timedOut = ev.waitTicks >= 6;

        if (!seqReached && !timedOut) {
          remaining.push(ev);
          continue;
        }

        this.lagCompensator.stats.totalChecks++;
        const rewoundEntities = this.lagCompensator.getRewoundEntities(
          ev.viewTime !== null ? ev.viewTime : serverTime,
          serverTime
        );
        if (!rewoundEntities) {
          this.lagCompensator.stats.rejectedHits++;
          continue;
        }

        const result = validateAndApplyBumpersDash({
          currentState: this.state,
          rewoundEntities,
          attackerSlot: slot,
          targetId: ev.targetId,
          dirX: ev.dirX,
          dirY: ev.dirY
        });

        if (result.accepted) {
          this.lagCompensator.stats.acceptedHits++;
          if (result.event) {
            simEvents.push(result.event);
          }
        } else {
          this.lagCompensator.stats.rejectedHits++;
        }
      }
      this.pendingDashEvents[slot] = remaining;
    }

    // 3. Record authoritative world state into 250 ms history buffer for Lag Compensation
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
