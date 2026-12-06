// Authors: Mert Cimbar (Owner), Çağan Kırmızı (Contributor - Prediction, Reconciliation, Stale UDP Guard & Dash LagComp)
/**
 * Small-Box Arena // Online Game Client: Sumo Bumpers (Supports Active Play & Spectator Mode)
 */

import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  ARENA_HEIGHT,
  ARENA_WIDTH,
  PLAYER_COLORS,
  PLAYER_COLORS_DARK,
  PLAYER_COLORS_LIGHT,
  PLAYER_NAMES
} from '../../../shared/constants.js';
import {
  buildActionEventPacket,
  buildClientInputPacket
} from '../../../shared/protocol.js';
import {
  BUMPERS_CONSTANTS,
  createBumperEntity,
  getSpawnPositions,
  stepBumperEntity
} from '../../../shared/physics/bumpersPhysics.js';
import { audio } from '../audio.js';
import { ParticleSystem, triggerScreenShake } from '../particles.js';
import { diagnostics } from '../net/diagnostics.js';
import { EntityInterpolator } from '../net/interpolator.js';
import { ClientPredictor } from '../net/predictor.js';

export default class SumoBumpersClient {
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
    this.scores = {};
    // Initialize round score counters per active slot
    for (const s of this.activeSlots) this.scores[s] = 0;

    // Create local entity for client prediction unless connected as spectator
    if (!this.isSpectator) {
      const spawns = getSpawnPositions(this.activeSlots, this.mods);
      const [lx, ly] = spawns[this.localSlot] || [ARENA_CENTER_X, ARENA_CENTER_Y];
      this.localEntity = createBumperEntity(this.localSlot, lx, ly, this.mods);
    } else {
      this.localEntity = null;
    }

    this.ringRadius = BUMPERS_CONSTANTS.BASE_RING_RADIUS;
    this.ringColor = '#64748b';
    this.roundTime = 0;
    this.roundEnded = false;
    this.blackHolePulse = 0;
  }

  // [Contributor: Çağan Kırmızı] Process incoming snapshot with unordered UDP guard and reconciliation
  onServerSnapshot(packet) {
    if (!packet || typeof packet.tick !== 'number') return;
    // Allow mildly reordered UDP snapshots into the interpolation buffer,
    // but NEVER apply stale ticks to local prediction/reconciliation, arena state, or events.
    if (this.lastAuthTick < 0 || this.lastAuthTick - packet.tick <= 20) {
      this.interpolator.pushSnapshot(packet);
    }
    if (packet.tick <= this.lastAuthTick) return;
    this.lastAuthTick = packet.tick;

    // Must be known before reconciling: the server does not simulate inputs between rounds
    const wasRoundEnded = this.roundEnded;
    if (packet.arena) this.roundEnded = Boolean(packet.arena.roundEnded);

    // [Contributor: Çağan Kırmızı] Rollback and replay unacked inputs against authoritative local state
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
            dst.radius = src.r || dst.radius;
            dst.boostGauge = src.bg;
            dst.isBoosting = Boolean(src.bs);
            dst.boostTimer = src.bt || 0;
            dst.shieldExpand = src.sh || 0;
            dst.eliminated = Boolean(src.el);
          },
          (ent, mask, _aim, tick) => this._predictStep(ent, mask, tick),
          !wasRoundEnded && !this.roundEnded
        );
      }
    }

    if (packet.arena) {
      this.ringRadius = packet.arena.ringRadius ?? this.ringRadius;
      this.ringColor = packet.arena.ringColor || this.ringColor;
      this.roundTime = packet.arena.roundTime ?? this.roundTime;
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

    if (Array.isArray(packet.events)) {
      this._handleEvents(packet.events);
    }
  }

  // Play audio/particle feedback for server simulation and lag-comp events
  _handleEvents(events) {
    // Handle each gameplay event received in snapshot
    for (const ev of events) {
      if (ev.kind === 'boost') {
        audio.playBoost();
        this.particles.spawnExplosion(ev.x, ev.y, ev.color || '#3b82f6', 12, 1.0);
      } else if (ev.kind === 'bounce') {
        audio.playBounce();
        this.particles.spawnExplosion(ev.x, ev.y, '#e2e8f0', 8, 0.55);
      } else if (ev.kind === 'heavyHit') {
        audio.playBounce();
        audio.playExplosion();
        triggerScreenShake();
        this.particles.spawnExplosion(ev.x, ev.y, '#f8fafc', 20, 1.35);
      } else if (ev.kind === 'lagCompDashHit') {
        diagnostics.lagCompHits++;
        audio.playExplosion();
        triggerScreenShake();
        this.particles.spawnExplosion(ev.x, ev.y, '#fde047', 24, 1.6);
      } else if (ev.kind === 'eliminated') {
        audio.playExplosion();
        triggerScreenShake();
        this.particles.spawnExplosion(ev.x, ev.y, ev.color || '#ef4444', 36, 2.2);
      } else if (ev.kind === 'roundReset') {
        // Keep unacked inputs: the server still applies them in the new round
        this.particles.clear();
      }
    }
  }

  _predictStep(ent, mask, tick) {
    if (this.roundEnded) return null;
    return stepBumperEntity(ent, mask, this.mods, tick, null);
  }

  // [Contributor: Çağan Kırmızı] Advance local 60 Hz prediction, send redundant inputs, and emit dash ACTION_EVENT
  tick() {
    if (this.paused || this.winner) return;

    if (!this.isSpectator && this.localEntity) {
      const mask = this.input.sampleOnlineMask();
      const interpSample = this.interpolator.sample(diagnostics.estimatedServerNow(), this.localSlot);

      const { seq, tick, recentInputs, stepResult } = this.predictor.recordAndPredict(
        this.localEntity,
        mask,
        0,
        (ent, m, _aim, t) => this._predictStep(ent, m, t)
      );

      if (this.transport) {
        this.transport.send(
          buildClientInputPacket(seq, tick, diagnostics.estimatedServerNow(), recentInputs)
        );
      }

      // [Contributor: Çağan Kırmızı] Send viewTime dash event targeting nearest opponent in interpolated view
      if (stepResult && stepResult.triggeredBoost && this.transport) {
        let closestSlot = null;
        let closestDist = Infinity;
        for (const [slot, rem] of Object.entries(interpSample.entitiesBySlot)) {
          if (rem.el) continue;
          const d = Math.hypot(rem.x - this.localEntity.x, rem.y - this.localEntity.y);
          if (d < closestDist) {
            closestDist = d;
            closestSlot = slot;
          }
        }

        this.transport.send(
          buildActionEventPacket({
            action: 'dash',
            seq,
            targetId: closestSlot,
            viewTime: interpSample.viewTime,
            dirX: stepResult.boostDirX,
            dirY: stepResult.boostDirY
          })
        );
      }
    }

    this.particles.update();
  }

  // Draw arena disk, hazards, local/interpolated crafts, and particles
  render() {
    const ctx = this.ctx;

    // Clean slate arena floor
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    // Subtle concentric guidelines
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let r = 55; r < 380; r += 55) {
      ctx.beginPath();
      ctx.arc(ARENA_CENTER_X, ARENA_CENTER_Y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // Inner playable ring disk
    ctx.save();
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(ARENA_CENTER_X, ARENA_CENTER_Y, this.ringRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = this.ringColor;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();

    // Optional Gravity Well visual
    if (this.mods.blackhole) {
      this.blackHolePulse = (this.blackHolePulse + 0.08) % (Math.PI * 2);
      ctx.save();
      ctx.beginPath();
      ctx.arc(ARENA_CENTER_X, ARENA_CENTER_Y, 24 + Math.sin(this.blackHolePulse) * 3, 0, Math.PI * 2);
      ctx.fillStyle = '#020617';
      ctx.fill();
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    if (this.roundTime > BUMPERS_CONSTANTS.SHRINK_START_TICK && !this.roundEnded) {
      ctx.save();
      ctx.fillStyle = 'rgba(248, 113, 113, 0.85)';
      ctx.font = '700 15px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('RING SHRINKING', ARENA_CENTER_X, 34);
      ctx.restore();
    }

    // Score watermark
    ctx.save();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.08)';
    ctx.font = '800 58px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const scoreWatermark = this.activeSlots.map((s) => this.scores[s] || 0).join(' - ');
    ctx.fillText(scoreWatermark, ARENA_CENTER_X, ARENA_CENTER_Y);
    ctx.restore();

    // Render all crafts (local predicted + interpolated remote, or ALL interpolated for spectators)
    const { entitiesBySlot } = this.interpolator.sample(
      diagnostics.estimatedServerNow(),
      this.isSpectator ? null : this.localSlot
    );

    // Combine local predicted craft with interpolated remote peers and draw survivors
    for (const slot of this.activeSlots) {
      let c = null;
      if (!this.isSpectator && slot === this.localSlot && this.localEntity) {
        c = {
          id: slot,
          x: this.localEntity.x,
          y: this.localEntity.y,
          vx: this.localEntity.vx,
          vy: this.localEntity.vy,
          radius: this.localEntity.radius,
          boostGauge: this.localEntity.boostGauge,
          shieldExpand: this.localEntity.shieldExpand,
          eliminated: this.localEntity.eliminated,
          isLocal: true
        };
      } else {
        const rem = entitiesBySlot[slot];
        if (rem) {
          c = {
            id: slot,
            x: rem.x,
            y: rem.y,
            vx: rem.vx || 0,
            vy: rem.vy || 0,
            radius: rem.r || 22,
            boostGauge: rem.bg ?? 100,
            shieldExpand: rem.sh || 0,
            eliminated: Boolean(rem.el),
            isLocal: false
          };
        }
      }
      if (c && !c.eliminated) {
        this._drawCraft(ctx, c);
      }
    }

    this.particles.draw(ctx);
  }

  // Render a single bumper craft with shield pulse, heading dot, label, and boost bar
  _drawCraft(ctx, c) {
    const baseColor = PLAYER_COLORS[c.id] || '#3b82f6';
    const lightColor = PLAYER_COLORS_LIGHT[c.id] || '#93c5fd';
    const darkColor = PLAYER_COLORS_DARK[c.id] || '#1d4ed8';
    const speed = Math.hypot(c.vx, c.vy);

    if (Math.random() < 0.25 && speed > 0.2) {
      const ex = c.x - (c.vx / speed) * c.radius;
      const ey = c.y - (c.vy / speed) * c.radius;
      this.particles.spawnTrail(ex, ey, lightColor);
    }

    if (c.shieldExpand > 0) {
      ctx.save();
      ctx.strokeStyle = lightColor;
      ctx.lineWidth = 2.5;
      ctx.globalAlpha = Math.min(0.85, c.shieldExpand / 20);
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.radius + c.shieldExpand * 0.75, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    // Outer ring
    ctx.fillStyle = darkColor;
    ctx.strokeStyle = lightColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Inner core
    ctx.fillStyle = baseColor;
    ctx.beginPath();
    ctx.arc(c.x, c.y, Math.max(6, c.radius - 6), 0, Math.PI * 2);
    ctx.fill();

    // Heading indicator dot
    if (speed > 0.2) {
      const angle = Math.atan2(c.vy, c.vx);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(
        c.x + Math.cos(angle) * (c.radius - 6),
        c.y + Math.sin(angle) * (c.radius - 6),
        3.5,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    // Label
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    const tag = c.isLocal ? `${PLAYER_NAMES[c.id]} (You)` : PLAYER_NAMES[c.id];
    ctx.fillText(tag, c.x, c.y - c.radius - 8);
    ctx.restore();

    // Boost bar
    ctx.save();
    const gw = c.radius * 1.6;
    const gh = 4;
    const gx = c.x - gw / 2;
    const gy = c.y + c.radius + 8;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(gx, gy, gw, gh);
    ctx.fillStyle = c.boostGauge >= BUMPERS_CONSTANTS.BOOST_COST ? '#facc15' : '#f87171';
    ctx.fillRect(gx, gy, gw * (Math.max(0, Math.min(100, c.boostGauge)) / 100), gh);
    ctx.restore();
  }
}
