/**
 * Small-Box Arena // Client-Side Prediction & Server Reconciliation Engine (PDF Section 3.2)
 * Stores local input history, immediately predicts local avatar kinematics at 60 Hz,
 * compares against authoritative `SERVER_SNAPSHOT` acks, and performs rollback + re-simulation
 * whenever positional discrepancy exceeds `RECONCILE_SNAP_THRESHOLD`.
 */

import {
  PREDICTION_BUFFER_SIZE,
  RECONCILE_SMOOTH_FACTOR,
  RECONCILE_SNAP_THRESHOLD,
  REDUNDANT_INPUT_COUNT
} from '../../../shared/constants.js';
import { diagnostics } from './diagnostics.js';

export class ClientPredictor {
  constructor() {
    this.seq = 0;
    this.localTick = 0;
    this.history = []; // [{ seq, tick, mask, aim, x, y }]
  }

  reset() {
    this.seq = 0;
    this.localTick = 0;
    this.history = [];
  }

  /**
   * Immediately advances the local entity using the shared deterministic physics step
   * and returns the redundant input window for transmission in `CLIENT_INPUT`.
   */
  recordAndPredict(localEntity, mask, aim, stepEntityFn) {
    this.seq++;
    this.localTick++;

    const stepResult = stepEntityFn(localEntity, mask, aim, this.localTick);

    this.history.push({
      seq: this.seq,
      tick: this.localTick,
      mask,
      aim,
      x: localEntity.x,
      y: localEntity.y
    });

    if (this.history.length > PREDICTION_BUFFER_SIZE) {
      this.history.shift();
    }

    const recentInputs = this.history.slice(-REDUNDANT_INPUT_COUNT).map((h) => ({
      seq: h.seq,
      tick: h.tick,
      mask: h.mask,
      aim: h.aim
    }));

    return {
      seq: this.seq,
      tick: this.localTick,
      recentInputs,
      stepResult
    };
  }

  /**
   * Reconciles local predicted entity against the server's authoritative state at `ackSeq`.
   * @param {object} localEntity - Mutable local player state
   * @param {object} authEntity - Deserialized entity from SERVER_SNAPSHOT
   * @param {number} ackSeq - Last input sequence number acknowledged by the server for our slot
   * @param {function} applyAuthStateFn - Copies authoritative state into localEntity
   * @param {function} replayStepFn - Deterministic 1-tick step `(entity, mask, aim, tick) => void`
   */
  reconcile(localEntity, authEntity, ackSeq, applyAuthStateFn, replayStepFn) {
    if (!localEntity || !authEntity) return;

    // If no unacknowledged inputs or ackSeq === 0, adopt authoritative state directly
    if (!ackSeq || this.history.length === 0) {
      applyAuthStateFn(localEntity, authEntity);
      return;
    }

    // Find historical prediction corresponding to ackSeq
    const ackIndex = this.history.findIndex((h) => h.seq === ackSeq);

    // Discard all inputs strictly older than ackSeq
    this.history = this.history.filter((h) => h.seq > ackSeq);

    // Reconstruct what our state SHOULD be right now by starting from authEntity and replaying unacked inputs
    const prevRenderX = localEntity.x;
    const prevRenderY = localEntity.y;

    applyAuthStateFn(localEntity, authEntity);
    for (const unacked of this.history) {
      replayStepFn(localEntity, unacked.mask, unacked.aim, unacked.tick);
      unacked.x = localEntity.x;
      unacked.y = localEntity.y;
    }

    const discrepancyPx = Math.hypot(localEntity.x - prevRenderX, localEntity.y - prevRenderY);

    // If eliminated/dead state changed, snap immediately without counting as physics drift
    if (Boolean(authEntity.el || authEntity.dd)) {
      return;
    }

    if (discrepancyPx > RECONCILE_SNAP_THRESHOLD) {
      // Authoritative snap occurred (e.g. remote collision impulse or packet-loss divergence)
      if (ackIndex !== -1 || discrepancyPx > RECONCILE_SNAP_THRESHOLD * 1.5) {
        diagnostics.recordReconciliationSnap(discrepancyPx);
      }
    } else if (discrepancyPx > 0.05) {
      // Sub-threshold floating-point micro-drift: blend smoothly to prevent 1px shimmer
      localEntity.x = prevRenderX + (localEntity.x - prevRenderX) * RECONCILE_SMOOTH_FACTOR;
      localEntity.y = prevRenderY + (localEntity.y - prevRenderY) * RECONCILE_SMOOTH_FACTOR;
    }
  }
}
