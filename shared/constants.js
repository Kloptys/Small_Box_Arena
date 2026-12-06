// Authors: Emre Eken (Owner), Çağan Kırmızı (Support), Mert Cimbar (Support)
/**
 * Small-Box Arena // Shared Engine & Network Constants
 * Shared identically between the Node.js Authoritative Server and Browser Clients.
 */

export const PROTOCOL_VERSION = 1;

// Fixed 60 Hz Authoritative Simulation Loop
export const TICK_RATE = 60;
export const TICK_DT_MS = 1000 / TICK_RATE;
export const TICK_DT_SEC = 1 / TICK_RATE;

// Arena Virtual Canvas Dimensions
export const ARENA_WIDTH = 800;
export const ARENA_HEIGHT = 500;
export const ARENA_CENTER_X = ARENA_WIDTH / 2;
export const ARENA_CENTER_Y = ARENA_HEIGHT / 2;

// Player Color Slots & Max Lobby Size (4 playable colors + spectators)
export const PLAYER_SLOTS = ['p1', 'p2', 'p3', 'p4'];
export const SPECTATOR_ROLE = 'spectator';
export const MAX_LOBBY_MEMBERS = 8;

// Clean Primary Color Palette (with light/dark shades — no harsh neon)
export const PLAYER_COLORS = {
  p1: '#3b82f6', // Blue
  p2: '#ef4444', // Red
  p3: '#eab308', // Yellow
  p4: '#22c55e'  // Green
};

export const PLAYER_COLORS_LIGHT = {
  p1: '#93c5fd',
  p2: '#fca5a5',
  p3: '#fde047',
  p4: '#86efac'
};

export const PLAYER_COLORS_DARK = {
  p1: '#1d4ed8',
  p2: '#b91c1c',
  p3: '#a16207',
  p4: '#15803d'
};

export const PLAYER_NAMES = {
  p1: 'Blue',
  p2: 'Red',
  p3: 'Yellow',
  p4: 'Green'
};

// Compact Input Bitmask Flags
export const INPUT_BITS = {
  UP: 1 << 0,     // 1
  DOWN: 1 << 1,   // 2
  LEFT: 1 << 2,   // 4
  RIGHT: 1 << 3,  // 8
  ACTION: 1 << 4  // 16
};

// [Contributor: Çağan Kırmızı] Redundant inputs per packet & client prediction / reconciliation thresholds
// Redundant unacknowledged inputs per CLIENT_INPUT packet
export const REDUNDANT_INPUT_COUNT = 6;

// Client-Side Prediction & Server Reconciliation Parameters
export const PREDICTION_BUFFER_SIZE = 128;
export const RECONCILE_SNAP_THRESHOLD = 2.5;
export const RECONCILE_SMOOTH_FACTOR = 0.35;

// [Contributor: Mert Cimbar] Remote entity Hermite interpolation window bounds
// Remote Entity Interpolation Parameters (50-100 ms window)
export const INTERP_DELAY_MS = 75;
export const INTERP_MIN_MS = 50;
export const INTERP_MAX_MS = 100;
export const SNAPSHOT_BUFFER_SIZE = 60;

// [Contributor: Çağan Kırmızı] Server state-rewind history bounds for lag compensation
// Server-Side Lag Compensation / State Rewind Parameters (200-250 ms history)
export const LAG_COMP_MAX_REWIND_MS = 250;
export const LAG_COMP_HISTORY_TICKS = 20;

// Ping / Diagnostics Interval
export const PING_INTERVAL_MS = 500;

// Online authoritative game catalog defining player limits and lobby metadata
// Unified Game Catalog (All Online Authoritative, Auto Player Count + Spectator Support)
export const GAMES_CATALOG = {
  bumpers: {
    key: 'bumpers',
    title: 'Sumo Bumpers',
    minPlayers: 2,
    maxPlayers: 4,
    accent: 'blue',
    description: 'Push rivals out of the shrinking arena ring using momentum and boost surges. Last bumper in the ring wins the round.'
  },
  symmetryclash: {
    key: 'symmetryclash',
    title: 'Symmetry Clash',
    minPlayers: 2,
    maxPlayers: 4,
    accent: 'yellow',
    description: 'Orbit around a shrinking hexagonal arena, fire rapid energy bolts across the center, and knock opponents off the edge.'
  },
  showdown: {
    key: 'showdown',
    title: 'Arena Showdown',
    minPlayers: 2,
    maxPlayers: 2,
    accent: 'red',
    description: 'Fast-paced 2-player air hockey battle. Defend your goal zone, trigger power strikes, and smash the energy puck past your rival.'
  }
};
