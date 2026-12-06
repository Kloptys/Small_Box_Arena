// Authors: Selin Koç (Owner), Çağan Kırmızı (Contributor - Prediction, Reconciliation, Stale UDP Guard & Shoot LagComp)
/**
 * Small-Box Arena // Online Game Client: Symmetry Clash (Supports Active Play & Spectator Mode)
 */

import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  ARENA_HEIGHT,
  ARENA_WIDTH,
  INPUT_BITS,
  PLAYER_COLORS,
  PLAYER_COLORS_LIGHT,
  PLAYER_NAMES
} from '../../../shared/constants.js';
import {
  buildActionEventPacket,
  buildClientInputPacket
} from '../../../shared/protocol.js';
import {
  createSymmetryPlayer,
  stepSymmetryEntity,
  SYMMETRY_CONSTANTS
} from '../../../shared/physics/symmetryPhysics.js';
import { audio } from '../audio.js';
import { ParticleSystem, triggerScreenShake } from '../particles.js';
import { diagnostics } from '../net/diagnostics.js';
import { EntityInterpolator } from '../net/interpolator.js';
import { ClientPredictor } from '../net/predictor.js';

export default class SymmetryClashClient {
  constructor(canvas, input, onGameOver, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.input = input;
    this.onGameOver = onGameOver;

    this.localSlot = options.localSlot || 'spectator';
    this.activeSlots = options.activeSlots || ['p1', 'p2'];
    this.isSpectator = !this.activeSlots.includes(this.localSlot);
    this.transport = options.transport || null;
    this.mods = options.mods || {};

    this.particles = new ParticleSystem();
    this.predictor = new ClientPredictor(options.seqCounter || null);
    this.interpolator = new EntityInterpolator();
    this.lastAuthTick = -1;

    this.paused = false;
    this.winner = null;
    this.platformR = SYMMETRY_CONSTANTS.INITIAL_PLATFORM_R;
    this.projectiles = [];
    this.scores = {};

    for (const s of this.activeSlots) {
      this.scores[s] = SYMMETRY_CONSTANTS.INITIAL_LIVES;
    }

    if (!this.isSpectator) {
      const localIdx = Math.max(0, this.activeSlots.indexOf(this.localSlot));
      this.localEntity = createSymmetryPlayer(this.localSlot, localIdx, this.activeSlots.length);
    } else {
      this.localEntity = null;
    }

    this.mouseAimAngle = null;
    this.mouseDown = false;
    this.queuedShotClick = false;

    // Convert cursor position into radial aim angle around local avatar
    this._updateAimFromEvent = (ev) => {
      if (this.isSpectator || !this.localEntity) return;
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const mx = ((ev.clientX - rect.left) / rect.width) * ARENA_WIDTH;
      const my = ((ev.clientY - rect.top) / rect.height) * ARENA_HEIGHT;
      this.mouseAimAngle = Math.atan2(my - this.localEntity.y, mx - this.localEntity.x);
    };

    this._onMouseMove = (ev) => this._updateAimFromEvent(ev);

    this._onMouseDown = (ev) => {
      if (ev.button !== 0 || this.isSpectator) return;
      ev.preventDefault();
      this._updateAimFromEvent(ev);
      this.mouseDown = true;
      this.queuedShotClick = true;
      this.input.lastInputEventPerfMs = performance.now();
    };

    this._onMouseUp = (ev) => {
      if (ev.button === 0) this.mouseDown = false;
    };

    this._onWindowBlur = () => {
      this.mouseDown = false;
    };

    if (!this.isSpectator) {
      this.canvas.style.cursor = 'crosshair';
    }
    this.canvas.addEventListener('mousemove', this._onMouseMove);
    this.canvas.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('blur', this._onWindowBlur);
  }

  // Remove mouse and focus listeners when leaving match
  cleanup() {
    this.canvas.style.cursor = '';
    this.canvas.removeEventListener('mousemove', this._onMouseMove);
    this.canvas.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('blur', this._onWindowBlur);
  }

  // [Contributor: Çağan Kırmızı] Gate stale UDP ticks, update arena state, and reconcile local predictor
  onServerSnapshot(packet) {
    if (!packet || typeof packet.tick !== 'number') return;
    // Allow mildly reordered UDP snapshots into the interpolation buffer,
    // but NEVER apply stale ticks to local prediction/reconciliation, arena state, or events.
    if (this.lastAuthTick < 0 || this.lastAuthTick - packet.tick <= 20) {
      this.interpolator.pushSnapshot(packet);
    }
    if (packet.tick <= this.lastAuthTick) return;
    this.lastAuthTick = packet.tick;

    if (packet.arena) {
      this.platformR = packet.arena.platformR ?? this.platformR;
      this.projectiles = packet.arena.projectiles || [];
      if (packet.arena.scores) {
        this.scores = { ...packet.arena.scores };
      }
      if (packet.arena.winner && !this.winner) {
        this.winner = packet.arena.winner;
        const scoreStr = this.activeSlots.map((s) => `${PLAYER_NAMES[s]}: ${this.scores[s] ?? 0}♥`).join(' · ');
        audio.playVictory();
        this.onGameOver(this.winner, scoreStr);
      }
    }

    // [Contributor: Çağan Kırmızı] Reconcile predicted local orbital state against server ack
    if (!this.isSpectator && this.localEntity) {
      const authLocal = (packet.entities || []).find((e) => e.id === this.localSlot);
      const ackSeq = packet.ack ? packet.ack[this.localSlot] : 0;

      if (authLocal) {
        this.predictor.reconcile(
          this.localEntity,
          authLocal,
          ackSeq,
          (dst, src) => {
            dst.x = src.x;
            dst.y = src.y;
            dst.vx = src.vx;
            dst.vy = src.vy;
            dst.angle = src.ang;
            dst.angVel = src.av;
            dst.offset = src.off;
            dst.vo = src.vo;
            dst.aimAngle = src.aim;
            dst.lives = src.lv;
            dst.dead = Boolean(src.dd);
            dst.dyingTimer = src.dy || 0;
            dst.invulnTimer = src.iv || 0;
            dst.cooldown = src.cd || 0;
          },
          (ent, mask, aim) => {
            stepSymmetryEntity(ent, mask, aim, this.platformR, this.mods);
          }
        );
      }
    }

    if (Array.isArray(packet.events)) {
      this._handleEvents(packet.events);
    }
  }

  // Play visual/audio effects for shots, hits, bolt clashes, and eliminations
  _handleEvents(events) {
    // Dispatch feedback per event type
    for (const ev of events) {
      if (ev.kind === 'shoot') {
        audio.playBoost();
      } else if (ev.kind === 'projectileHit') {
        audio.playBounce();
        triggerScreenShake();
        this.particles.spawnExplosion(ev.x, ev.y, ev.color || '#f8fafc', 16, 1.2);
      } else if (ev.kind === 'lagCompProjectileHit') {
        diagnostics.lagCompHits++;
        audio.playExplosion();
        triggerScreenShake();
        this.particles.spawnExplosion(ev.x, ev.y, ev.color || '#facc15', 22, 1.5);
      } else if (ev.kind === 'clash') {
        audio.playBounce();
        this.particles.spawnExplosion(ev.x, ev.y, '#e2e8f0', 14, 1.0);
      } else if (ev.kind === 'eliminated') {
        audio.playExplosion();
        triggerScreenShake();
        this.particles.spawnExplosion(ev.x, ev.y, ev.color || '#ef4444', 34, 2.2);
      }
    }
  }

  // [Contributor: Çağan Kırmızı] Predict local orbit movement, send CLIENT_INPUT, and emit shoot viewTime
  tick() {
    if (this.paused || this.winner) return;

    if (!this.isSpectator && this.localEntity) {
      // Shooting in Symmetry Clash uses Left Mouse Click (not Space/Enter)
      let mask = this.input.sampleOnlineMask() & ~INPUT_BITS.ACTION;
      if (this.mouseDown || this.queuedShotClick) {
        mask |= INPUT_BITS.ACTION;
        this.queuedShotClick = false;
      }
      const aim = this.mouseAimAngle !== null ? this.mouseAimAngle : 0;
      const interpSample = this.interpolator.sample(diagnostics.estimatedServerNow(), this.localSlot);

      const { seq, tick, recentInputs, stepResult } = this.predictor.recordAndPredict(
        this.localEntity,
        mask,
        aim,
        (ent, m, a) => stepSymmetryEntity(ent, m, a, this.platformR, this.mods)
      );

      if (this.transport) {
        this.transport.send(
          buildClientInputPacket(seq, tick, diagnostics.estimatedServerNow(), recentInputs)
        );
      }

      // [Contributor: Çağan Kırmızı] Emit shoot ACTION_EVENT stamped with client viewTime for lag comp
      if (stepResult && stepResult.wantsShoot && this.transport) {
        this.transport.send(
          buildActionEventPacket({
            action: 'shoot',
            seq,
            viewTime: interpSample.viewTime,
            angle: this.localEntity.aimAngle
          })
        );
      }
    }

    this.particles.update();
  }

  // Render grid, shrinking hexagon arena, bolts, avatars, and particle bursts
  render() {
    const ctx = this.ctx;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    // Subtle grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x < ARENA_WIDTH; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ARENA_HEIGHT);
      ctx.stroke();
    }
    for (let y = 0; y < ARENA_HEIGHT; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(ARENA_WIDTH, y);
      ctx.stroke();
    }

    // Shrinking hexagonal arena
    ctx.save();
    ctx.translate(ARENA_CENTER_X, ARENA_CENTER_Y);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    this._traceHexagon(ctx, SYMMETRY_CONSTANTS.INITIAL_PLATFORM_R);
    ctx.stroke();

    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 3.5;
    this._traceHexagon(ctx, this.platformR);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Projectiles
    const projR = this.mods.chaos ? 11 : SYMMETRY_CONSTANTS.PROJECTILE_RADIUS;
    for (const p of this.projectiles) {
      const col = PLAYER_COLORS_LIGHT[p.ow] || p.c || '#f8fafc';
      ctx.save();
      ctx.fillStyle = col;
      ctx.strokeStyle = PLAYER_COLORS[p.ow] || '#3b82f6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, projR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Players
    const { entitiesBySlot } = this.interpolator.sample(
      diagnostics.estimatedServerNow(),
      this.isSpectator ? null : this.localSlot
    );

    for (const slot of this.activeSlots) {
      let p = null;
      if (!this.isSpectator && slot === this.localSlot && this.localEntity) {
        p = {
          id: slot,
          x: this.localEntity.x,
          y: this.localEntity.y,
          aimAngle: this.localEntity.aimAngle,
          lives: this.localEntity.lives,
          dead: this.localEntity.dead,
          dying: this.localEntity.dyingTimer > 0,
          invuln: this.localEntity.invulnTimer > 0,
          isLocal: true
        };
      } else {
        const rem = entitiesBySlot[slot];
        if (rem) {
          p = {
            id: slot,
            x: rem.x,
            y: rem.y,
            aimAngle: rem.aim || 0,
            lives: rem.lv ?? 3,
            dead: Boolean(rem.dd),
            dying: (rem.dy || 0) > 0,
            invuln: (rem.iv || 0) > 0,
            isLocal: false
          };
        }
      }
      if (!p || p.dead) continue;

      const color = p.dying ? '#ef4444' : (PLAYER_COLORS[p.id] || '#3b82f6');
      const light = p.dying ? '#ffffff' : (PLAYER_COLORS_LIGHT[p.id] || '#93c5fd');

      ctx.save();
      if (p.invuln) ctx.globalAlpha = 0.55;

      // Aim line
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + Math.cos(p.aimAngle) * 34, p.y + Math.sin(p.aimAngle) * 34);
      ctx.stroke();

      // Player sphere
      ctx.fillStyle = color;
      ctx.strokeStyle = light;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, SYMMETRY_CONSTANTS.PLAYER_HIT_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      const label = p.isLocal ? `${PLAYER_NAMES[p.id]} (You)` : PLAYER_NAMES[p.id];
      ctx.fillText(`${label} ${'♥'.repeat(Math.max(0, p.lives))}`, p.x, p.y - 22);
      ctx.restore();
    }

    this.particles.draw(ctx);
  }

    // Trace regular 6-sided polygon path centered at origin
  _traceHexagon(ctx, R) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const vx = R * Math.cos(a);
      const vy = R * Math.sin(a);
      if (i === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
  }
}
