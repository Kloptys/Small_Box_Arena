// Authors: Selin Koç (Owner), Çağan Kırmızı (Contributor - Shot Lag Compensation Queue)
/**
 * Small-Box Arena // Authoritative Server Session for Symmetry Clash
 * Projectiles travel physically and eliminate opponents on hitbox contact after a fast (~100 ms)
 * outward knockback animation. New bolts are lag-compensated to the shooter's `viewTime`.
 */

import { buildServerSnapshotPacket } from '../../shared/protocol.js';
import {
  compensateSymmetryShot,
  createSymmetryState,
  serializeSymmetrySnapshot,
  stepSymmetryWorld
} from '../../shared/physics/symmetryPhysics.js';
import { LagCompensator } from '../lagCompensator.js';

export class SymmetrySession {
  constructor(activeSlots, mods = {}) {
    this.gameKey = 'symmetryclash';
    this.state = createSymmetryState(activeSlots, mods);
    this.lagCompensator = new LagCompensator();
    this.pendingShots = {}; // Latest unprocessed shot intent per slot

    this.inputQueues = {};
    this.lastQueuedSeq = {};
    this.ackSeq = {};
    this.heldInput = {};

    // Initialize per-slot input tracking buffers
    for (const slot of activeSlots) {
      this.inputQueues[slot] = [];
      this.lastQueuedSeq[slot] = 0;
      this.ackSeq[slot] = 0;
      this.heldInput[slot] = { mask: 0, aim: 0 };
    }
  }

  // Buffer ordered non-duplicate inputs from redundant CLIENT_INPUT window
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

    // Trim excessive bursts while keeping any fire ACTION edge
    while (this.inputQueues[slot].length > 5) {
      const dropped = this.inputQueues[slot].shift();
      if (this.inputQueues[slot].length > 0) {
        this.inputQueues[slot][0].mask |= dropped.mask & 16;
      }
      this.ackSeq[slot] = dropped.seq;
    }
  }

  // [Contributor: Çağan Kırmızı] Record shooter's viewTime intent until matching seq fires bolt
  handleActionEvent(slot, packet) {
    if (!packet || packet.action !== 'shoot' || !this.inputQueues[slot]) return;
    if (!Number.isFinite(packet.seq) || !Number.isFinite(packet.viewTime)) return;
    this.pendingShots[slot] = { seq: packet.seq, viewTime: packet.viewTime };
  }

  // Reset Symmetry Clash arena size and state while keeping cumulative tick counter
  restartMatch() {
    const prevTick = this.state.tick;
    for (const slot of this.state.slots) {
      this.inputQueues[slot] = [];
      this.heldInput[slot] = { mask: 0, aim: 0 };
    }
    this.state = createSymmetryState(this.state.slots, this.state.mods);
    this.state.tick = prevTick;
    this.state.matchStartTick = prevTick;
    this.pendingShots = {};
    this.lagCompensator.clear();
  }

  // Advance 60 Hz step: inputs -> world simulation -> history -> shot lag compensation -> snapshot
  step(serverTime) {
    const tickInputs = {};
    // Pop one queued input per slot or repeat latest held input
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
    this.lagCompensator.record(this.state.tick, serverTime, this.state.entities);

    // [Contributor: Çağan Kırmızı] Run lag-compensated advance once matching shot input executes
    for (const slot of Object.keys(this.pendingShots)) {
      const shot = this.pendingShots[slot];
      if (this.ackSeq[slot] < shot.seq) continue; // Wait until the matching input has fired the bolt
      delete this.pendingShots[slot];
      compensateSymmetryShot({
        state: this.state,
        shooterSlot: slot,
        viewTime: shot.viewTime,
        serverTime,
        getEntitiesAt: (time) => this.lagCompensator.getRewoundEntities(time, serverTime),
        events: simEvents
      });
    }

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
