// Authors: Mert Cimbar (Owner), Çağan Kırmızı (Contributor - Prediction, Reconciliation & Stale UDP Guard)
/**
 * Small-Box Arena // Online Game Client: Arena Showdown (Air Hockey, 2-4 Players + Spectator)
 */

import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  ARENA_HEIGHT,
  ARENA_WIDTH,
  PLAYER_COLORS,
  PLAYER_COLORS_LIGHT,
  PLAYER_NAMES
} from '../../../shared/constants.js';
import { buildClientInputPacket } from '../../../shared/protocol.js';
import {
  createShowdownEntity,
  getShowdownZones,
  PINBALL_BUMPERS,
  SHOWDOWN_CONSTANTS,
  stepShowdownEntity
} from '../../../shared/physics/showdownPhysics.js';
import { audio } from '../audio.js';
import { ParticleSystem, triggerScreenShake } from '../particles.js';
import { diagnostics } from '../net/diagnostics.js';
import { EntityInterpolator } from '../net/interpolator.js';
import { ClientPredictor } from '../net/predictor.js';

export default class ShowdownClient {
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
    this.zones = getShowdownZones(this.activeSlots);
    this.scores = {};
    for (const s of this.activeSlots) this.scores[s] = 0;

    this.puck = { x: ARENA_CENTER_X, y: ARENA_CENTER_Y, vx: 0, vy: 0, r: SHOWDOWN_CONSTANTS.PUCK_RADIUS, dc: 0 };

    if (this.mods.dvd) {
      this.dvdImg = new Image();
      this.dvdImg.src = 'dvd_logo.png';
    } else {
      this.dvdImg = null;
    }

    if (!this.isSpectator) {
      this.localEntity = createShowdownEntity(this.localSlot, this.zones[this.localSlot], this.mods);
    } else {
      this.localEntity = null;
    }
  }

  // [Contributor: Çağan Kırmızı] Guard against stale UDP snapshots, sync puck, and reconcile local paddle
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
      if (packet.arena.puck) {
        this.puck = { ...packet.arena.puck };
      }
      if (packet.arena.scores) {
        this.scores = { ...packet.arena.scores };
      }
      if (packet.arena.winner && !this.winner) {
        this.winner = packet.arena.winner;
        const scoreStr = this.activeSlots.map((s) => `${PLAYER_NAMES[s]}: ${this.scores[s] || 0}`).join(' · ');
        audio.playVictory();
        this.onGameOver(this.winner, scoreStr);
      }
    }

    // [Contributor: Çağan Kırmızı] Rollback and replay unacknowledged paddle inputs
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
            dst.strikeFlash = src.sf || 0;
            dst.strikeCooldown = src.sc || 0;
          },
          (ent, mask) => stepShowdownEntity(ent, mask, this.mods)
        );
      }
    }

    if (Array.isArray(packet.events)) {
      for (const ev of packet.events) {
        if (ev.kind === 'bounce' || ev.kind === 'wall') {
          audio.playBounce();
          this.particles.spawnExplosion(ev.x, ev.y, '#e2e8f0', 8, 0.7);
        } else if (ev.kind === 'goal') {
          audio.playScore();
          triggerScreenShake();
          this.particles.spawnExplosion(ev.x, ev.y, '#facc15', 28, 1.8);
        }
      }
    }
  }

  // [Contributor: Çağan Kırmızı] Predict local paddle kinematics and transmit redundant inputs
  tick() {
    if (this.paused || this.winner) return;

    if (!this.isSpectator && this.localEntity) {
      const mask = this.input.sampleOnlineMask();
      const { seq, tick, recentInputs } = this.predictor.recordAndPredict(
        this.localEntity,
        mask,
        0,
        (ent, m) => stepShowdownEntity(ent, m, this.mods)
      );
      if (this.transport) {
        this.transport.send(
          buildClientInputPacket(seq, tick, diagnostics.estimatedServerNow(), recentInputs)
        );
      }
    }

    this.particles.update();
  }

  // Render hockey rink, goals, paddles, bumpers, puck/DVD disc, and particles
  render() {
    const ctx = this.ctx;

    // Rink surface
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(12, 12, ARENA_WIDTH - 24, ARENA_HEIGHT - 24);

    // Center markings
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ARENA_CENTER_X, 12);
    ctx.lineTo(ARENA_CENTER_X, ARENA_HEIGHT - 12);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(ARENA_CENTER_X, ARENA_CENTER_Y, 64, 0, Math.PI * 2);
    ctx.stroke();

    // Rink border
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, ARENA_WIDTH - 24, ARENA_HEIGHT - 24);

    // Highlight player goal mouths
    // Draw local predicted paddle and interpolated remote paddles
    for (const slot of this.activeSlots) {
      const z = this.zones[slot];
      if (!z) continue;
      ctx.fillStyle = PLAYER_COLORS[slot];
      if (z.side === 'left') {
        ctx.fillRect(8, ARENA_CENTER_Y - SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_Y, 8, SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_Y * 2);
      } else if (z.side === 'right') {
        ctx.fillRect(ARENA_WIDTH - 16, ARENA_CENTER_Y - SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_Y, 8, SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_Y * 2);
      } else if (z.side === 'top') {
        ctx.fillRect(ARENA_CENTER_X - SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_X, 8, SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_X * 2, 8);
      } else if (z.side === 'bottom') {
        ctx.fillRect(ARENA_CENTER_X - SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_X, ARENA_HEIGHT - 16, SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_X * 2, 8);
      }
    }

    // Score watermark
    ctx.save();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.1)';
    ctx.font = '800 54px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.activeSlots.map((s) => this.scores[s] || 0).join(' - '), ARENA_CENTER_X, ARENA_CENTER_Y);
    ctx.restore();

    // Paddles
    const { entitiesBySlot } = this.interpolator.sample(
      diagnostics.estimatedServerNow(),
      this.isSpectator ? null : this.localSlot
    );

    // Draw local predicted paddle and interpolated remote paddles
    for (const slot of this.activeSlots) {
      const e = (!this.isSpectator && slot === this.localSlot) ? this.localEntity : entitiesBySlot[slot];
      if (!e) continue;
      const isLocal = !this.isSpectator && slot === this.localSlot;
      const r = e.radius || e.r || SHOWDOWN_CONSTANTS.PADDLE_RADIUS;
      const color = PLAYER_COLORS[slot] || '#3b82f6';
      const light = PLAYER_COLORS_LIGHT[slot] || '#93c5fd';

      ctx.save();
      ctx.fillStyle = color;
      ctx.strokeStyle = (e.strikeFlash || e.sf) ? '#ffffff' : light;
      ctx.lineWidth = (e.strikeFlash || e.sf) ? 4.5 : 3;
      ctx.beginPath();
      ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(e.x, e.y, r * 0.42, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(isLocal ? `${PLAYER_NAMES[slot]} (You)` : PLAYER_NAMES[slot], e.x, e.y - r - 8);
      ctx.restore();
    }

    // Optional Pinball Bumpers
    if (this.mods.pinball) {
      for (const b of PINBALL_BUMPERS) {
        ctx.save();
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#eab308';
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Puck (or bouncing DVD Disc)
    const pr = this.puck.r || SHOWDOWN_CONSTANTS.PUCK_RADIUS;
    ctx.save();
    if (this.mods.dvd) {
      const dvdPalette = ['#3b82f6', '#ef4444', '#eab308', '#22c55e'];
      const tint = dvdPalette[(this.puck.dc || 0) % dvdPalette.length];
      ctx.fillStyle = tint;
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(this.puck.x, this.puck.y, pr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (this.dvdImg && this.dvdImg.complete && this.dvdImg.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(this.puck.x, this.puck.y, pr - 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(this.dvdImg, this.puck.x - pr, this.puck.y - pr, pr * 2, pr * 2);
        ctx.restore();
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 11px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('DVD', this.puck.x, this.puck.y);
      }
    } else {
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(this.puck.x, this.puck.y, pr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    this.particles.draw(ctx);
  }
}
