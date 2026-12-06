// Author / Owner: Mert Cimbar
/**
 * Small-Box Arena // Client Input, Particle VFX & Screen Shake Utilities
 */

import { INPUT_BITS } from '../../shared/constants.js';
import { Vector2D } from '../../shared/math2d.js';

export { Vector2D };

// Tracks keyboard & gamepad inputs into bitmasks while stamping I2R timing
export class InputController {
  constructor() {
    this.keys = {};
    this.gameActive = false;
    this.lastInputEventPerfMs = 0;

    // Track key presses, stamp first press time, and block page scrolling during play
    window.addEventListener('keydown', (e) => {
      if (!this.keys[e.code]) {
        this.lastInputEventPerfMs = performance.now();
      }
      this.keys[e.key] = true;
      this.keys[e.code] = true;

      if (
        this.gameActive &&
        ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)
      ) {
        e.preventDefault();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys[e.key] = false;
      this.keys[e.code] = false;
    });

    window.addEventListener('blur', () => {
      this.keys = {};
    });
  }

  isPressed(keyOrCode) {
    return Boolean(this.keys[keyOrCode]);
  }

  setGameActive(active) {
    this.gameActive = active;
    if (!active) {
      this.keys = {};
    }
  }

  /**
   * Samples online player controls (WASD or Arrow Keys + Space/Enter) into a compact bitmask.
   */
  sampleOnlineMask() {
    let mask = 0;
    if (this.isPressed('KeyW') || this.isPressed('ArrowUp') || this.isPressed('w')) {
      mask |= INPUT_BITS.UP;
    }
    if (this.isPressed('KeyS') || this.isPressed('ArrowDown') || this.isPressed('s')) {
      mask |= INPUT_BITS.DOWN;
    }
    if (this.isPressed('KeyA') || this.isPressed('ArrowLeft') || this.isPressed('a')) {
      mask |= INPUT_BITS.LEFT;
    }
    if (this.isPressed('KeyD') || this.isPressed('ArrowRight') || this.isPressed('d')) {
      mask |= INPUT_BITS.RIGHT;
    }
    if (this.isPressed('Space') || this.isPressed('Enter')) {
      mask |= INPUT_BITS.ACTION;
    }
    return mask;
  }

  // Map first connected gamepad axes and face buttons into WASD/Space keys
  pollGamepads() {
    const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = gamepads[0];
    if (!gp) return;
    const threshold = 0.25;
    this.keys.KeyW = gp.axes[1] < -threshold;
    this.keys.KeyS = gp.axes[1] > threshold;
    this.keys.KeyA = gp.axes[0] < -threshold;
    this.keys.KeyD = gp.axes[0] > threshold;
    this.keys.Space = Boolean(gp.buttons[0]?.pressed || gp.buttons[7]?.pressed);
  }
}

export class Particle {
  constructor(x, y, color, speedScale = 1, gravity = 0) {
    this.pos = new Vector2D(x, y);
    const angle = Math.random() * Math.PI * 2;
    const speed = (0.5 + Math.random() * 4.0) * speedScale;
    this.vel = new Vector2D(Math.cos(angle) * speed, Math.sin(angle) * speed);
    this.color = color;
    this.gravity = gravity;
    this.alpha = 0.9;
    this.decay = 0.022 + Math.random() * 0.025;
    this.size = 2 + Math.random() * 3.5;
  }

  update() {
    this.vel.y += this.gravity;
    this.pos.add(this.vel);
    this.alpha -= this.decay;
    return this.alpha > 0;
  }

  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, this.alpha);
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.arc(this.pos.x, this.pos.y, this.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// Manages pooled explosion and exhaust trail particles
export class ParticleSystem {
  constructor() {
    this.particles = [];
  }

  // Emit radial burst of particles at impact coordinates
  spawnExplosion(x, y, color, count = 20, speedScale = 1, gravity = 0) {
    for (let i = 0; i < count; i++) {
      this.particles.push(new Particle(x, y, color, speedScale, gravity));
    }
  }

  // Emit subtle movement trail behind dashing entities or projectiles
  spawnTrail(x, y, color, count = 1) {
    for (let i = 0; i < count; i++) {
      const p = new Particle(x, y, color, 0.18, 0);
      p.decay = 0.05;
      p.size = 1.5 + Math.random() * 1.8;
      this.particles.push(p);
    }
  }

  update() {
    this.particles = this.particles.filter((p) => p.update());
  }

  draw(ctx) {
    for (const p of this.particles) {
      p.draw(ctx);
    }
  }

  clear() {
    this.particles = [];
  }
}

// Trigger brief CSS shake animation on impact or elimination
export function triggerScreenShake() {
  const container = document.getElementById('app-container');
  if (!container) return;
  container.classList.remove('shake-active');
  void container.offsetWidth;
  container.classList.add('shake-active');
  setTimeout(() => {
    container.classList.remove('shake-active');
  }, 320);
}
