// Authors: Emre Eken (Owner), Çağan Kırmızı (Contributor - Lag Compensation & Anti-Cheat)
// Shared 60 Hz deterministic physics for Sumo Bumpers (server simulation and client prediction).

import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  INPUT_BITS,
  PLAYER_COLORS
} from '../constants.js';
import { pointToSegmentDist, round2, round3 } from '../math2d.js';

export const BUMPERS_CONSTANTS = {
  BASE_RING_RADIUS: 230,
  MIN_RING_RADIUS: 75,
  SHRINK_START_TICK: 180, // 3 seconds into round
  SHRINK_RATE_NORMAL: 0.22,
  SHRINK_RATE_TURBO: 0.35,
  ROUND_RESET_TICKS: 90, // 1.5 seconds between rounds
  MAX_SCORE: 5,
  BASE_RADIUS: 22,
  CHAOS_RADIUS: 44,
  BASE_MASS: 1.0,
  CHAOS_MASS: 4.0,
  BASE_ACCEL: 0.35,
  FRICTION_NORMAL: 0.955,
  FRICTION_LUNAR: 0.985,
  BOOST_COST: 35,
  BOOST_REGEN: 0.35,
  BOOST_DURATION_TICKS: 12,
  BOOST_POWER_NORMAL: 8.5,
  BOOST_POWER_TURBO: 12.0,
  DASH_SWEEP_RANGE: 72, // Swept reach during a 12-tick boost surge for lag-comp validation
  DASH_COOLDOWN_TICKS: 18
};

/**
 * Computes deterministic spawn coordinates for 2, 3, or 4 players.
 */
export function getSpawnPositions(slots, mods = {}) {
  const count = slots.length;
  const spawns = {};
  if (count >= 4) {
    const coords = [
      [ARENA_CENTER_X - 110, ARENA_CENTER_Y - 110],
      [ARENA_CENTER_X + 110, ARENA_CENTER_Y - 110],
      [ARENA_CENTER_X - 110, ARENA_CENTER_Y + 110],
      [ARENA_CENTER_X + 110, ARENA_CENTER_Y + 110]
    ];
    slots.forEach((slot, i) => {
      spawns[slot] = coords[i] || [ARENA_CENTER_X, ARENA_CENTER_Y];
    });
  } else if (count === 3) {
    const coords = [
      [ARENA_CENTER_X - 120, ARENA_CENTER_Y - 60],
      [ARENA_CENTER_X + 120, ARENA_CENTER_Y - 60],
      [ARENA_CENTER_X, ARENA_CENTER_Y + 110]
    ];
    slots.forEach((slot, i) => {
      spawns[slot] = coords[i];
    });
  } else {
    const offset = mods.chaos ? 160 : 140;
    const coords = [
      [ARENA_CENTER_X - offset, ARENA_CENTER_Y],
      [ARENA_CENTER_X + offset, ARENA_CENTER_Y]
    ];
    slots.forEach((slot, i) => {
      spawns[slot] = coords[i] || [ARENA_CENTER_X, ARENA_CENTER_Y];
    });
  }
  return spawns;
}

// Initialize a single bumper player entity with modifier scaling
export function createBumperEntity(slot, x, y, mods = {}) {
  const speedMult = mods.turbo ? 1.4 : 1.0;
  const friction = mods.lunar ? BUMPERS_CONSTANTS.FRICTION_LUNAR : BUMPERS_CONSTANTS.FRICTION_NORMAL;
  const radius = mods.chaos ? BUMPERS_CONSTANTS.CHAOS_RADIUS : BUMPERS_CONSTANTS.BASE_RADIUS;
  const mass = mods.chaos ? BUMPERS_CONSTANTS.CHAOS_MASS : BUMPERS_CONSTANTS.BASE_MASS;

  return {
    id: slot,
    x,
    y,
    vx: 0,
    vy: 0,
    radius,
    mass,
    color: PLAYER_COLORS[slot] || '#00f0ff',
    accel: BUMPERS_CONSTANTS.BASE_ACCEL * speedMult,
    friction,
    boostGauge: 100,
    boostCost: BUMPERS_CONSTANTS.BOOST_COST,
    isBoosting: false,
    boostTimer: 0,
    shieldExpand: 0,
    eliminated: false,
    lastBoostTick: -100,
    lastLagCompTick: -100,
    lastLagCompBoostTick: -100
  };
}

// Initialize full Sumo Bumpers match state and spawn entities
export function createBumpersState(activeSlots = ['p1', 'p2'], mods = {}) {
  const slots = activeSlots.length >= 2 ? [...activeSlots] : ['p1', 'p2'];
  const spawns = getSpawnPositions(slots, mods);
  const entities = {};
  const scores = {};

  // Spawn each active player slot at its symmetric position
  for (const slot of slots) {
    const [sx, sy] = spawns[slot];
    entities[slot] = createBumperEntity(slot, sx, sy, mods);
    scores[slot] = 0;
  }

  return {
    gameKey: 'bumpers',
    tick: 0,
    slots,
    mods: { ...mods },
    entities,
    scores,
    ringRadius: BUMPERS_CONSTANTS.BASE_RING_RADIUS,
    ringColor: '#64748b',
    roundTime: 0,
    roundEnded: false,
    roundResetTimer: 0,
    winner: null
  };
}

// Reset positions, boost gauges, and ring bounds for a new round
export function resetBumpersRound(state) {
  const spawns = getSpawnPositions(state.slots, state.mods);
  // Restore each player to its spawn slot
  for (const slot of state.slots) {
    const ent = state.entities[slot];
    if (!ent) continue;
    const [sx, sy] = spawns[slot];
    ent.x = sx;
    ent.y = sy;
    ent.vx = 0;
    ent.vy = 0;
    ent.boostGauge = 100;
    ent.isBoosting = false;
    ent.boostTimer = 0;
    ent.shieldExpand = 0;
    ent.eliminated = false;
    ent.lastBoostTick = -100;
    ent.lastLagCompTick = -100;
    ent.lastLagCompBoostTick = -100;
  }
  state.ringRadius = BUMPERS_CONSTANTS.BASE_RING_RADIUS;
  state.ringColor = '#64748b';
  state.roundTime = 0;
  state.roundEnded = false;
  state.roundResetTimer = 0;
}

/**
 * Pure single-entity kinematic & boost step (1 tick at 60 Hz).
 * Used identically by Server Simulation, Client-Side Prediction, and Reconciliation Replay!
 */
export function stepBumperEntity(ent, inputMask = 0, mods = {}, currentTick = 0, events = null) {
  if (!ent || ent.eliminated) return { triggeredBoost: false, boostDirX: 0, boostDirY: 0 };

  // Convert directional bitmask into normalized acceleration vector
  let fx = 0;
  let fy = 0;
  if (inputMask & INPUT_BITS.UP) fy -= 1;
  if (inputMask & INPUT_BITS.DOWN) fy += 1;
  if (inputMask & INPUT_BITS.LEFT) fx -= 1;
  if (inputMask & INPUT_BITS.RIGHT) fx += 1;

  const fMag = Math.hypot(fx, fy);
  if (fMag > 0) {
    fx = (fx / fMag) * ent.accel;
    fy = (fy / fMag) * ent.accel;
    ent.vx += fx;
    ent.vy += fy;
  }

  let triggeredBoost = false;
  let boostDirX = 0;
  let boostDirY = 0;

  // Trigger single-press boost impulse along input, velocity, or facing direction
  if (inputMask & INPUT_BITS.ACTION) {
    if (ent.boostGauge >= ent.boostCost && !ent.isBoosting) {
      ent.isBoosting = true;
      ent.boostGauge -= ent.boostCost;
      ent.boostTimer = BUMPERS_CONSTANTS.BOOST_DURATION_TICKS;
      ent.shieldExpand = 20;
      ent.lastBoostTick = currentTick;

      let bx = fx;
      let by = fy;
      if (Math.hypot(bx, by) === 0) {
        bx = ent.vx;
        by = ent.vy;
      }
      if (Math.hypot(bx, by) === 0) {
        bx = ent.id === 'p2' ? -1 : 1;
        by = 0;
      }
      const bMag = Math.hypot(bx, by) || 1;
      boostDirX = bx / bMag;
      boostDirY = by / bMag;

      const boostPower = mods.turbo
        ? BUMPERS_CONSTANTS.BOOST_POWER_TURBO
        : BUMPERS_CONSTANTS.BOOST_POWER_NORMAL;
      ent.vx += boostDirX * boostPower;
      ent.vy += boostDirY * boostPower;
      triggeredBoost = true;

      if (events) {
        events.push({
          kind: 'boost',
          slot: ent.id,
          x: round2(ent.x),
          y: round2(ent.y),
          color: ent.color
        });
      }
    }
  } else {
    ent.isBoosting = false;
  }

  // Tick down boost timer, recharge energy, and decay shield visual
  if (ent.boostTimer > 0) {
    ent.boostTimer--;
  }
  if (ent.boostGauge < 100) {
    ent.boostGauge = Math.min(100, ent.boostGauge + BUMPERS_CONSTANTS.BOOST_REGEN);
  }
  if (ent.shieldExpand > 0) {
    ent.shieldExpand = Math.max(0, ent.shieldExpand - 1.2);
  }

  // Optional Black Hole pull
  if (mods.blackhole) {
    const dx = ARENA_CENTER_X - ent.x;
    const dy = ARENA_CENTER_Y - ent.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 10) {
      const pull = Math.min(0.8, 30 / dist);
      ent.vx += (dx / dist) * pull;
      ent.vy += (dy / dist) * pull;
    }
  }

  // Apply frame friction and integrate position
  ent.vx *= ent.friction;
  ent.vy *= ent.friction;
  ent.x += ent.vx;
  ent.y += ent.vy;

  return { triggeredBoost, boostDirX, boostDirY };
}

/**
 * Resolves elastic circle-circle collision between two craft entities.
 */
export function resolveBumpersPairCollision(p1, p2, mods = {}, currentTick = 0, events = null) {
  if (p1.eliminated || p2.eliminated) return false;

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.hypot(dx, dy);
  const minDist = p1.radius + p2.radius;

  // Separate overlapping circles and exchange momentum along collision normal
  if (dist < minDist) {
    const nx = dist > 0.0001 ? dx / dist : 1;
    const ny = dist > 0.0001 ? dy / dist : 0;
    const overlap = minDist - dist;

    p1.x -= nx * (overlap / 2);
    p1.y -= ny * (overlap / 2);
    p2.x += nx * (overlap / 2);
    p2.y += ny * (overlap / 2);

    const rvx = p2.vx - p1.vx;
    const rvy = p2.vy - p1.vy;
    const velAlongNormal = rvx * nx + rvy * ny;

    if (velAlongNormal < 0) {
      const restitution = mods.chaos ? 1.0 : 1.18;
      const j = (-(1 + restitution) * velAlongNormal) / (1 / p1.mass + 1 / p2.mass);
      const ix = nx * j;
      const iy = ny * j;

      p1.vx -= ix / p1.mass;
      p1.vy -= iy / p1.mass;
      p2.vx += ix / p2.mass;
      p2.vy += iy / p2.mass;

      p1.shieldExpand = 12;
      p2.shieldExpand = 12;

      // Mark collision tick so lag-compensation doesn't double-apply an impulse
      p1.lastDirectHitTick = currentTick;
      p2.lastDirectHitTick = currentTick;

      if (events) {
        const impact = Math.abs(velAlongNormal);
        events.push({
          kind: impact > 4 ? 'heavyHit' : 'bounce',
          x: round2(p1.x + nx * p1.radius),
          y: round2(p1.y + ny * p1.radius),
          impact: round2(impact)
        });
      }
      return true;
    }
  }
  return false;
}

/**
 * Advances the full authoritative Sumo Bumpers arena by 1 tick (16.67 ms).
 */
export function stepBumpersWorld(state, inputsBySlot = {}) {
  const events = [];
  if (state.winner) return events;

  state.tick++;

  // Wait out inter-round delay before resetting the arena
  if (state.roundEnded) {
    state.roundResetTimer--;
    if (state.roundResetTimer <= 0) {
      resetBumpersRound(state);
      events.push({ kind: 'roundReset' });
    }
    return events;
  }

  // 1. Advance all active player entities
  for (const slot of state.slots) {
    const ent = state.entities[slot];
    const mask = inputsBySlot[slot]?.mask || 0;
    stepBumperEntity(ent, mask, state.mods, state.tick, events);
  }

  // 2. Pairwise elastic collisions
  for (let i = 0; i < state.slots.length; i++) {
    for (let j = i + 1; j < state.slots.length; j++) {
      const pA = state.entities[state.slots[i]];
      const pB = state.entities[state.slots[j]];
      resolveBumpersPairCollision(pA, pB, state.mods, state.tick, events);
    }
  }

  // 3. Shrinking arena boundary & ring-out detection
  state.roundTime++;
  if (state.roundTime > BUMPERS_CONSTANTS.SHRINK_START_TICK) {
    const shrinkSpeed = state.mods.turbo
      ? BUMPERS_CONSTANTS.SHRINK_RATE_TURBO
      : BUMPERS_CONSTANTS.SHRINK_RATE_NORMAL;
    state.ringRadius = Math.max(
      BUMPERS_CONSTANTS.MIN_RING_RADIUS,
      BUMPERS_CONSTANTS.BASE_RING_RADIUS - (state.roundTime - BUMPERS_CONSTANTS.SHRINK_START_TICK) * shrinkSpeed
    );
    state.ringColor = state.roundTime % 20 < 10 ? '#f59e0b' : '#ef4444';
  } else {
    state.ringColor = '#64748b';
  }

  // Check each surviving player against the active ring radius
  for (const slot of state.slots) {
    const ent = state.entities[slot];
    if (!ent.eliminated) {
      const distFromCenter = Math.hypot(ent.x - ARENA_CENTER_X, ent.y - ARENA_CENTER_Y);
      if (distFromCenter > state.ringRadius) {
        ent.eliminated = true;
        events.push({
          kind: 'eliminated',
          slot,
          x: round2(ent.x),
          y: round2(ent.y),
          color: ent.color
        });
      }
    }
  }

  // 4. Evaluate round survivors & match victory
  const survivors = state.slots.filter((s) => !state.entities[s].eliminated);
  if (survivors.length <= 1) {
    state.roundEnded = true;
    state.roundResetTimer = BUMPERS_CONSTANTS.ROUND_RESET_TICKS;
    const roundWinner = survivors.length === 1 ? survivors[0] : null;

    if (roundWinner) {
      state.scores[roundWinner] = (state.scores[roundWinner] || 0) + 1;
      events.push({ kind: 'roundWin', winner: roundWinner, scores: { ...state.scores } });

      if (state.scores[roundWinner] >= BUMPERS_CONSTANTS.MAX_SCORE) {
        state.winner = roundWinner;
        events.push({ kind: 'matchWin', winner: roundWinner, scores: { ...state.scores } });
      }
    } else {
      events.push({ kind: 'roundDraw', scores: { ...state.scores } });
    }
  }

  return events;
}

// [Contributor: Çağan Kırmızı] Server-side lag compensation & hold-key anti-cheat for dash attacks
// Checks if the attacker's dash would hit a rival in rewound viewTime state and applies knockback if valid.
export function validateAndApplyBumpersDash({
  currentState,
  rewoundEntities,
  attackerSlot,
  targetId = null,
  dirX = 0,
  dirY = 0
}) {
  if (!currentState || currentState.roundEnded || currentState.winner) {
    return { accepted: false, reason: 'ROUND_INACTIVE' };
  }

  const attackerNow = currentState.entities[attackerSlot];
  if (!attackerNow || attackerNow.eliminated) {
    return { accepted: false, reason: 'ATTACKER_INACTIVE' };
  }

  // Prevent duplicate lag-comp triggers for the same boost action (blocks hold-key exploit)
  if (currentState.tick - attackerNow.lastLagCompTick < BUMPERS_CONSTANTS.DASH_COOLDOWN_TICKS) {
    return { accepted: false, reason: 'COOLDOWN' };
  }

  // Attacker must have authoritatively triggered a real boost via stepBumperEntity
  // and must not have already consumed lag-comp for that boost
  const boostWindowValid =
    attackerNow.lastBoostTick >= 0 &&
    currentState.tick - attackerNow.lastBoostTick <= 15;
  if (!boostWindowValid) {
    return { accepted: false, reason: 'NO_RECENT_BOOST' };
  }
  if (attackerNow.lastLagCompBoostTick === attackerNow.lastBoostTick) {
    return { accepted: false, reason: 'BOOST_ALREADY_COMPENSATED' };
  }

  // Determine dash direction vector
  let dx = dirX;
  let dy = dirY;
  const dMag = Math.hypot(dx, dy);
  if (dMag > 0.001) {
    dx /= dMag;
    dy /= dMag;
  } else {
    const vMag = Math.hypot(attackerNow.vx, attackerNow.vy) || 1;
    dx = attackerNow.vx / vMag;
    dy = attackerNow.vy / vMag;
  }

  const attackerAtView = rewoundEntities[attackerSlot] || attackerNow;
  const startX = attackerAtView.x;
  const startY = attackerAtView.y;
  const endX = startX + dx * BUMPERS_CONSTANTS.DASH_SWEEP_RANGE;
  const endY = startY + dy * BUMPERS_CONSTANTS.DASH_SWEEP_RANGE;

  // Candidate targets (either explicit targetId or any remote opponent in the room)
  const candidates = targetId && targetId !== attackerSlot
    ? [targetId]
    : currentState.slots.filter((s) => s !== attackerSlot);

  // Check each candidate opponent along attacker's swept dash segment at viewTime
  for (const candSlot of candidates) {
    const targetNow = currentState.entities[candSlot];
    const targetRewound = rewoundEntities[candSlot];
    if (!targetNow || targetNow.eliminated || !targetRewound || targetRewound.eliminated) continue;

    // Skip if normal simulation already resolved a direct collision in the last 3 ticks
    if (
      targetNow.lastDirectHitTick &&
      attackerNow.lastDirectHitTick === targetNow.lastDirectHitTick &&
      currentState.tick - targetNow.lastDirectHitTick <= 3
    ) {
      return { accepted: false, reason: 'ALREADY_COLLIDED_AUTHORITATIVELY' };
    }

    const contactRadius = attackerNow.radius + targetRewound.radius + 8;
    const sweptDist = pointToSegmentDist(
      targetRewound.x,
      targetRewound.y,
      startX,
      startY,
      endX,
      endY
    );

    if (sweptDist <= contactRadius) {
      // Validated! Compute impulse direction from attacker's view and apply to current authoritative state
      let nx = targetRewound.x - startX;
      let ny = targetRewound.y - startY;
      const nMag = Math.hypot(nx, ny);
      if (nMag > 0.001) {
        nx /= nMag;
        ny /= nMag;
      } else {
        nx = dx;
        ny = dy;
      }

      const dashImpulse = currentState.mods.turbo ? 11.5 : 9.2;
      targetNow.vx += (nx * dashImpulse) / targetNow.mass;
      targetNow.vy += (ny * dashImpulse) / targetNow.mass;
      attackerNow.vx -= (nx * dashImpulse * 0.35) / attackerNow.mass;
      attackerNow.vy -= (ny * dashImpulse * 0.35) / attackerNow.mass;

      targetNow.shieldExpand = 16;
      attackerNow.shieldExpand = 16;
      attackerNow.lastLagCompTick = currentState.tick;
      attackerNow.lastLagCompBoostTick = attackerNow.lastBoostTick;

      return {
        accepted: true,
        targetSlot: candSlot,
        event: {
          kind: 'lagCompDashHit',
          attacker: attackerSlot,
          target: candSlot,
          x: round2(targetNow.x),
          y: round2(targetNow.y)
        }
      };
    }
  }

  return { accepted: false, reason: 'MISS_IN_REWOUND_VIEW' };
}

/**
 * Serializes compact snapshot payload for 60 Hz network broadcast.
 */
export function serializeBumpersSnapshot(state) {
  const entities = state.slots.map((slot) => {
    const e = state.entities[slot];
    return {
      id: slot,
      x: round2(e.x),
      y: round2(e.y),
      vx: round3(e.vx),
      vy: round3(e.vy),
      r: e.radius,
      bg: round2(e.boostGauge),
      bs: e.isBoosting ? 1 : 0,
      bt: e.boostTimer,
      sh: round2(e.shieldExpand),
      el: e.eliminated ? 1 : 0
    };
  });

  return {
    entities,
    arena: {
      gameKey: 'bumpers',
      ringRadius: round2(state.ringRadius),
      ringColor: state.ringColor,
      roundTime: state.roundTime,
      roundEnded: state.roundEnded ? 1 : 0,
      scores: state.scores,
      winner: state.winner
    }
  };
}
