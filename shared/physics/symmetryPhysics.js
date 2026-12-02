/**
 * Small-Box Arena // Shared Deterministic Physics for Tier 2: Symmetry Clash
 * Players orbit a shrinking hexagonal arena, firing rapid energy projectiles while dodging crossfire.
 * Secondary benchmark demonstrating Server-Side Lag Compensation (state rewind) on projectiles (PDF Sec. 6 & 7).
 */

import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  INPUT_BITS,
  PLAYER_COLORS
} from '../constants.js';
import { getHexRadius, pointToSegmentDist, round2, round3 } from '../math2d.js';

export const SYMMETRY_CONSTANTS = {
  INITIAL_PLATFORM_R: 195,
  MIN_PLATFORM_R: 55,
  SHRINK_PER_TICK: 15 / 600, // 15 px every 10 seconds
  ANGULAR_ACCEL: 0.0085,
  ANGULAR_FRICTION: 0.86,
  MAX_ANGULAR_SPEED: 0.052,
  INWARD_GRAVITY: 0.38,
  PLAYER_HIT_RADIUS: 15,
  PROJECTILE_SPEED: 10.5,
  PROJECTILE_RADIUS: 6,
  SHOOT_COOLDOWN_TICKS: 20,
  SHOOT_RECOIL_VO: 1.05,
  DEATH_ANIM_TICKS: 6,       // ~100 ms snappy outward knockback animation before death
  DEATH_KNOCKBACK_VO: 7.5,   // Fast outward blast speed during death animation
  INITIAL_LIVES: 3,
  RESPAWN_TICKS: 75,
  INVULN_TICKS: 75
};

/**
 * Converts a player's polar hexagonal state (angle, offset) into Cartesian (x, y).
 */
export function computeSymmetryPlayerXY(platformR, angle, offset) {
  const rHex = getHexRadius(platformR, angle);
  const actualDist = rHex - 10 + offset;
  return {
    x: ARENA_CENTER_X + actualDist * Math.cos(angle),
    y: ARENA_CENTER_Y + actualDist * Math.sin(angle)
  };
}

export function createSymmetryPlayer(slot, index, totalPlayers) {
  const angle = index * ((Math.PI * 2) / totalPlayers);
  const pos = computeSymmetryPlayerXY(SYMMETRY_CONSTANTS.INITIAL_PLATFORM_R, angle, 0);
  return {
    id: slot,
    index,
    angle,
    angVel: 0,
    offset: 0,
    vo: 0,
    aimAngle: angle + Math.PI, // Default aim across arena center
    x: pos.x,
    y: pos.y,
    vx: 0,
    vy: 0,
    radius: SYMMETRY_CONSTANTS.PLAYER_HIT_RADIUS,
    color: PLAYER_COLORS[slot] || '#00f0ff',
    lives: SYMMETRY_CONSTANTS.INITIAL_LIVES,
    dead: false,
    dyingTimer: 0,
    respawnTimer: 0,
    invulnTimer: 0,
    cooldown: 0
  };
}

export function createSymmetryState(activeSlots = ['p1', 'p2', 'p3'], mods = {}) {
  const slots = activeSlots.length >= 2 ? [...activeSlots] : ['p1', 'p2', 'p3'];
  const entities = {};
  const scores = {};

  slots.forEach((slot, idx) => {
    entities[slot] = createSymmetryPlayer(slot, idx, slots.length);
    scores[slot] = SYMMETRY_CONSTANTS.INITIAL_LIVES;
  });

  return {
    gameKey: 'symmetryclash',
    tick: 0,
    slots,
    mods: { ...mods },
    platformR: SYMMETRY_CONSTANTS.INITIAL_PLATFORM_R,
    entities,
    projectiles: [],
    nextProjId: 1,
    scores,
    winner: null
  };
}

/**
 * Pure single-player kinematic step along the hexagonal perimeter (1 tick at 60 Hz).
 * Shared between Server Simulation and Client-Side Prediction/Reconciliation.
 */
export function stepSymmetryEntity(ent, inputMask = 0, aimAngle = undefined, platformR = 195, mods = {}) {
  if (!ent) return { wantsShoot: false };

  if (ent.dead) {
    return { wantsShoot: false };
  }

  const prevX = ent.x;
  const prevY = ent.y;

  // Fast outward knockback animation after being hit by a projectile
  if (ent.dyingTimer > 0) {
    ent.offset += ent.vo;
    const pos = computeSymmetryPlayerXY(platformR, ent.angle, ent.offset);
    ent.x = pos.x;
    ent.y = pos.y;
    ent.vx = ent.x - prevX;
    ent.vy = ent.y - prevY;
    return { wantsShoot: false };
  }

  if (ent.invulnTimer > 0) ent.invulnTimer--;
  if (ent.cooldown > 0) ent.cooldown--;

  const speedMult = mods.turbo ? 1.45 : 1.0;
  const gravity = mods.lunar ? 0.22 : SYMMETRY_CONSTANTS.INWARD_GRAVITY;

  // Orbital strafing controls
  if (inputMask & INPUT_BITS.LEFT) {
    ent.angVel -= SYMMETRY_CONSTANTS.ANGULAR_ACCEL * speedMult;
  }
  if (inputMask & INPUT_BITS.RIGHT) {
    ent.angVel += SYMMETRY_CONSTANTS.ANGULAR_ACCEL * speedMult;
  }

  const maxAngSpd = SYMMETRY_CONSTANTS.MAX_ANGULAR_SPEED * speedMult;
  ent.angVel = Math.max(
    -maxAngSpd,
    Math.min(maxAngSpd, ent.angVel * (mods.lunar ? 0.92 : SYMMETRY_CONSTANTS.ANGULAR_FRICTION))
  );
  ent.angle += ent.angVel;

  if (aimAngle !== undefined && aimAngle !== 0) {
    ent.aimAngle = aimAngle;
  } else {
    let spread = 0;
    if (inputMask & INPUT_BITS.UP) spread = -0.28;
    else if (inputMask & INPUT_BITS.DOWN) spread = 0.28;
    ent.aimAngle = ent.angle + Math.PI + spread;
  }

  // Spring back cleanly to the hexagon rim after firing recoil (no outer kill boundary)
  ent.vo -= gravity;
  ent.offset += ent.vo;
  if (ent.offset < 0) {
    ent.offset = 0;
    if (ent.vo < 0) ent.vo = 0;
  }

  const pos = computeSymmetryPlayerXY(platformR, ent.angle, ent.offset);
  ent.x = pos.x;
  ent.y = pos.y;
  ent.vx = ent.x - prevX;
  ent.vy = ent.y - prevY;

  let wantsShoot = false;
  if ((inputMask & INPUT_BITS.ACTION) && ent.cooldown <= 0) {
    ent.cooldown = mods.turbo ? 12 : SYMMETRY_CONSTANTS.SHOOT_COOLDOWN_TICKS;
    ent.vo += mods.chaos ? SYMMETRY_CONSTANTS.SHOOT_RECOIL_VO * 1.45 : SYMMETRY_CONSTANTS.SHOOT_RECOIL_VO;
    wantsShoot = true;
  }

  return { wantsShoot };
}

/**
 * Advances the authoritative Symmetry Clash world by 1 tick (60 Hz).
 * Projectiles travel physically and kill ONLY on live hitbox contact, triggering a fast
 * outward knockback animation (~100 ms) that ends in elimination.
 */
export function stepSymmetryWorld(state, inputsBySlot = {}) {
  const events = [];
  if (state.winner) return events;

  state.tick++;
  state.platformR = Math.max(
    SYMMETRY_CONSTANTS.MIN_PLATFORM_R,
    SYMMETRY_CONSTANTS.INITIAL_PLATFORM_R - state.tick * SYMMETRY_CONSTANTS.SHRINK_PER_TICK
  );

  // 1. Update players, advance death knockback animations, & spawn traveling projectiles
  for (const slot of state.slots) {
    const ent = state.entities[slot];
    if (ent.dead) {
      if (ent.lives > 0) {
        ent.respawnTimer--;
        if (ent.respawnTimer <= 0) {
          ent.dead = false;
          ent.dyingTimer = 0;
          ent.offset = 0;
          ent.vo = 0;
          ent.angVel = 0;
          ent.cooldown = 0;
          ent.invulnTimer = SYMMETRY_CONSTANTS.INVULN_TICKS;
          ent.angle = ent.index * ((Math.PI * 2) / state.slots.length);
          const pos = computeSymmetryPlayerXY(state.platformR, ent.angle, 0);
          ent.x = pos.x;
          ent.y = pos.y;
        }
      }
      continue;
    }

    const inp = inputsBySlot[slot] || {};
    const { wantsShoot } = stepSymmetryEntity(ent, inp.mask || 0, inp.aim, state.platformR, state.mods);

    // Finish fast knockback animation -> eliminate player
    if (ent.dyingTimer > 0) {
      ent.dyingTimer--;
      if (ent.dyingTimer <= 0) {
        ent.dead = true;
        ent.lives = Math.max(0, ent.lives - 1);
        state.scores[slot] = ent.lives;
        if (ent.lives > 0) {
          ent.respawnTimer = SYMMETRY_CONSTANTS.RESPAWN_TICKS;
        }
        events.push({
          kind: 'eliminated',
          slot,
          x: round2(ent.x),
          y: round2(ent.y),
          color: ent.color
        });
      }
      continue;
    }

    if (wantsShoot) {
      const dirX = Math.cos(ent.aimAngle);
      const dirY = Math.sin(ent.aimAngle);
      const projSpd = state.mods.turbo ? SYMMETRY_CONSTANTS.PROJECTILE_SPEED * 1.35 : SYMMETRY_CONSTANTS.PROJECTILE_SPEED;
      state.projectiles.push({
        id: state.nextProjId++,
        owner: slot,
        x: ent.x + dirX * 14,
        y: ent.y + dirY * 14,
        vx: dirX * projSpd,
        vy: dirY * projSpd,
        color: ent.color,
        ttl: 85,
        dead: false
      });
      events.push({
        kind: 'shoot',
        slot,
        x: round2(ent.x),
        y: round2(ent.y),
        color: ent.color
      });
    }
  }

  // 2. Advance projectiles & check strictly against each target's LIVE hitbox
  const projRadius = state.mods.chaos ? 11 : SYMMETRY_CONSTANTS.PROJECTILE_RADIUS;
  for (const proj of state.projectiles) {
    if (proj.dead) continue;
    const prevX = proj.x;
    const prevY = proj.y;
    proj.x += proj.vx;
    proj.y += proj.vy;
    proj.ttl--;
    if (proj.ttl <= 0 || proj.x < -40 || proj.x > 840 || proj.y < -40 || proj.y > 540) {
      proj.dead = true;
      continue;
    }

    for (const slot of state.slots) {
      if (slot === proj.owner) continue;
      const target = state.entities[slot];
      if (!target || target.dead || target.dyingTimer > 0 || target.invulnTimer > 0) continue;

      const hitRadius = target.radius + projRadius;
      const currentDist = pointToSegmentDist(target.x, target.y, prevX, prevY, proj.x, proj.y);

      if (currentDist <= hitRadius) {
        proj.dead = true;
        target.dyingTimer = SYMMETRY_CONSTANTS.DEATH_ANIM_TICKS;
        target.vo = SYMMETRY_CONSTANTS.DEATH_KNOCKBACK_VO;
        target.angVel = 0;
        events.push({
          kind: 'projectileHit',
          attacker: proj.owner,
          target: slot,
          x: round2(proj.x),
          y: round2(proj.y),
          color: proj.color
        });
        break;
      }
    }
  }

  // Mid-air projectile-projectile clash sparks
  for (let i = 0; i < state.projectiles.length; i++) {
    const a = state.projectiles[i];
    if (a.dead) continue;
    for (let j = i + 1; j < state.projectiles.length; j++) {
      const b = state.projectiles[j];
      if (b.dead || a.owner === b.owner) continue;
      if (Math.hypot(a.x - b.x, a.y - b.y) < 11) {
        a.dead = true;
        b.dead = true;
        events.push({
          kind: 'clash',
          x: round2((a.x + b.x) * 0.5),
          y: round2((a.y + b.y) * 0.5)
        });
        break;
      }
    }
  }

  state.projectiles = state.projectiles.filter((p) => !p.dead);

  // 3. Check victory (last player with lives > 0)
  const aliveSlots = state.slots.filter((s) => state.entities[s].lives > 0);
  if (aliveSlots.length <= 1) {
    state.winner = aliveSlots.length === 1 ? aliveSlots[0] : 'draw';
    events.push({
      kind: 'matchWin',
      winner: state.winner,
      scores: { ...state.scores }
    });
  }

  return events;
}

/**
 * Server-Side Lag Compensation Validation for Symmetry Clash Projectiles (PDF Sec. 3.2 & 7).
 * Rewinds remote opponents to the shooter's `viewTime` and checks if the fired energy bolt's
 * trajectory intersects the opponent in the shooter's view.
 */
export function validateAndApplySymmetryShot({
  currentState,
  rewoundEntities,
  attackerSlot,
  targetId = null,
  angle = 0
}) {
  if (!currentState || currentState.winner) {
    return { accepted: false, reason: 'MATCH_INACTIVE' };
  }

  const attackerNow = currentState.entities[attackerSlot];
  if (!attackerNow || attackerNow.dead) {
    return { accepted: false, reason: 'ATTACKER_DEAD' };
  }

  if (
    attackerNow.lastLagCompShotTick &&
    currentState.tick - attackerNow.lastLagCompShotTick < SYMMETRY_CONSTANTS.SHOOT_COOLDOWN_TICKS - 2
  ) {
    return { accepted: false, reason: 'COOLDOWN' };
  }

  const attackerAtView = rewoundEntities[attackerSlot] || attackerNow;
  const shotAngle = angle || attackerNow.aimAngle;
  const dx = Math.cos(shotAngle);
  const dy = Math.sin(shotAngle);

  // Ray segment across hexagonal arena (~420 px max chord)
  const startX = attackerAtView.x;
  const startY = attackerAtView.y;
  const endX = startX + dx * 420;
  const endY = startY + dy * 420;

  const candidates = targetId && targetId !== attackerSlot
    ? [targetId]
    : currentState.slots.filter((s) => s !== attackerSlot);

  for (const candSlot of candidates) {
    const targetNow = currentState.entities[candSlot];
    const targetRewound = rewoundEntities[candSlot];
    if (!targetNow || targetNow.dead || targetNow.invulnTimer > 0) continue;
    if (!targetRewound || targetRewound.dead) continue;

    if (targetNow.lastHitByProjTick && currentState.tick - targetNow.lastHitByProjTick <= 4) {
      continue;
    }

    const hitDist = pointToSegmentDist(targetRewound.x, targetRewound.y, startX, startY, endX, endY);
    if (hitDist <= targetNow.radius + SYMMETRY_CONSTANTS.PROJECTILE_RADIUS + 4) {
      attackerNow.lastLagCompShotTick = currentState.tick;
      targetNow.vo += SYMMETRY_CONSTANTS.HIT_KNOCKBACK_VO;
      targetNow.lastHitByProjTick = currentState.tick;

      // Remove any duplicate in-flight projectile just spawned by this shooter so it doesn't double-hit
      for (let i = currentState.projectiles.length - 1; i >= 0; i--) {
        const p = currentState.projectiles[i];
        if (p.owner === attackerSlot && p.ttl >= 70) {
          p.dead = true;
          break;
        }
      }

      return {
        accepted: true,
        targetSlot: candSlot,
        event: {
          kind: 'lagCompProjectileHit',
          attacker: attackerSlot,
          target: candSlot,
          x: round2(targetNow.x),
          y: round2(targetNow.y),
          color: attackerNow.color
        }
      };
    }
  }

  return { accepted: false, reason: 'MISS_IN_REWOUND_VIEW' };
}

export function serializeSymmetrySnapshot(state) {
  const entities = state.slots.map((slot) => {
    const e = state.entities[slot];
    return {
      id: slot,
      x: round2(e.x),
      y: round2(e.y),
      vx: round3(e.vx),
      vy: round3(e.vy),
      ang: round3(e.angle),
      av: round3(e.angVel),
      off: round2(e.offset),
      vo: round3(e.vo),
      aim: round3(e.aimAngle),
      lv: e.lives,
      dd: e.dead ? 1 : 0,
      dy: e.dyingTimer || 0,
      iv: e.invulnTimer,
      cd: e.cooldown
    };
  });

  const projectiles = state.projectiles.map((p) => ({
    id: p.id,
    ow: p.owner,
    x: round2(p.x),
    y: round2(p.y),
    vx: round2(p.vx),
    vy: round2(p.vy),
    c: p.color
  }));

  return {
    entities,
    arena: {
      gameKey: 'symmetryclash',
      platformR: round2(state.platformR),
      projectiles,
      scores: state.scores,
      winner: state.winner
    }
  };
}
