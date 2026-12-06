// Author / Owner: Çağan Kırmızı
// Stores recent world states (up to 250 ms) and rewinds players to a shooter's `viewTime` to validate late hits.

import { LAG_COMP_HISTORY_TICKS, LAG_COMP_MAX_REWIND_MS } from '../shared/constants.js';
import { lerp } from '../shared/math2d.js';

export class LagCompensator {
  constructor(maxHistoryTicks = LAG_COMP_HISTORY_TICKS, maxRewindMs = LAG_COMP_MAX_REWIND_MS) {
    this.maxHistoryTicks = maxHistoryTicks;
    this.maxRewindMs = maxRewindMs;
    this.history = []; // Ordered oldest -> newest: { tick, serverTime, entities }
    this.stats = {
      totalChecks: 0,
      acceptedHits: 0,
      rejectedHits: 0
    };
  }

  /**
   * Records a deep snapshot of current authoritative entity positions at the end of a server tick.
   */
  // Deep-clone entity coordinates, velocities, and status bits into ring buffer
  record(tick, serverTime, entitiesMap) {
    const cloned = {};
    // Copy each entity field to isolate historical frame from future mutations
    for (const slot of Object.keys(entitiesMap)) {
      const e = entitiesMap[slot];
      cloned[slot] = {
        id: e.id,
        x: e.x,
        y: e.y,
        vx: e.vx || 0,
        vy: e.vy || 0,
        radius: e.radius || 20,
        eliminated: Boolean(e.eliminated),
        dead: Boolean(e.dead),
        invulnTimer: e.invulnTimer || 0
      };
    }

    this.history.push({
      tick,
      serverTime,
      entities: cloned
    });

    // Trim oldest frame when ring buffer exceeds capacity
    if (this.history.length > this.maxHistoryTicks) {
      this.history.shift();
    }
  }

  /**
   * Rewinds all entities to `viewTime` (clamped within [now - maxRewindMs, now])
   * using sub-tick linear interpolation between historical server frames.
   */
  getRewoundEntities(viewTime, currentServerTime) {
    if (this.history.length === 0) return null;

    const minAllowedTime = currentServerTime - this.maxRewindMs;
    const clampedTime = Math.max(
      minAllowedTime,
      Math.min(currentServerTime, Number.isFinite(viewTime) ? viewTime : currentServerTime)
    );

    const oldest = this.history[0];
    const newest = this.history[this.history.length - 1];

    if (clampedTime <= oldest.serverTime) {
      return oldest.entities;
    }
    if (clampedTime >= newest.serverTime) {
      return newest.entities;
    }

    // Locate bracketing snapshots f0 <= clampedTime <= f1
    for (let i = this.history.length - 2; i >= 0; i--) {
      const f0 = this.history[i];
      const f1 = this.history[i + 1];
      if (clampedTime >= f0.serverTime && clampedTime <= f1.serverTime) {
        const span = f1.serverTime - f0.serverTime;
        const alpha = span > 0.0001 ? (clampedTime - f0.serverTime) / span : 1;
        const rewound = {};

        // Interpolate every entity between enclosing server snapshots f0 and f1
        for (const slot of Object.keys(f1.entities)) {
          const e0 = f0.entities[slot] || f1.entities[slot];
          const e1 = f1.entities[slot];
          rewound[slot] = {
            id: slot,
            x: lerp(e0.x, e1.x, alpha),
            y: lerp(e0.y, e1.y, alpha),
            vx: lerp(e0.vx, e1.vx, alpha),
            vy: lerp(e0.vy, e1.vy, alpha),
            radius: e1.radius,
            eliminated: e1.eliminated,
            dead: e1.dead,
            invulnTimer: e1.invulnTimer
          };
        }
        return rewound;
      }
    }

    return newest.entities;
  }

  // Clear stored state history on round or match reset
  clear() {
    this.history = [];
  }
}
