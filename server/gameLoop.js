// Author / Owner: Emre Eken
// Runs a fixed 60 Hz server tick loop locked to real monotonic time (`nowMs()`).

import { TICK_DT_MS } from '../shared/constants.js';

// Fixed-step game loop scheduler using monotonic timestamps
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

  // Return monotonic milliseconds elapsed since loop start
  nowMs() {
    return performance.now() - this.startOrigin;
  }

  // Start the drift-compensated 60 Hz fixed-timestep loop
  start() {
    if (this.running) return;
    this.running = true;
    this.startOrigin = performance.now();
    this.lastTickTime = this.nowMs();
    this.lastEmittedTime = 0;
    this.accumulator = 0;

    // Schedule next tick batch and compensate elapsed drift
    const loop = () => {
      if (!this.running) return;
      const current = this.nowMs();
      let elapsed = current - this.lastTickTime;
      this.lastTickTime = current;

      // Clamp extreme stalls (>250 ms) to avoid spiral of death while keeping real wall-clock alignment
      if (elapsed > 250) elapsed = 250;
      this.accumulator += elapsed;

      // Consume accumulated 16.67 ms simulation steps in monotonic order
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

  // Halt the simulation scheduler and clear pending timeout
  stop() {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
