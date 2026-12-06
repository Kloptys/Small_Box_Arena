// Author / Owner: Mert Cimbar
// Smoothly interpolates remote players 50-100 ms behind server time using cubic Hermite splines.

import {
  INTERP_DELAY_MS,
  INTERP_MAX_MS,
  INTERP_MIN_MS,
  SNAPSHOT_BUFFER_SIZE,
  TICK_DT_MS
} from '../../../shared/constants.js';
import { hermite, lerp, lerpAngle } from '../../../shared/math2d.js';

export class EntityInterpolator {
  constructor(delayMs = INTERP_DELAY_MS) {
    this.delayMs = Math.max(INTERP_MIN_MS, Math.min(INTERP_MAX_MS, delayMs));
    this.buffer = []; // Sorted by tick/serverTime ascending
  }

  // Clamp F3 interpolation delay within [50, 100] ms
  setDelayMs(ms) {
    this.delayMs = Math.max(INTERP_MIN_MS, Math.min(INTERP_MAX_MS, ms));
  }

  // Empty buffered remote snapshots on match reset
  reset() {
    this.buffer = [];
  }

  // Insert snapshot in ascending tick order and trim overflow
  pushSnapshot(snapshotPacket) {
    if (!snapshotPacket || typeof snapshotPacket.tick !== 'number') return;

    // Discard out-of-order stale datagrams older than newest buffered tick if already superseded,
    // or insert in sorted order so unordered WebRTC UDP packets still populate interpolation history cleanly!
    const existingIdx = this.buffer.findIndex((s) => s.tick === snapshotPacket.tick);
    if (existingIdx !== -1) return;

    this.buffer.push({
      tick: snapshotPacket.tick,
      serverTime: snapshotPacket.serverTime,
      entities: snapshotPacket.entities || [],
      arena: snapshotPacket.arena || {}
    });

    this.buffer.sort((a, b) => a.tick - b.tick);

    while (this.buffer.length > SNAPSHOT_BUFFER_SIZE) {
      this.buffer.shift();
    }
  }

  /**
   * Computes smoothly interpolated remote entities at `viewTime = estimatedServerNow - delayMs`.
   * Returns `{ viewTime, entitiesBySlot, latestArena }`.
   */
  sample(estimatedServerNow, localSlot = null) {
    if (this.buffer.length === 0) {
      return { viewTime: estimatedServerNow - this.delayMs, entitiesBySlot: {}, latestArena: null };
    }

    const newest = this.buffer[this.buffer.length - 1];
    const oldest = this.buffer[0];

    // Anchor render timestamp relative to server's monotonic timeline
    const referenceNow = Math.max(newest.serverTime, Math.min(newest.serverTime + 120, estimatedServerNow));
    const viewTime = referenceNow - this.delayMs;

    const entitiesBySlot = {};

    if (this.buffer.length === 1 || viewTime <= oldest.serverTime) {
      const snap = viewTime <= oldest.serverTime ? oldest : newest;
      for (const e of snap.entities) {
        if (e.id !== localSlot) {
          entitiesBySlot[e.id] = { ...e };
        }
      }
      return { viewTime: snap.serverTime, entitiesBySlot, latestArena: newest.arena };
    }

    if (viewTime >= newest.serverTime) {
      // Short dead-reckoning extrapolation capped to 2 ticks (~33ms) during severe latency spikes
      const extraTicks = Math.min(2.0, (viewTime - newest.serverTime) / TICK_DT_MS);
      for (const e of newest.entities) {
        if (e.id === localSlot) continue;
        entitiesBySlot[e.id] = {
          ...e,
          x: e.x + (e.vx || 0) * extraTicks,
          y: e.y + (e.vy || 0) * extraTicks
        };
      }
      return { viewTime: newest.serverTime, entitiesBySlot, latestArena: newest.arena };
    }

    // Find bracketing frames s0 <= viewTime <= s1
    let s0 = oldest;
    let s1 = newest;
    for (let i = this.buffer.length - 2; i >= 0; i--) {
      if (viewTime >= this.buffer[i].serverTime && viewTime <= this.buffer[i + 1].serverTime) {
        s0 = this.buffer[i];
        s1 = this.buffer[i + 1];
        break;
      }
    }

    const spanMs = s1.serverTime - s0.serverTime;
    const alpha = spanMs > 0.001 ? (viewTime - s0.serverTime) / spanMs : 1.0;
    const dtTicks = Math.max(1, (s1.tick - s0.tick));

    // Build slot lookup for source frame s0
    const map0 = {};
    for (const e of s0.entities) map0[e.id] = e;

    // Interpolate every remote entity (skipping localSlot) using cubic Hermite splines
    for (const e1 of s1.entities) {
      if (e1.id === localSlot) continue;
      const e0 = map0[e1.id];

      // Do not blend across round resets / teleports (>180 px jump)
      if (!e0 || Math.hypot(e1.x - e0.x, e1.y - e0.y) > 180) {
        entitiesBySlot[e1.id] = { ...e1 };
        continue;
      }

      // Cubic Hermite positional blending using authoritative velocities (vx, vy)
      const ix = hermite(e0.x, e0.vx || 0, e1.x, e1.vx || 0, alpha, dtTicks);
      const iy = hermite(e0.y, e0.vy || 0, e1.y, e1.vy || 0, alpha, dtTicks);

      entitiesBySlot[e1.id] = {
        ...e1,
        x: ix,
        y: iy,
        vx: lerp(e0.vx || 0, e1.vx || 0, alpha),
        vy: lerp(e0.vy || 0, e1.vy || 0, alpha),
        ang: e1.ang !== undefined ? lerpAngle(e0.ang || 0, e1.ang, alpha) : undefined,
        aim: e1.aim !== undefined ? lerpAngle(e0.aim || 0, e1.aim, alpha) : undefined,
        sh: e1.sh !== undefined ? lerp(e0.sh || 0, e1.sh, alpha) : 0
      };
    }

    return {
      viewTime,
      entitiesBySlot,
      latestArena: newest.arena
    };
  }
}
