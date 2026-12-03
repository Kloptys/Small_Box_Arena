/**
 * Small-Box Arena // Drift-Compensated 60 Hz Fixed Tick Scheduler (PDF Section 3.1)
 * Emits tick timestamps aligned to real monotonic server time (`nowMs()`) so PONG,
 * SERVER_SNAPSHOT, EntityInterpolator, and LagCompensator always share one clock.
 */

import { TICK_DT_MS } from '../shared/constants.js';

export class AuthoritativeGameLoop {
  constructor(onTick) {
    this.onTick = onTick;
    this.running = false;
    this.timer = null;
    this.startOrigin = performance.now();
    this.lastTickTime = 0;
    this.lastEmittedTime = 0;
    this.accumulator = 0;
    this.tickCount = 0;
  }

  nowMs() {
    return performance.now() - this.startOrigin;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.startOrigin = performance.now();
    this.lastTickTime = this.nowMs();
    this.lastEmittedTime = 0;
    this.accumulator = 0;

    const loop = () => {
      if (!this.running) return;
      const current = this.nowMs();
      let elapsed = current - this.lastTickTime;
      this.lastTickTime = current;

      // Clamp extreme stalls (>250 ms) to avoid spiral of death while keeping real wall-clock alignment
      if (elapsed > 250) elapsed = 250;
      this.accumulator += elapsed;

      while (this.accumulator >= TICK_DT_MS) {
        this.tickCount++;
        const remainingAfterTick = this.accumulator - TICK_DT_MS;
        const rawTickTime = Math.max(0, current - remainingAfterTick);
        const tickServerTime = Math.max(this.lastEmittedTime + 0.01, rawTickTime);
        this.lastEmittedTime = tickServerTime;

        this.onTick(tickServerTime, this.tickCount);
        this.accumulator = remainingAfterTick;
      }

      const nextDelay = Math.max(1, Math.floor(TICK_DT_MS - this.accumulator));
      this.timer = setTimeout(loop, nextDelay);
    };

    this.timer = setTimeout(loop, Math.floor(TICK_DT_MS));
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
