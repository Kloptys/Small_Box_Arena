// Authors: Selin Koç (Owner), Çağan Kırmızı (Contributor - compensateSymmetryShot Lag Compensation)
// Shared 60 Hz deterministic physics for Symmetry Clash on a shrinking hexagonal arena.

import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  INPUT_BITS,
  LAG_COMP_MAX_REWIND_MS,
  PLAYER_COLORS,
  TICK_DT_MS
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
  SHOT_EVENT_WINDOW_TICKS: 6, // How late an ACTION_EVENT may arrive after its bolt was fired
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

// Create initial orbital state for a single player slot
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

// Initialize Symmetry Clash match state for all active slots
export function createSymmetryState(activeSlots = ['p1', 'p2', 'p3'], mods = {}) {
  const slots = activeSlots.length >= 2 ? [...activeSlots] : ['p1', 'p2', 'p3'];
  const entities = {};
  const scores = {};

  // Spawn players evenly spaced around the hexagon perimeter
  slots.forEach((slot, idx) => {
    entities[slot] = createSymmetryPlayer(slot, idx, slots.length);
    scores[slot] = SYMMETRY_CONSTANTS.INITIAL_LIVES;
  });

  return {
    gameKey: 'symmetryclash',
    tick: 0,
    matchStartTick: 0, // Arena shrink is measured from here because tick survives restarts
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
 * Moves a projectile by 1 tick and checks it against `targets` (live or rewound positions).
 * A hit always starts the knockback on the live entity.
 */
function advanceProjectile(state, proj, targets, events, hitKind) {
  const prevX = proj.x;
  const prevY = proj.y;
  proj.x += proj.vx;
  proj.y += proj.vy;
  proj.ttl--;
  if (proj.ttl <= 0 || proj.x < -40 || proj.x > 840 || proj.y < -40 || proj.y > 540) {
    proj.dead = true;
    return;
  }

  const projRadius = state.mods.chaos ? 11 : SYMMETRY_CONSTANTS.PROJECTILE_RADIUS;
  // Swept circle check against every opposing entity
  for (const slot of state.slots) {
    if (slot === proj.owner) continue;
    const live = state.entities[slot];
    const target = targets[slot];
    if (!live || live.dead || live.dyingTimer > 0 || live.invulnTimer > 0) continue;
    if (!target || target.dead || target.invulnTimer > 0) continue;

    if (pointToSegmentDist(target.x, target.y, prevX, prevY, proj.x, proj.y) <= live.radius + projRadius) {
      proj.dead = true;
      live.dyingTimer = SYMMETRY_CONSTANTS.DEATH_ANIM_TICKS;
      live.vo = SYMMETRY_CONSTANTS.DEATH_KNOCKBACK_VO;
      live.angVel = 0;
      events.push({
        kind: hitKind,
        attacker: proj.owner,
        target: slot,
        x: round2(proj.x),
        y: round2(proj.y),
        color: proj.color
      });
      return;
    }
  }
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
    SYMMETRY_CONSTANTS.INITIAL_PLATFORM_R - (state.tick - state.matchStartTick) * SYMMETRY_CONSTANTS.SHRINK_PER_TICK
  );

  // 1. Update players, advance death knockback animations, & spawn traveling projectiles
  for (const slot of state.slots) {
    const ent = state.entities[slot];
    // Count down respawn timer for eliminated players with remaining lives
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
        spawnTick: state.tick,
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
  for (const proj of state.projectiles) {
    if (!proj.dead) advanceProjectile(state, proj, state.entities, events, 'projectileHit');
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

// [Contributor: Çağan Kırmızı] Rewind-based shot advancement over shooter network latency
// Advances a newly fired bolt across past viewTime ticks against rewound enemies so delayed shots connect fairly,
// while leaving later flight live so distant targets can still dodge.
export function compensateSymmetryShot({ state, shooterSlot, viewTime, serverTime, getEntitiesAt, events }) {
  if (state.winner || !Number.isFinite(viewTime)) return false;

  const proj = state.projectiles.find(
    (p) =>
      p.owner === shooterSlot &&
      !p.compensated &&
      state.tick - p.spawnTick <= SYMMETRY_CONSTANTS.SHOT_EVENT_WINDOW_TICKS
  );
  if (!proj) return false;
  proj.compensated = true;

  const firedAt = serverTime - (state.tick - proj.spawnTick) * TICK_DT_MS;
  const maxTicks = Math.floor(LAG_COMP_MAX_REWIND_MS / TICK_DT_MS);
  const delayTicks = Math.min(maxTicks, Math.round((firedAt - viewTime) / TICK_DT_MS));

  // Step projectile through rewound historical snapshots up to server now
  for (let remaining = delayTicks - 1; remaining >= 0 && !proj.dead; remaining--) {
    const targets = getEntitiesAt(serverTime - remaining * TICK_DT_MS);
    advanceProjectile(state, proj, targets, events, 'lagCompProjectileHit');
  }
  state.projectiles = state.projectiles.filter((p) => !p.dead);
  return true;
}

// Serialize Symmetry Clash entities, projectiles, and arena shrink state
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
