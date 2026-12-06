// Author / Owner: Çağan Kırmızı
// Predicts local player movement at 60 Hz, reconciles against server acks, and replays unacked inputs.
// Keeps `seq` strictly increasing across round resets so new inputs are never dropped as stale.

import {
  PREDICTION_BUFFER_SIZE,
  RECONCILE_SMOOTH_FACTOR,
  RECONCILE_SNAP_THRESHOLD,
  REDUNDANT_INPUT_COUNT
} from '../../../shared/constants.js';
import { diagnostics } from './diagnostics.js';

export class ClientPredictor {
  constructor(seqCounter = null) {
    this._seqCounter = seqCounter;
    this.seq = seqCounter ? seqCounter.value : 0;
    this.localTick = 0;
    this.history = []; // [{ seq, tick, mask, aim, x, y }]
  }

  /**
   * Clears pending unacknowledged prediction history (e.g. on round reset)
   * WITHOUT ever resetting the monotonic `seq` counter.
   */
  reset() {
    this.history = [];
  }

  /**
   * Immediately advances the local entity using the shared deterministic physics step
   * and returns the redundant input window for transmission in `CLIENT_INPUT`.
   */
  recordAndPredict(localEntity, mask, aim, stepEntityFn) {
    this.seq = this._seqCounter ? this._seqCounter.next() : this.seq + 1;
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

    // Evict oldest prediction entry once ring buffer exceeds capacity
    if (this.history.length > PREDICTION_BUFFER_SIZE) {
      this.history.shift();
    }

    // Slice latest redundant unacknowledged inputs to survive UDP packet drops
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
   * Pass `countSnap = false` for expected jumps (round end, respawn) that are not network errors.
   */
  reconcile(localEntity, authEntity, ackSeq, applyAuthStateFn, replayStepFn, countSnap = true) {
    if (!localEntity || !authEntity) return;

    if (!ackSeq || this.history.length === 0) {
      applyAuthStateFn(localEntity, authEntity);
      return;
    }

    const ackIndex = this.history.findIndex((h) => h.seq === ackSeq);

    // Discard all inputs strictly older than ackSeq
    this.history = this.history.filter((h) => h.seq > ackSeq);

    const prevRenderX = localEntity.x;
    const prevRenderY = localEntity.y;

    // Reset to authoritative state and replay every unacknowledged input deterministically
    applyAuthStateFn(localEntity, authEntity);
    for (const unacked of this.history) {
      replayStepFn(localEntity, unacked.mask, unacked.aim, unacked.tick);
      unacked.x = localEntity.x;
      unacked.y = localEntity.y;
    }

    const discrepancyPx = Math.hypot(localEntity.x - prevRenderX, localEntity.y - prevRenderY);

    if (Boolean(authEntity.el || authEntity.dd)) {
      return;
    }

    // Record major drift snaps (>threshold) or smoothly blend minor prediction error
    if (discrepancyPx > RECONCILE_SNAP_THRESHOLD) {
      if (countSnap && (ackIndex !== -1 || discrepancyPx > RECONCILE_SNAP_THRESHOLD * 1.5)) {
        diagnostics.recordReconciliationSnap(discrepancyPx);
      }
    } else if (discrepancyPx > 0.05) {
      localEntity.x = prevRenderX + (localEntity.x - prevRenderX) * RECONCILE_SMOOTH_FACTOR;
      localEntity.y = prevRenderY + (localEntity.y - prevRenderY) * RECONCILE_SMOOTH_FACTOR;
    }
  }
}
