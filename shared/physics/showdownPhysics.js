// Author / Owner: Emre Eken
/**
 * Small-Box Arena // Shared Deterministic Physics for Arena Showdown (Air Hockey, 2-4 Players)
 * Supports Optional Modifiers: Air Table (turbo), Chaos Size (chaos), DVD Disc (dvd), Pinball Bumpers (pinball).
 */

import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  ARENA_HEIGHT,
  ARENA_WIDTH,
  INPUT_BITS,
  PLAYER_COLORS
} from '../constants.js';
import { round2, round3 } from '../math2d.js';

export const SHOWDOWN_CONSTANTS = {
  PADDLE_RADIUS: 24,
  PADDLE_RADIUS_CHAOS: 38,
  PUCK_RADIUS: 14,
  PUCK_RADIUS_DVD: 22,
  PUCK_RADIUS_CHAOS: 25,
  PADDLE_ACCEL: 0.95,
  PADDLE_FRICTION: 0.84,
  PADDLE_MAX_SPEED: 7.5,
  PUCK_FRICTION: 0.995,
  PUCK_FRICTION_AIR: 0.9992,
  PUCK_MAX_SPEED: 13.5,
  STRIKE_COOLDOWN: 40,
  STRIKE_BOOST: 5.5,
  GOAL_HALF_SPAN_Y: 85,
  GOAL_HALF_SPAN_X: 110,
  WIN_SCORE: 5,
  GOAL_RESET_TICKS: 55
};

export const PINBALL_BUMPERS = [
  { x: ARENA_CENTER_X - 95, y: ARENA_CENTER_Y - 85, r: 22 },
  { x: ARENA_CENTER_X + 95, y: ARENA_CENTER_Y - 85, r: 22 },
  { x: ARENA_CENTER_X - 95, y: ARENA_CENTER_Y + 85, r: 22 },
  { x: ARENA_CENTER_X + 95, y: ARENA_CENTER_Y + 85, r: 22 }
];

// Compute bounded left/right paddle zones for a 2-player Showdown match
export function getShowdownZones(slots) {
  const twoSlots = slots.slice(0, 2);
  const zones = {};
  const leftSlot = twoSlots[0] || 'p1';
  const rightSlot = twoSlots[1] || 'p2';

  zones[leftSlot] = {
    side: 'left',
    minX: 40,
    maxX: ARENA_CENTER_X - 30,
    minY: 40,
    maxY: ARENA_HEIGHT - 40,
    sx: 140,
    sy: ARENA_CENTER_Y
  };
  zones[rightSlot] = {
    side: 'right',
    minX: ARENA_CENTER_X + 30,
    maxX: ARENA_WIDTH - 40,
    minY: 40,
    maxY: ARENA_HEIGHT - 40,
    sx: ARENA_WIDTH - 140,
    sy: ARENA_CENTER_Y
  };
  return zones;
}

// Create a single paddle entity inside its assigned court half
export function createShowdownEntity(slot, zone, mods = {}) {
  const radius = mods.chaos ? SHOWDOWN_CONSTANTS.PADDLE_RADIUS_CHAOS : SHOWDOWN_CONSTANTS.PADDLE_RADIUS;
  return {
    id: slot,
    side: zone.side,
    x: zone.sx,
    y: zone.sy,
    vx: 0,
    vy: 0,
    radius,
    color: PLAYER_COLORS[slot] || '#3b82f6',
    strikeCooldown: 0,
    strikeFlash: 0,
    zone
  };
}

// Initialize Arena Showdown world state, paddles, and puck
export function createShowdownState(activeSlots = ['p1', 'p2'], mods = {}) {
  const slots = activeSlots.slice(0, 2);
  if (slots.length < 2) {
    slots.push(slots[0] === 'p1' ? 'p2' : 'p1');
  }
  const zones = getShowdownZones(slots);
  const entities = {};
  const scores = {};

  // Populate paddle entities and reset scores
  for (const slot of slots) {
    entities[slot] = createShowdownEntity(slot, zones[slot], mods);
    scores[slot] = 0;
  }

  const puckRadius = mods.chaos
    ? SHOWDOWN_CONSTANTS.PUCK_RADIUS_CHAOS
    : (mods.dvd ? SHOWDOWN_CONSTANTS.PUCK_RADIUS_DVD : SHOWDOWN_CONSTANTS.PUCK_RADIUS);

  const initSpeed = mods.turbo ? 4.6 : 3.2;

  return {
    gameKey: 'showdown',
    tick: 0,
    slots,
    mods: { ...mods },
    zones,
    entities,
    puck: {
      x: ARENA_CENTER_X,
      y: ARENA_CENTER_Y,
      vx: initSpeed,
      vy: initSpeed * 0.55,
      radius: puckRadius,
      lastTouchedBy: null,
      dvdColorIdx: 0
    },
    scores,
    resetTimer: 0,
    winner: null
  };
}

// Advance one paddle entity for 1 tick (shared by server and client predictor)
export function stepShowdownEntity(ent, inputMask = 0, mods = {}) {
  if (!ent) return;
  const speedMult = mods.turbo ? 1.35 : 1.0;

  // Read directional bits into normalized acceleration
  let ax = 0;
  let ay = 0;
  if (inputMask & INPUT_BITS.UP) ay -= 1;
  if (inputMask & INPUT_BITS.DOWN) ay += 1;
  if (inputMask & INPUT_BITS.LEFT) ax -= 1;
  if (inputMask & INPUT_BITS.RIGHT) ax += 1;

  const mag = Math.hypot(ax, ay);
  if (mag > 0) {
    ent.vx += (ax / mag) * SHOWDOWN_CONSTANTS.PADDLE_ACCEL * speedMult;
    ent.vy += (ay / mag) * SHOWDOWN_CONSTANTS.PADDLE_ACCEL * speedMult;
  }

  if (ent.strikeCooldown > 0) ent.strikeCooldown--;
  if (ent.strikeFlash > 0) ent.strikeFlash--;

  // Apply short-burst Power Strike lunge when action is pressed off cooldown
  if ((inputMask & INPUT_BITS.ACTION) && ent.strikeCooldown <= 0) {
    ent.strikeCooldown = SHOWDOWN_CONSTANTS.STRIKE_COOLDOWN;
    ent.strikeFlash = 10;
    const dx = mag > 0 ? ax / mag : (ent.side === 'left' ? 1 : ent.side === 'right' ? -1 : 0);
    const dy = mag > 0 ? ay / mag : (ent.side === 'top' ? 1 : ent.side === 'bottom' ? -1 : 0);
    ent.vx += dx * SHOWDOWN_CONSTANTS.STRIKE_BOOST * speedMult;
    ent.vy += dy * SHOWDOWN_CONSTANTS.STRIKE_BOOST * speedMult;
  }

  ent.vx *= mods.turbo ? 0.89 : SHOWDOWN_CONSTANTS.PADDLE_FRICTION;
  ent.vy *= mods.turbo ? 0.89 : SHOWDOWN_CONSTANTS.PADDLE_FRICTION;

  // Enforce paddle speed cap and clamp within court boundaries
  const spd = Math.hypot(ent.vx, ent.vy);
  const baseCap = SHOWDOWN_CONSTANTS.PADDLE_MAX_SPEED * speedMult;
  const cap = ent.strikeFlash > 0 ? baseCap * 1.55 : baseCap;
  if (spd > cap) {
    ent.vx = (ent.vx / spd) * cap;
    ent.vy = (ent.vy / spd) * cap;
  }

  ent.x = Math.max(ent.zone.minX, Math.min(ent.zone.maxX, ent.x + ent.vx));
  ent.y = Math.max(ent.zone.minY, Math.min(ent.zone.maxY, ent.y + ent.vy));
}

// Re-center the puck and launch toward serveDirX after a goal reset
function resetPuck(state, serveDirX = 1) {
  state.puck.x = ARENA_CENTER_X;
  state.puck.y = ARENA_CENTER_Y;
  const angle = (((state.tick * 137) % 100) / 100) * 1.1 - 0.55;
  const spd = state.mods.turbo ? 4.8 : 3.5;
  state.puck.vx = Math.cos(angle) * spd * serveDirX;
  state.puck.vy = Math.sin(angle) * spd;
  state.puck.lastTouchedBy = null;
}

// Advance full Arena Showdown simulation by 1 fixed tick (60 Hz)
export function stepShowdownWorld(state, inputsBySlot = {}) {
  const events = [];
  if (state.winner) return events;
  state.tick++;

  // Update each player's paddle kinematics
  for (const slot of state.slots) {
    stepShowdownEntity(state.entities[slot], inputsBySlot[slot]?.mask || 0, state.mods);
  }

  // Pause puck motion briefly after each scored goal
  if (state.resetTimer > 0) {
    state.resetTimer--;
    if (state.resetTimer === 0) {
      resetPuck(state, state.tick % 2 === 0 ? 1 : -1);
    }
    return events;
  }

  const puck = state.puck;
  const puckMaxSpeed = state.mods.turbo ? SHOWDOWN_CONSTANTS.PUCK_MAX_SPEED * 1.3 : SHOWDOWN_CONSTANTS.PUCK_MAX_SPEED;
  const puckFriction = state.mods.turbo ? SHOWDOWN_CONSTANTS.PUCK_FRICTION_AIR : SHOWDOWN_CONSTANTS.PUCK_FRICTION;

  puck.x += puck.vx;
  puck.y += puck.vy;
  puck.vx *= puckFriction;
  puck.vy *= puckFriction;

  // Optional Pinball Bumpers
  if (state.mods.pinball) {
    for (const b of PINBALL_BUMPERS) {
      const dx = puck.x - b.x;
      const dy = puck.y - b.y;
      const dist = Math.hypot(dx, dy);
      const minDist = b.r + puck.radius;
      if (dist < minDist) {
        const nx = dist > 0.001 ? dx / dist : 1;
        const ny = dist > 0.001 ? dy / dist : 0;
        puck.x = b.x + nx * (minDist + 1.5);
        puck.y = b.y + ny * (minDist + 1.5);
        const speed = Math.min(puckMaxSpeed, Math.max(7.5, Math.hypot(puck.vx, puck.vy) * 1.2));
        puck.vx = nx * speed;
        puck.vy = ny * speed;
        puck.dvdColorIdx = (puck.dvdColorIdx + 1) % 4;
        events.push({ kind: 'bounce', x: round2(puck.x), y: round2(puck.y) });
      }
    }
  }

  // Paddle-Puck collisions
  for (const slot of state.slots) {
    const p = state.entities[slot];
    const dx = puck.x - p.x;
    const dy = puck.y - p.y;
    const dist = Math.hypot(dx, dy);
    const minDist = p.radius + puck.radius;

    if (dist < minDist) {
      const nx = dist > 0.001 ? dx / dist : 1;
      const ny = dist > 0.001 ? dy / dist : 0;
      puck.x = p.x + nx * (minDist + 1);
      puck.y = p.y + ny * (minDist + 1);

      const relVx = puck.vx - p.vx;
      const relVy = puck.vy - p.vy;
      const sepVel = relVx * nx + relVy * ny;
      const powerMult = p.strikeFlash > 0 ? 1.45 : 1.05;

      if (sepVel < 0) {
        puck.vx -= 1.95 * sepVel * nx;
        puck.vy -= 1.95 * sepVel * ny;
      }
      puck.vx += p.vx * 0.65 * powerMult;
      puck.vy += p.vy * 0.65 * powerMult;

      const pSpd = Math.hypot(puck.vx, puck.vy);
      if (pSpd > puckMaxSpeed) {
        puck.vx = (puck.vx / pSpd) * puckMaxSpeed;
        puck.vy = (puck.vy / pSpd) * puckMaxSpeed;
      } else if (pSpd < 4.0) {
        puck.vx = nx * 4.5;
        puck.vy = ny * 4.5;
      }

      puck.lastTouchedBy = slot;
      puck.dvdColorIdx = (puck.dvdColorIdx + 1) % 4;
      events.push({ kind: 'bounce', x: round2(puck.x), y: round2(puck.y) });
    }
  }

  // Goal & wall checks
  const hasTop = state.slots.length >= 3;
  const hasBottom = state.slots.length >= 4;
  const inYGoal = Math.abs(puck.y - ARENA_CENTER_Y) < SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_Y;
  const inXGoal = Math.abs(puck.x - ARENA_CENTER_X) < SHOWDOWN_CONSTANTS.GOAL_HALF_SPAN_X;

  let concededSide = null;

  if (puck.x - puck.radius < 12) {
    if (inYGoal) {
      concededSide = 'left';
    } else {
      puck.x = 12 + puck.radius;
      puck.vx = Math.abs(puck.vx);
      puck.dvdColorIdx = (puck.dvdColorIdx + 1) % 4;
      events.push({ kind: 'wall', x: round2(puck.x), y: round2(puck.y) });
    }
  } else if (puck.x + puck.radius > ARENA_WIDTH - 12) {
    if (inYGoal) {
      concededSide = 'right';
    } else {
      puck.x = ARENA_WIDTH - 12 - puck.radius;
      puck.vx = -Math.abs(puck.vx);
      puck.dvdColorIdx = (puck.dvdColorIdx + 1) % 4;
      events.push({ kind: 'wall', x: round2(puck.x), y: round2(puck.y) });
    }
  }

  if (puck.y - puck.radius < 12) {
    if (hasTop && inXGoal) {
      concededSide = 'top';
    } else {
      puck.y = 12 + puck.radius;
      puck.vy = Math.abs(puck.vy);
      puck.dvdColorIdx = (puck.dvdColorIdx + 1) % 4;
      events.push({ kind: 'wall', x: round2(puck.x), y: round2(puck.y) });
    }
  } else if (puck.y + puck.radius > ARENA_HEIGHT - 12) {
    if (hasBottom && inXGoal) {
      concededSide = 'bottom';
    } else {
      puck.y = ARENA_HEIGHT - 12 - puck.radius;
      puck.vy = -Math.abs(puck.vy);
      puck.dvdColorIdx = (puck.dvdColorIdx + 1) % 4;
      events.push({ kind: 'wall', x: round2(puck.x), y: round2(puck.y) });
    }
  }

  // Attribute scored goal to opponent and trigger round reset or match win
  if (concededSide) {
    const defenderSlot = state.slots.find((s) => state.entities[s].side === concededSide);
    let scorer = puck.lastTouchedBy;
    if (!scorer || scorer === defenderSlot) {
      if (state.slots.length === 2) {
        scorer = state.slots.find((s) => s !== defenderSlot);
      }
    }

    if (scorer && state.scores[scorer] !== undefined) {
      state.scores[scorer]++;
    } else {
      for (const s of state.slots) {
        if (s !== defenderSlot) state.scores[s]++;
      }
    }

    events.push({
      kind: 'goal',
      scorer: scorer || null,
      conceded: defenderSlot,
      x: round2(puck.x),
      y: round2(puck.y)
    });

    const topWinner = state.slots.find((s) => state.scores[s] >= SHOWDOWN_CONSTANTS.WIN_SCORE);
    if (topWinner) {
      state.winner = topWinner;
      events.push({ kind: 'matchWin', winner: topWinner, scores: { ...state.scores } });
    } else {
      state.resetTimer = SHOWDOWN_CONSTANTS.GOAL_RESET_TICKS;
      puck.x = ARENA_CENTER_X;
      puck.y = ARENA_CENTER_Y;
      puck.vx = 0;
      puck.vy = 0;
    }
  }

  return events;
}

// Serialize paddle states, puck state, and scoreboard for 60 Hz snapshots
export function serializeShowdownSnapshot(state) {
  const entities = state.slots.map((slot) => {
    const e = state.entities[slot];
    return {
      id: slot,
      side: e.side,
      x: round2(e.x),
      y: round2(e.y),
      vx: round3(e.vx),
      vy: round3(e.vy),
      r: e.radius,
      sf: e.strikeFlash,
      sc: e.strikeCooldown
    };
  });

  return {
    entities,
    arena: {
      gameKey: 'showdown',
      puck: {
        x: round2(state.puck.x),
        y: round2(state.puck.y),
        vx: round3(state.puck.vx),
        vy: round3(state.puck.vy),
        r: state.puck.radius,
        dc: state.puck.dvdColorIdx
      },
      scores: state.scores,
      winner: state.winner
    }
  };
}
