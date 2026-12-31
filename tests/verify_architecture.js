// Authors: Çağan Kırmızı, Emre Eken, Berke Arslan, Mert Cimbar, Selin Koç, Furkan Çelik
/**
 * Small-Box Arena // Automated End-to-End Architecture & Protocol Verification Suite
 * Validates:
 *  1. Shared Deterministic Physics, Monotonic Prediction Seq, Reconciliation & Stale WebRTC Snapshot Guard
 *  2. Remote Entity Interpolation (50-100 ms Hermite ring buffer)
 *  3. Real BumpersSession Dash Ordering, Hold-Key Anti-Cheat & Symmetry Clash Hitbox/Draw Verification
 *  4. Live WebSocket (TCP) Site: JOIN_ROOM -> ROOM_STATE -> 60 Hz CLIENT_INPUT / SERVER_SNAPSHOT / PING-PONG
 *  5. Live WebRTC DataChannel (UDP Unordered/Unreliable) Site: SDP/ICE Signaling + UDP Game Traffic
 *  6. Lobby Color Selection, Host-Only Start & Spectator Overflow Unlock
 *  7. Regression Suite: Round/Restart Monotonic Input Control, Mid-Match Spectator matchId Stability,
 *     Crash-Proof Input/Prototype Validation, Oversized Payload Protection & GameLoop Clock-Drift Immunity
 *  8. Round-End Snap Counting, Stale Match Snapshot Guard & Symmetry Clash Lag Compensation
 */

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import WebSocket from 'ws';
import { INPUT_BITS } from '../shared/constants.js';
import {
  buildActionEventPacket,
  buildClientInputPacket,
  buildJoinRoomPacket,
  buildPingPacket,
  buildRtcSignalPacket,
  PACKET_TYPES
} from '../shared/protocol.js';
import {
  createBumperEntity,
  createBumpersState,
  stepBumperEntity,
  stepBumpersWorld
} from '../shared/physics/bumpersPhysics.js';
import {
  createSymmetryState,
  stepSymmetryWorld
} from '../shared/physics/symmetryPhysics.js';
import { BumpersSession } from '../server/sessions/bumpersSession.js';
import { SymmetrySession } from '../server/sessions/symmetrySession.js';
import { ArcadeSession } from '../server/sessions/arcadeSession.js';
import { AuthoritativeGameLoop } from '../server/gameLoop.js';
import { MAX_WS_PAYLOAD_BYTES } from '../server/transports/transportInterface.js';
import { createSmallBoxServer } from '../server/index.js';
import { ClientPredictor } from '../public/js/net/predictor.js';
import { EntityInterpolator } from '../public/js/net/interpolator.js';
import { diagnostics } from '../public/js/net/diagnostics.js';
import { TransportClient } from '../public/js/net/transportClient.js';
import SumoBumpersClient from '../public/js/games/sumoBumpersClient.js';
import SymmetryClashClient from '../public/js/games/symmetryClashClient.js';

const require = createRequire(import.meta.url);

// Pause helper for async network handshake and timing checks
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Lightweight mock 2D canvas element for headless Node tests
function createMockCanvas() {
  return {
    style: {},
    getContext: () => ({}),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 500 }),
    addEventListener: () => {},
    removeEventListener: () => {}
  };
}

// Lightweight mock input controller returning idle bitmasks
function createMockInput() {
  return {
    lastInputEventPerfMs: 0,
    sampleOnlineMask: () => 0
  };
}

// [Author: Çağan Kırmızı] Test [1/8]: Client prediction, rollback-replay, monotonic seq & stale UDP guard
async function testPredictionReconciliationAndStaleSnapshots() {
  console.log('▶ [1/8] Testing Deterministic Prediction, Monotonic Seq & Stale WebRTC Snapshot Guard...');
  diagnostics.resetSessionMetrics();

  const sharedSeq = {
    value: 0,
    next() {
      return ++this.value;
    }
  };

  const serverState = createBumpersState(['p1', 'p2'], {});
  const clientLocal = createBumperEntity('p1', serverState.entities.p1.x, serverState.entities.p1.y, {});
  const predictor = new ClientPredictor(sharedSeq);

  // Predict 10 ticks moving right + up
  const mask = INPUT_BITS.RIGHT | INPUT_BITS.UP;
  for (let i = 0; i < 10; i++) {
    predictor.recordAndPredict(clientLocal, mask, 0, (ent, m, _a, t) =>
      stepBumperEntity(ent, m, {}, t, null)
    );
  }
  assert.equal(predictor.seq, 10);

  // Server processes first 6 ticks identically
  for (let i = 0; i < 6; i++) {
    stepBumpersWorld(serverState, { p1: { mask }, p2: { mask: 0 } });
  }

  const authSnapAt6 = {
    id: 'p1',
    x: serverState.entities.p1.x,
    y: serverState.entities.p1.y,
    vx: serverState.entities.p1.vx,
    vy: serverState.entities.p1.vy,
    r: serverState.entities.p1.radius,
    bg: serverState.entities.p1.boostGauge,
    bs: 0,
    bt: 0,
    sh: 0,
    el: 0
  };

  const preReconcileX = clientLocal.x;
  predictor.reconcile(
    clientLocal,
    authSnapAt6,
    6,
    (dst, src) => {
      dst.x = src.x;
      dst.y = src.y;
      dst.vx = src.vx;
      dst.vy = src.vy;
    },
    (ent, m, _a, t) => stepBumperEntity(ent, m, {}, t, null)
  );

  assert.ok(Math.abs(clientLocal.x - preReconcileX) < 0.05, 'Deterministic replay should match prediction');
  assert.equal(diagnostics.totalSnaps, 0, 'No snap should occur when prediction matches server');

  // Verify reset() clears unacked history WITHOUT resetting monotonic seq
  predictor.reset();
  assert.equal(predictor.history.length, 0, 'reset() must clear prediction history');
  const postReset = predictor.recordAndPredict(clientLocal, mask, 0, (ent, m, _a, t) =>
    stepBumperEntity(ent, m, {}, t, null)
  );
  assert.equal(postReset.seq, 11, 'seq MUST remain strictly monotonic after predictor.reset()');

  // Re-test external knockback snap counter with fresh predictor
  const predictor2 = new ClientPredictor(sharedSeq);
  const local2 = createBumperEntity('p1', serverState.entities.p1.x, serverState.entities.p1.y, {});
  const r1 = predictor2.recordAndPredict(local2, mask, 0, (ent, m, _a, t) =>
    stepBumperEntity(ent, m, {}, t, null)
  );
  assert.equal(r1.seq, 12, 'New ClientPredictor sharing seqCounter must continue monotonically');

  authSnapAt6.x -= 25;
  predictor2.reconcile(
    local2,
    authSnapAt6,
    r1.seq,
    (dst, src) => {
      dst.x = src.x;
      dst.y = src.y;
      dst.vx = src.vx;
      dst.vy = src.vy;
    },
    (ent, m, _a, t) => stepBumperEntity(ent, m, {}, t, null)
  );
  assert.equal(diagnostics.totalSnaps, 1, 'External collision impulse must increment reconciliation snap counter');

  // Verify out-of-order stale WebRTC snapshots do NOT roll back local state or inflate snaps/min
  diagnostics.resetSessionMetrics();
  const bumperClient = new SumoBumpersClient(createMockCanvas(), createMockInput(), () => {}, {
    localSlot: 'p1',
    activeSlots: ['p1', 'p2'],
    seqCounter: sharedSeq
  });

  bumperClient.onServerSnapshot({
    tick: 50,
    serverTime: 1000,
    ack: { p1: 12 },
    entities: [
      { id: 'p1', x: 350, y: 250, vx: 4, vy: 0, r: 22, bg: 100, bs: 0, bt: 0, sh: 0, el: 0 },
      { id: 'p2', x: 540, y: 250, vx: 0, vy: 0, r: 22, bg: 100, bs: 0, bt: 0, sh: 0, el: 0 }
    ],
    arena: { ringRadius: 230, scores: { p1: 0, p2: 0 } },
    events: []
  });
  const xAtTick50 = bumperClient.localEntity.x;
  const snapsAtTick50 = diagnostics.totalSnaps;

  // Now deliver a stale reordered UDP snapshot from tick 47 (far behind p1)
  bumperClient.onServerSnapshot({
    tick: 47,
    serverTime: 950,
    ack: { p1: 9 },
    entities: [
      { id: 'p1', x: 260, y: 250, vx: 0, vy: 0, r: 22, bg: 100, bs: 0, bt: 0, sh: 0, el: 0 },
      { id: 'p2', x: 535, y: 250, vx: 0, vy: 0, r: 22, bg: 100, bs: 0, bt: 0, sh: 0, el: 0 }
    ],
    arena: { ringRadius: 230, scores: { p1: 0, p2: 0 } },
    events: []
  });

  assert.equal(bumperClient.lastAuthTick, 50, 'lastAuthTick must NOT move backwards on stale snapshot');
  assert.equal(bumperClient.localEntity.x, xAtTick50, 'Stale UDP snapshot must NOT move localEntity backwards');
  assert.equal(diagnostics.totalSnaps, snapsAtTick50, 'Stale UDP snapshot must NOT inflate snaps/min');
  assert.equal(
    bumperClient.interpolator.buffer.length,
    2,
    'Mildly reordered UDP snapshot should still populate interpolation history cleanly'
  );

  // Verify diagnostics.observeSnapshotTime also ignores older ticks
  diagnostics.observeSnapshotTime(1000, 50);
  diagnostics.observeSnapshotTime(950, 47);
  assert.equal(diagnostics.serverTick, 50, 'diagnostics.serverTick must stay monotonic');

  console.log('  ✔ Monotonic prediction seq, rollback-replay & stale WebRTC snapshot guard verified.');
}

// [Author: Mert Cimbar] Test [2/8]: Cubic Hermite interpolation over 50-100 ms buffer
async function testEntityInterpolation() {
  console.log('▶ [2/8] Testing 50-100 ms Hermite Entity Interpolation...');
  const interp = new EntityInterpolator(75);
  interp.pushSnapshot({
    tick: 10,
    serverTime: 1000,
    entities: [{ id: 'p2', x: 100, y: 200, vx: 5, vy: 0 }]
  });
  interp.pushSnapshot({
    tick: 16,
    serverTime: 1100,
    entities: [{ id: 'p2', x: 130, y: 200, vx: 5, vy: 0 }]
  });

  // estimatedServerNow = 1125 => viewTime = 1050 (halfway between 1000 and 1100)
  const sample = interp.sample(1125, 'p1');
  assert.equal(sample.viewTime, 1050);
  assert.ok(sample.entitiesBySlot.p2.x > 110 && sample.entitiesBySlot.p2.x < 120);
  console.log('  ✔ Hermite remote entity interpolation verified.');
}

// [Authors: Çağan Kırmızı (Dash Sync & Anti-Cheat), Selin Koç (Symmetry Hitbox & Draw)] Test [3/8]
async function testBumpersDashAntiCheatAndSymmetryClash() {
  console.log('▶ [3/8] Testing Real BumpersSession Dash Ordering, Hold-Key Anti-Cheat & Symmetry Clash...');

  // A) Real BumpersSession Dash: ACTION_EVENT arrives BEFORE matching CLIENT_INPUT (worst-case race!)
  const session = new BumpersSession(['p1', 'p2'], {});
  session.state.entities.p1.x = 260;
  session.state.entities.p1.y = 250;
  session.state.entities.p2.x = 310;
  session.state.entities.p2.y = 250;

  // Step ticks 1..6 to populate LagCompensator history while P2 is directly in front of P1
  for (let t = 1; t <= 6; t++) {
    session.step(t * 16.6667);
  }
  const viewTimeWhenInFront = 6 * 16.6667; // ~100 ms

  // By t = 250 ms (150 ms latency later), P2 moved far away (y = 390) out of direct collision range
  session.state.entities.p2.x = 310;
  session.state.entities.p2.y = 390;
  for (let t = 7; t <= 14; t++) {
    session.step(t * 16.6667);
  }

  // Send ACTION_EVENT FIRST (simulating race where ACTION_EVENT arrives before CLIENT_INPUT seq=20)
  const dashSeq = 20;
  session.handleActionEvent(
    'p1',
    buildActionEventPacket({
      action: 'dash',
      seq: dashSeq,
      targetId: 'p2',
      viewTime: viewTimeWhenInFront,
      dirX: 1,
      dirY: 0
    }),
    15 * 16.6667
  );

  // Tick 15 runs BEFORE seq=20 arrives -> dash event MUST wait, energy untouched, no bogus impulse
  session.step(15 * 16.6667);
  assert.equal(session.lagCompensator.stats.acceptedHits, 0, 'ACTION_EVENT must wait for matching seq CLIENT_INPUT');
  assert.equal(session.state.entities.p1.boostGauge, 100, 'Energy must NOT be deducted prematurely');

  // Now CLIENT_INPUT seq=20 arrives with RIGHT | ACTION
  session.enqueueClientInput(
    'p1',
    buildClientInputPacket(dashSeq, 16, 16 * 16.6667, [
      { seq: dashSeq, tick: 16, mask: INPUT_BITS.RIGHT | INPUT_BITS.ACTION, aim: 0 }
    ])
  );
  const dashSnap = session.step(16 * 16.6667);

  // Verify authoritative dash physics AND lag-compensated target impulse both fired cleanly ONCE
  assert.equal(dashSnap.ack.p1, dashSeq);
  assert.ok(
    session.state.entities.p1.boostGauge > 60 && session.state.entities.p1.boostGauge < 70,
    `Boost energy must be spent ONCE (~65 remaining), got ${session.state.entities.p1.boostGauge}`
  );
  assert.ok(
    session.state.entities.p1.vx > 4.0,
    `Attacker must receive real forward boost velocity (got vx=${session.state.entities.p1.vx})`
  );
  assert.equal(session.lagCompensator.stats.acceptedHits, 1, 'Lag-compensated dash hit must be accepted once');
  assert.ok(
    session.state.entities.p2.vx > 5.0,
    `Rewound target must receive authoritative knockback velocity (got vx=${session.state.entities.p2.vx})`
  );
  assert.ok(
    dashSnap.events.some((e) => e.kind === 'lagCompDashHit'),
    'Snapshot must emit lagCompDashHit event'
  );

  // Anti-cheat check: malicious client holds ACTION=1 across 22 ticks without releasing (no new boost spent)
  // and fires a second forged ACTION_EVENT after cooldown expires -> MUST BE REJECTED!
  session.state.entities.p2.vx = 0;
  session.state.entities.p2.vy = 0;
  for (let i = 1; i <= 22; i++) {
    const s = dashSeq + i;
    session.enqueueClientInput(
      'p1',
      buildClientInputPacket(s, 16 + i, (16 + i) * 16.6667, [
        { seq: s, tick: 16 + i, mask: INPUT_BITS.RIGHT | INPUT_BITS.ACTION, aim: 0 }
      ])
    );
    session.step((16 + i) * 16.6667);
  }
  const gaugeBeforeCheat = session.state.entities.p1.boostGauge;
  session.handleActionEvent(
    'p1',
    buildActionEventPacket({
      action: 'dash',
      seq: dashSeq + 22,
      targetId: 'p2',
      viewTime: viewTimeWhenInFront,
      dirX: 1,
      dirY: 0
    }),
    39 * 16.6667
  );
  session.step(39 * 16.6667);
  assert.equal(
    session.lagCompensator.stats.acceptedHits,
    1,
    'Holding dash key without paying boost energy must NEVER grant extra lag-comp hits'
  );
  assert.ok(session.lagCompensator.stats.rejectedHits >= 1, 'Forged hold-key dash must be rejected');
  assert.ok(
    Math.abs(session.state.entities.p2.vx) < 0.01,
    'Rejected forged dash must NOT impart velocity to target'
  );
  assert.ok(
    session.state.entities.p1.boostGauge >= gaugeBeforeCheat,
    'Rejected forged dash must NOT deduct energy silently'
  );

  // B) Symmetry Clash Live-Hitbox Kill + Fast Knockback Animation + Dodge/Miss + Draw Banner
  const symHit = createSymmetryState(['p1', 'p2', 'p3'], {});
  const aimAtP2 = Math.atan2(
    symHit.entities.p2.y - symHit.entities.p1.y,
    symHit.entities.p2.x - symHit.entities.p1.x
  );
  const fireEvs = stepSymmetryWorld(symHit, { p1: { mask: INPUT_BITS.ACTION, aim: aimAtP2 } });
  assert.equal(symHit.projectiles.length, 1, 'Bolt must spawn and fly');
  assert.equal(fireEvs.some((e) => e.kind === 'projectileHit'), false, 'Must NOT hit instantly on click');
  assert.equal(symHit.entities.p2.dead, false, 'Target must stay alive while bolt is flying');

  // Step ticks until bolt impact triggers knockback and subsequent elimination
  let hitTick = -1;
  let deathTick = -1;
  for (let t = 1; t <= 60; t++) {
    const evs = stepSymmetryWorld(symHit, {});
    if (hitTick === -1 && evs.some((e) => e.kind === 'projectileHit')) {
      hitTick = t;
      assert.equal(symHit.entities.p2.dyingTimer, 6, 'Hit must start 6-tick (~100ms) knockback animation');
      assert.equal(symHit.entities.p2.dead, false, 'Target should play knockback animation before dying');
    }
    if (deathTick === -1 && evs.some((e) => e.kind === 'eliminated' && e.slot === 'p2')) {
      deathTick = t;
      break;
    }
  }
  assert.ok(hitTick > 10, `Bolt must fly across arena before hitting (hit at tick ${hitTick})`);
  assert.equal(deathTick - hitTick, 6, 'Target must die right after the 6-tick (~100ms) outward knockback');
  assert.equal(symHit.entities.p2.dead, true, 'Target must be dead after animation finishes');
  assert.equal(symHit.entities.p2.lives, 2, 'Target lives must decrement from 3 to 2');
  assert.ok(symHit.entities.p2.offset >= 40, 'Target must visibly recoil outward during death animation');

  // Case 2: Target moves away while bolt is flying -> bolt crosses OLD position and MUST MISS!
  const symDodge = createSymmetryState(['p1', 'p2', 'p3'], {});
  const oldP2X = symDodge.entities.p2.x;
  const oldP2Y = symDodge.entities.p2.y;
  const aimAtOldP2 = Math.atan2(oldP2Y - symDodge.entities.p1.y, oldP2X - symDodge.entities.p1.x);
  stepSymmetryWorld(symDodge, { p1: { mask: INPUT_BITS.ACTION, aim: aimAtOldP2 } });

  // Advance world while target orbits away to verify projectile misses old spot
  let boltPassedOldPos = false;
  let phantomHit = false;
  for (let t = 1; t <= 60; t++) {
    const evs = stepSymmetryWorld(symDodge, { p2: { mask: INPUT_BITS.RIGHT } });
    if (evs.some((e) => e.kind === 'projectileHit' || e.kind === 'eliminated')) {
      phantomHit = true;
    }
    for (const pr of symDodge.projectiles) {
      if (Math.hypot(pr.x - oldP2X, pr.y - oldP2Y) < 18) {
        boltPassedOldPos = true;
      }
    }
  }
  assert.equal(boltPassedOldPos, true, 'Bolt must physically travel through P2 old position');
  assert.equal(phantomHit, false, 'Bolt must NEVER hit P2 at old position after P2 moved away');
  assert.equal(symDodge.entities.p2.dead, false, 'Dodging player must stay alive');
  assert.equal(symDodge.entities.p2.lives, 3, 'Dodging player must keep all 3 lives');

  // Case 3: Symmetry Clash draw must pass 'draw' directly (never map to 'p1' / "Blue Wins!")
  const prevWindow = globalThis.window;
  globalThis.window = { addEventListener: () => {}, removeEventListener: () => {} };
  try {
    let reportedWinner = null;
    const symClient = new SymmetryClashClient(
      createMockCanvas(),
      createMockInput(),
      (winner) => {
        reportedWinner = winner;
      },
      { localSlot: 'p1', activeSlots: ['p1', 'p2'] }
    );
    symClient.onServerSnapshot({
      tick: 120,
      serverTime: 2000,
      ack: { p1: 1 },
      entities: [],
      arena: { gameKey: 'symmetryclash', platformR: 150, projectiles: [], scores: { p1: 0, p2: 0 }, winner: 'draw' },
      events: []
    });
    assert.equal(reportedWinner, 'draw', 'Symmetry Clash draw must report "draw", never "p1"');
    symClient.cleanup();
  } finally {
    globalThis.window = prevWindow;
  }

  console.log('  ✔ BumpersSession dash sync, hold-key anti-cheat, Symmetry hitbox/dodge & draw banner verified.');
}

// [Author: Berke Arslan] Test [4/8]: Live 60 Hz WebSocket (TCP) room & snapshot flow
async function testLiveWebSocketSite() {
  console.log('▶ [4/8] Testing Live WebSocket (TCP) Authoritative Site at 60 Hz...');
  const server = createSmallBoxServer({ transportMode: 'ws', port: 0 });
  const port = await server.start();

  try {
    const ws1 = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const ws2 = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await Promise.all([
      new Promise((r) => ws1.once('open', r)),
      new Promise((r) => ws2.once('open', r))
    ]);

    const p1RoomStatePromise = new Promise((resolve) => {
      ws1.once('message', (raw) => resolve(JSON.parse(raw.toString())));
    });
    ws1.send(JSON.stringify(buildJoinRoomPacket('', true)));
    const p1State = await p1RoomStatePromise;
    assert.equal(p1State.type, PACKET_TYPES.ROOM_STATE);
    assert.equal(p1State.slot, 'p1');
    assert.equal(p1State.offer, undefined, 'WebSocket site ROOM_STATE must NOT include WebRTC offer');

    const p2RoomStatePromise = new Promise((resolve) => {
      ws2.once('message', (raw) => resolve(JSON.parse(raw.toString())));
    });
    ws2.send(JSON.stringify(buildJoinRoomPacket(p1State.roomCode, false)));
    const p2State = await p2RoomStatePromise;
    assert.equal(p2State.slot, 'p2');

    let snapshotsReceived = 0;
    let pongReceived = false;
    let lastAckP1 = 0;

    ws1.on('message', (raw) => {
      const pkt = JSON.parse(raw.toString());
      if (pkt.type === PACKET_TYPES.SERVER_SNAPSHOT) {
        snapshotsReceived++;
        lastAckP1 = pkt.ack?.p1 || 0;
      } else if (pkt.type === PACKET_TYPES.PONG) {
        pongReceived = true;
      }
    });

    // Start Sumo Bumpers match
    ws1.send(
      JSON.stringify({
        type: PACKET_TYPES.ROOM_ACTION,
        action: 'START_MATCH',
        gameKey: 'bumpers',
        mods: {}
      })
    );

    ws1.send(JSON.stringify(buildPingPacket(100.5)));
    ws1.send(
      JSON.stringify(
        buildClientInputPacket(1, 1, 100, [{ seq: 1, tick: 1, mask: INPUT_BITS.RIGHT, aim: 0 }])
      )
    );

    await sleep(350);

    assert.ok(pongReceived, 'PONG must be received on WS site');
    assert.ok(snapshotsReceived >= 15, `Expected ~20 snapshots in 350ms at 60Hz, got ${snapshotsReceived}`);
    assert.equal(lastAckP1, 1, 'SERVER_SNAPSHOT must acknowledge P1 input sequence number');

    ws1.close();
    ws2.close();
    console.log(`  ✔ WebSocket site verified (${snapshotsReceived} snapshots in 350ms, ack=${lastAckP1}).`);
  } finally {
    await server.stop();
  }
}

// [Author: Berke Arslan] Connect a headless node-datachannel peer over WS signaling
async function connectWebRtcPeerClient(port, joinPacket, PeerConnection) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((r) => ws.once('open', r));

  const pc = new PeerConnection('test-client', {
    iceServers: ['stun:stun.l.google.com:19302']
  });

  let dc = null;
  let roomState = null;
  const snapshots = [];
  let pongCount = 0;

  const dcOpenPromise = new Promise((resolve) => {
    pc.onDataChannel((channel) => {
      dc = channel;
      dc.onOpen(() => resolve());
      dc.onMessage((msg) => {
        const pkt = JSON.parse(typeof msg === 'string' ? msg : Buffer.from(msg).toString('utf8'));
        if (pkt.type === PACKET_TYPES.SERVER_SNAPSHOT) {
          snapshots.push(pkt);
        } else if (pkt.type === PACKET_TYPES.PONG) {
          pongCount++;
        }
      });
    });
  });

  pc.onLocalDescription((sdp, type) => {
    if (type === 'answer') {
      ws.send(JSON.stringify(buildRtcSignalPacket({ answer: { type: 'answer', sdp } })));
    }
  });

  pc.onLocalCandidate((candidate, mid) => {
    ws.send(JSON.stringify(buildRtcSignalPacket({ ice: { candidate, sdpMid: mid || '0' } })));
  });

  const roomReadyPromise = new Promise((resolve) => {
    ws.on('message', (raw) => {
      const pkt = JSON.parse(raw.toString());
      if (pkt.type === PACKET_TYPES.ROOM_STATE) {
        if (!roomState) {
          roomState = pkt;
          if (pkt.offer && pkt.offer.sdp) {
            pc.setRemoteDescription(pkt.offer.sdp, pkt.offer.type || 'offer');
          }
          resolve(pkt);
        }
      } else if (pkt.type === PACKET_TYPES.RTC_SIGNAL && pkt.ice) {
        pc.addRemoteCandidate(pkt.ice.candidate, pkt.ice.sdpMid || '0');
      }
    });
  });

  ws.send(JSON.stringify(joinPacket));
  await roomReadyPromise;
  await dcOpenPromise;

  return {
    ws,
    pc,
    get dc() {
      return dc;
    },
    roomState,
    snapshots,
    get pongCount() {
      return pongCount;
    },
    close() {
      try {
        if (dc) dc.close();
        pc.close();
        ws.close();
      } catch {
        // ignore
      }
    }
  };
}

// [Author: Berke Arslan] Test [5/8]: Live 60 Hz WebRTC UDP DataChannel handshake & traffic
async function testLiveWebRtcSite() {
  console.log('▶ [5/8] Testing Live WebRTC DataChannel (UDP Unordered/Unreliable) Site at 60 Hz...');
  let PeerConnection;
  try {
    const ndc = require('node-datachannel');
    PeerConnection = ndc.PeerConnection || ndc.default?.PeerConnection;
  } catch (err) {
    if (String(err.message).includes('Uygulama Denetimi') || String(err.message).includes('Application Control')) {
      console.log('  ⚠ Skipped native C++ addon test due to Windows Smart App Control policy on unsigned .node binary.');
      return;
    }
    throw err;
  }
  const server = createSmallBoxServer({ transportMode: 'webrtc', port: 0 });
  const port = await server.start();

  try {
    const c1 = await connectWebRtcPeerClient(port, buildJoinRoomPacket('', true), PeerConnection);
    assert.ok(c1.roomState.offer?.sdp, 'WebRTC site ROOM_STATE must include server SDP offer');
    const c2 = await connectWebRtcPeerClient(port, buildJoinRoomPacket(c1.roomState.roomCode, false), PeerConnection);

    // Start match over WS control plane
    c1.ws.send(
      JSON.stringify({
        type: PACKET_TYPES.ROOM_ACTION,
        action: 'START_MATCH',
        gameKey: 'bumpers',
        mods: {}
      })
    );

    // Send PING and CLIENT_INPUT strictly over UDP DataChannel
    c1.dc.sendMessage(JSON.stringify(buildPingPacket(250.25)));
    c1.dc.sendMessage(
      JSON.stringify(
        buildClientInputPacket(7, 7, 250, [{ seq: 7, tick: 7, mask: INPUT_BITS.LEFT, aim: 0 }])
      )
    );

    await sleep(350);

    assert.ok(c1.pongCount >= 1, 'PONG must arrive over WebRTC UDP DataChannel');
    assert.ok(
      c1.snapshots.length >= 15,
      `Expected ~20 UDP snapshots in 350ms at 60Hz, got ${c1.snapshots.length}`
    );
    const latestSnap = c1.snapshots[c1.snapshots.length - 1];
    assert.equal(latestSnap.ack.p1, 7, 'UDP DataChannel snapshot must carry authoritative input ack');

    c1.close();
    c2.close();
    console.log(
      `  ✔ WebRTC UDP DataChannel site verified (${c1.snapshots.length} UDP datagrams in 350ms, ack=${latestSnap.ack.p1}).`
    );
  } finally {
    await server.stop();
  }
}

// Connect a lightweight WebSocket client with predicate packet waiter
async function connectTestWsClient(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((r) => ws.once('open', r));
  const inbox = [];
  ws.on('message', (raw) => inbox.push(JSON.parse(raw.toString())));
  // Poll buffered inbox until a packet matching pred arrives or timeout expires
  const waitFor = (pred, timeoutMs = 2000) =>
    new Promise((resolve, reject) => {
      const start = Date.now();
      const poll = () => {
        const idx = inbox.findIndex(pred);
        if (idx !== -1) return resolve(inbox.splice(idx, 1)[0]);
        if (Date.now() - start > timeoutMs) return reject(new Error('Timed out waiting for packet'));
        setTimeout(poll, 10);
      };
      poll();
    });
  return { ws, inbox, waitFor };
}

// [Authors: Emre Eken & Selin Koç] Test [6/8]: Lobby color claims, host lock & 2P spectator unlock
async function testLobbyColorSelectionHostLockAndSpectatorOverflow() {
  console.log('▶ [6/8] Testing Color Selection, Host-Only Start & 3-Player Spectator Unlock (2P Showdown)...');
  const server = createSmallBoxServer({ transportMode: 'ws', port: 0 });
  const port = await server.start();

  try {
    const c1 = await connectTestWsClient(port);
    const c2 = await connectTestWsClient(port);
    const c3 = await connectTestWsClient(port);

    // Host creates lobby -> Blue (p1)
    c1.ws.send(JSON.stringify(buildJoinRoomPacket('', true)));
    const s1 = await c1.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE);
    assert.equal(s1.slot, 'p1');
    assert.equal(s1.isHost, true);

    // Guest 2 joins -> Red (p2)
    c2.ws.send(JSON.stringify(buildJoinRoomPacket(s1.roomCode, false)));
    const s2 = await c2.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE);
    assert.equal(s2.slot, 'p2');
    assert.equal(s2.isHost, false);

    // Guest 3 joins -> Yellow (p3)
    c3.ws.send(JSON.stringify(buildJoinRoomPacket(s1.roomCode, false)));
    const s3 = await c3.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE);
    assert.equal(s3.slot, 'p3');
    assert.equal(s3.isHost, false);

    // Non-host tries to start a match -> must be rejected with HOST_ONLY
    c2.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'START_MATCH', gameKey: 'bumpers' }));
    const errPkt = await c2.waitFor((p) => p.type === PACKET_TYPES.ERROR);
    assert.equal(errPkt.code, 'HOST_ONLY');

    // Guest 3 switches color from Yellow (p3) -> Green (p4) -> Spectator -> back to Yellow (p3)
    c3.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'CLAIM_ROLE', role: 'p4' }));
    const afterGreen = await c3.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE && p.slot === 'p4');
    assert.equal(afterGreen.slot, 'p4');

    c3.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'CLAIM_ROLE', role: 'spectator' }));
    const afterSpec = await c3.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE && p.slot === 'spectator');
    assert.equal(afterSpec.slot, 'spectator');

    c3.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'CLAIM_ROLE', role: 'p3' }));
    const afterYellow = await c3.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE && p.slot === 'p3');
    assert.equal(afterYellow.slot, 'p3');

    // Host tries to start 2-player Showdown while 3 players have colors -> must reject with TOO_MANY_PLAYERS
    c1.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'START_MATCH', gameKey: 'showdown' }));
    const tooManyErr = await c1.waitFor((p) => p.type === PACKET_TYPES.ERROR);
    assert.equal(tooManyErr.code, 'TOO_MANY_PLAYERS', '3 active players must be rejected for 2-player Showdown');

    // Guest 3 switches to Spectator -> now 2 active players, Showdown succeeds (with DVD + Pinball mods) and Guest 3 watches live!
    c3.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'CLAIM_ROLE', role: 'spectator' }));
    await c3.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE && p.slot === 'spectator');

    c1.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'START_MATCH', gameKey: 'showdown', mods: { turbo: true, dvd: true, pinball: true } }));
    const matchState3 = await c3.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE && p.activeGame === 'showdown');
    assert.deepEqual(matchState3.matchPlayers, ['p1', 'p2'], 'Showdown starts cleanly once 3rd player spectates');

    // Spectator (c3) must receive live 60 Hz snapshots of the 2-player Showdown match
    const snapForSpec = await c3.waitFor((p) => p.type === PACKET_TYPES.SERVER_SNAPSHOT);
    assert.equal(snapForSpec.arena.gameKey, 'showdown');
    assert.equal(snapForSpec.entities.length, 2);

    // Exit match, c3 reclaims Yellow, then test 3-player Symmetry Clash
    c1.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'EXIT_MATCH' }));
    await c3.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE && p.activeGame === null);
    c3.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'CLAIM_ROLE', role: 'p3' }));
    await c3.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE && p.slot === 'p3');

    c1.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'START_MATCH', gameKey: 'symmetryclash', mods: { turbo: true, chaos: true } }));
    const symSnap = await c1.waitFor((p) => p.type === PACKET_TYPES.SERVER_SNAPSHOT && p.arena.gameKey === 'symmetryclash');
    assert.equal(symSnap.entities.length, 3);

    c1.ws.close();
    c2.ws.close();
    c3.ws.close();
    console.log('  ✔ Color selection, host-only lock, 2P Showdown spectator unlock, and all 3 online games verified.');
  } finally {
    await server.stop();
  }
}

// [Author: Emre Eken] Test [7/8]: Monotonic seq/tick across restarts, clock drift & DoS resilience
async function testSessionLifecycleCrashProofingAndClockSync() {
  console.log('▶ [7/8] Testing Restart/RoundReset Input Control, Mid-Match matchId, Crash-Proofing & Clock Sync...');

  // 1) Verify monotonic tick preservation across restartMatch() in all 3 session classes
  const symSess = new SymmetrySession(['p1', 'p2'], {});
  for (let i = 0; i < 10; i++) symSess.step(i * 16.67);
  const symTickBefore = symSess.state.tick;
  symSess.restartMatch();
  const symSnapAfter = symSess.step(200);
  assert.ok(symSnapAfter.tick > symTickBefore, 'SymmetrySession tick must stay monotonic after restartMatch');

  // A restart after a long match must bring back the full-size arena
  for (let i = 0; i < 2000; i++) symSess.step(300 + i * 16.67);
  assert.ok(symSess.state.platformR < 150, 'Arena must shrink during a long match');
  symSess.restartMatch();
  assert.ok(symSess.step(40000).arena.platformR > 194, 'Arena must be full size again after restartMatch');

  const arcSess = new ArcadeSession('showdown', ['p1', 'p2'], {});
  for (let i = 0; i < 10; i++) arcSess.step(i * 16.67);
  const arcTickBefore = arcSess.state.tick;
  arcSess.restartMatch();
  const arcSnapAfter = arcSess.step(200);
  assert.ok(arcSnapAfter.tick > arcTickBefore, 'ArcadeSession tick must stay monotonic after restartMatch');

  // 2) Verify BumpersSession roundReset keeps accepting monotonic seq inputs immediately
  const bumpSess = new BumpersSession(['p1', 'p2'], {});
  bumpSess.enqueueClientInput('p1', buildClientInputPacket(25, 1, 16, [{ seq: 25, tick: 1, mask: INPUT_BITS.RIGHT, aim: 0 }]));
  let snap = bumpSess.step(16);
  assert.equal(snap.ack.p1, 25);

  // Force ring-out and advance through roundReset
  bumpSess.state.entities.p2.x = 9999;
  let sawRoundReset = false;
  for (let t = 2; t <= 120; t++) {
    snap = bumpSess.step(t * 16.67);
    if (Array.isArray(snap.events) && snap.events.some((e) => e.kind === 'roundReset')) {
      sawRoundReset = true;
      break;
    }
  }
  assert.equal(sawRoundReset, true, 'BumpersSession must emit roundReset after elimination');

  // Send next monotonic seq (26) immediately after roundReset -> must be accepted right away!
  bumpSess.enqueueClientInput('p1', buildClientInputPacket(26, 2, 2100, [{ seq: 26, tick: 2, mask: INPUT_BITS.LEFT, aim: 0 }]));
  snap = bumpSess.step(2100);
  assert.equal(snap.ack.p1, 26, 'Post-roundReset monotonic seq must be acknowledged immediately');
  assert.ok(bumpSess.state.entities.p1.vx < 0, 'Player must regain immediate control after roundReset');

  // 3) Verify AuthoritativeGameLoop stays aligned to real nowMs() after a >250ms stall
  let lastTickServerTime = 0;
  const loop = new AuthoritativeGameLoop((serverTime) => {
    lastTickServerTime = serverTime;
  });
  loop.start();
  await sleep(60);
  // Simulate a 400ms event-loop freeze by rolling startOrigin back 400ms (real clock jumped +400ms)
  loop.startOrigin -= 400;
  await sleep(60);
  const realNow = loop.nowMs();
  loop.stop();
  const clockDriftMs = Math.abs(realNow - lastTickServerTime);
  assert.ok(
    clockDriftMs < 40,
    `GameLoop tickServerTime must stay synced with nowMs() after >250ms stall (drift=${clockDriftMs.toFixed(1)}ms)`
  );

  // 4) Live WS Server: matchId stability on mid-match spectator join/leave, RESTART_MATCH seq, & crash-proofing
  const server = createSmallBoxServer({ transportMode: 'ws', port: 0 });
  const port = await server.start();

  try {
    const c1 = await connectTestWsClient(port);
    const c2 = await connectTestWsClient(port);

    c1.ws.send(JSON.stringify(buildJoinRoomPacket('', true)));
    const s1 = await c1.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE);
    c2.ws.send(JSON.stringify(buildJoinRoomPacket(s1.roomCode, false)));
    await c2.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE);
    // Drain c1's lobby ROOM_STATE broadcast from c2 joining so inbox is clean
    await c1.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE && (p.members || []).length === 2);

    // Malicious START_MATCH with prototype keys ("constructor" / "__proto__") MUST NOT crash server
    c1.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'START_MATCH', gameKey: 'constructor' }));
    const matchFromBadKey = await c1.waitFor((p) => p.type === PACKET_TYPES.ROOM_STATE && p.activeGame === 'bumpers');
    assert.equal(matchFromBadKey.activeGame, 'bumpers', 'Invalid/prototype gameKey must fall back safely without crash');
    const firstMatchId = matchFromBadKey.matchId;
    assert.ok(firstMatchId >= 1, 'ROOM_STATE must carry positive matchId');

    // Malicious CLIENT_INPUT with [null, 42, "bad", {}] MUST NOT crash server
    c1.ws.send(JSON.stringify({ type: PACKET_TYPES.CLIENT_INPUT, inputs: [null, 42, 'bad', {}, { seq: NaN }] }));

    // Send valid monotonic seq=50 before restart
    c1.ws.send(
      JSON.stringify(
        buildClientInputPacket(50, 1, 100, [{ seq: 50, tick: 1, mask: INPUT_BITS.RIGHT, aim: 0 }])
      )
    );
    const preRestartSnap = await c1.waitFor((p) => p.type === PACKET_TYPES.SERVER_SNAPSHOT && p.ack?.p1 === 50);
    assert.equal(preRestartSnap.ack.p1, 50);

    // Mid-match 3rd client joins as Spectator and disconnects -> matchId MUST remain identical!
    const c3 = await connectTestWsClient(port);
    c3.ws.send(JSON.stringify(buildJoinRoomPacket(s1.roomCode, false)));
    const specJoinRoom = await c1.waitFor(
      (p) => p.type === PACKET_TYPES.ROOM_STATE && (p.members || []).length === 3
    );
    assert.equal(specJoinRoom.matchId, firstMatchId, 'Mid-match spectator join must NOT change matchId');
    assert.equal(specJoinRoom.activeGame, 'bumpers');

    c3.ws.close();
    const specLeaveRoom = await c1.waitFor(
      (p) => p.type === PACKET_TYPES.ROOM_STATE && (p.members || []).length === 2
    );
    assert.equal(specLeaveRoom.matchId, firstMatchId, 'Mid-match spectator leave must NOT change matchId');

    // Host triggers RESTART_MATCH -> matchId MUST increment, and monotonic seq=51 must be accepted immediately
    c1.ws.send(JSON.stringify({ type: PACKET_TYPES.ROOM_ACTION, action: 'RESTART_MATCH' }));
    const restartedRoom = await c1.waitFor(
      (p) => p.type === PACKET_TYPES.ROOM_STATE && p.matchId === firstMatchId + 1
    );
    assert.equal(restartedRoom.matchId, firstMatchId + 1, 'RESTART_MATCH must increment matchId');

    c1.ws.send(
      JSON.stringify(
        buildClientInputPacket(51, 2, 200, [{ seq: 51, tick: 2, mask: INPUT_BITS.LEFT, aim: 0 }])
      )
    );
    const postRestartSnap = await c1.waitFor((p) => p.type === PACKET_TYPES.SERVER_SNAPSHOT && p.ack?.p1 === 51);
    assert.equal(postRestartSnap.ack.p1, 51, 'Monotonic seq=51 must be accepted immediately after RESTART_MATCH');

    // Oversized WebSocket payload (> MAX_WS_PAYLOAD_BYTES) must close offending client without affecting room
    const abuser = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise((r) => abuser.once('open', r));
    const abuserClosedPromise = new Promise((resolve) => {
      abuser.once('close', (code) => resolve(code));
      abuser.once('error', () => resolve(-1));
    });
    abuser.send('X'.repeat(MAX_WS_PAYLOAD_BYTES + 2048));
    const closeCode = await abuserClosedPromise;
    assert.ok(closeCode !== 1000, `Oversized WS payload must be rejected by server (code=${closeCode})`);

    // Verify server is still healthy and responsive to PING after all fault injections
    c1.ws.send(JSON.stringify(buildPingPacket(999)));
    const pong = await c1.waitFor((p) => p.type === PACKET_TYPES.PONG && p.sendTime === 999);
    assert.equal(pong.sendTime, 999, 'Server must stay alive and respond to PING after malformed packets');

    c1.ws.close();
    c2.ws.close();
    console.log('  ✔ Restart/roundReset seq, mid-match matchId, crash-proofing, payload cap & clock sync verified.');
  } finally {
    await server.stop();
  }
}

// [Authors: Çağan Kırmızı & Emre Eken] Test [8/8]: Round-end zero-snap, stale matchId drop & Symmetry lag-comp
async function testRoundEndSnapsAndStaleMatchSnapshots() {
  console.log('▶ [8/8] Testing Round-End Snaps, Stale Match Snapshots & Symmetry Clash Lag Compensation...');

  // 1) A surviving player holding a direction must not produce snaps at round end or respawn
  const LATENCY_TICKS = 4;
  const session = new BumpersSession(['p1', 'p2'], {});
  const toServer = [];
  const toClient = [];
  let now = 0;
  const client = new SumoBumpersClient(
    createMockCanvas(),
    { ...createMockInput(), sampleOnlineMask: () => INPUT_BITS.RIGHT },
    () => {},
    {
      localSlot: 'p1',
      activeSlots: ['p1', 'p2'],
      transport: { send: (pkt) => toServer.push({ at: now + LATENCY_TICKS, pkt }) }
    }
  );

  let sawFreeze = false;
  let sawReset = false;
  for (now = 1; now <= 140; now++) {
    if (now === 20) diagnostics.resetSessionMetrics(); // Ignore initial sync
    if (now === 25) session.state.entities.p2.x = 9999; // Ring-out ends the round

    while (toServer.length > 0 && toServer[0].at <= now) {
      session.enqueueClientInput('p1', toServer.shift().pkt);
    }
    toClient.push({ at: now + LATENCY_TICKS, pkt: session.step(now * 16.6667) });

    while (toClient.length > 0 && toClient[0].at <= now) {
      const { pkt } = toClient.shift();
      // Audio/screen-shake events need a DOM; only roundReset affects prediction
      const events = (pkt.events || []).filter((e) => e.kind === 'roundReset');
      if (events.length > 0) sawReset = true;
      client.onServerSnapshot({ ...pkt, events });
    }
    if (client.roundEnded) sawFreeze = true;
    client.tick();
  }
  assert.ok(sawFreeze && sawReset, 'Scenario must cover both round end and round reset');
  assert.ok(client.localEntity.vx > 0, 'Player must be moving again in the new round');
  assert.equal(diagnostics.totalSnaps, 0, 'Round end and respawn must NOT count as reconciliation snaps');

  // 2) A late snapshot of the previous match must not reach the restarted game
  const transport = new TransportClient();
  const received = [];
  transport.onGameSnapshot = (pkt) => received.push(pkt.matchId);
  const snapshot = (matchId) => ({ type: PACKET_TYPES.SERVER_SNAPSHOT, matchId, tick: 1, serverTime: 1 });
  await transport._dispatchIncoming({ type: PACKET_TYPES.ROOM_STATE, matchId: 2 });
  await transport._dispatchIncoming(snapshot(1));
  await transport._dispatchIncoming(snapshot(2));
  assert.deepEqual(received, [2], 'Snapshots of a previous match must be dropped');

  // 3) Symmetry Clash: p1 shoots at where p2 was 14 ticks ago; p2 has been moving since
  const shootAtDelayedTarget = ({ arenaAgeTicks, sendShotEvent }) => {
    const sym = new SymmetrySession(['p1', 'p2'], {});
    sym.state.matchStartTick = -arenaAgeTicks;
    let tick = 0;
    let seq = 0;
    const hits = [];
    const run = (p1Mask, p2Mask, aim = 0) => {
      tick++;
      seq++;
      sym.enqueueClientInput('p1', buildClientInputPacket(seq, tick, 0, [{ seq, tick, mask: p1Mask, aim }]));
      sym.enqueueClientInput('p2', buildClientInputPacket(seq, tick, 0, [{ seq, tick, mask: p2Mask, aim: 0 }]));
      const snap = sym.step(tick * 16.6667);
      hits.push(...(snap.events || []).filter((e) => e.kind.endsWith('rojectileHit')).map((e) => e.kind));
    };
    for (let i = 0; i < 10; i++) run(0, 0);
    const viewTime = tick * 16.6667;
    const { p1, p2 } = sym.state.entities;
    const aim = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    for (let i = 0; i < 14; i++) run(0, INPUT_BITS.RIGHT);
    if (sendShotEvent) {
      sym.handleActionEvent('p1', buildActionEventPacket({ action: 'shoot', seq: seq + 1, viewTime, angle: aim }));
    }
    run(INPUT_BITS.ACTION, INPUT_BITS.RIGHT, aim);
    for (let i = 0; i < 50; i++) run(0, INPUT_BITS.RIGHT);
    return hits;
  };
  assert.deepEqual(
    shootAtDelayedTarget({ arenaAgeTicks: 6000, sendShotEvent: false }), [],
    'Without lag compensation the delayed shot misses'
  );
  assert.deepEqual(
    shootAtDelayedTarget({ arenaAgeTicks: 6000, sendShotEvent: true }), ['lagCompProjectileHit'],
    'Shot must hit the target the shooter saw'
  );
  assert.deepEqual(
    shootAtDelayedTarget({ arenaAgeTicks: 0, sendShotEvent: true }), [],
    'A distant player must still be able to dodge a compensated bolt'
  );

  console.log('  ✔ Round-end snaps, stale match snapshots & Symmetry Clash lag compensation verified.');
}

// Run all 8 automated verification suites sequentially
async function main() {
  console.log('==============================================================');
  console.log('  SMALL-BOX ARENA // AUTOMATED VERIFICATION SUITE');
  console.log('==============================================================');
  await testPredictionReconciliationAndStaleSnapshots();
  await testEntityInterpolation();
  await testBumpersDashAntiCheatAndSymmetryClash();
  await testLiveWebSocketSite();
  await testLiveWebRtcSite();
  await testLobbyColorSelectionHostLockAndSpectatorOverflow();
  await testSessionLifecycleCrashProofingAndClockSync();
  await testRoundEndSnapsAndStaleMatchSnapshots();
  console.log('==============================================================');
  console.log('  ALL 8 ARCHITECTURAL & REGRESSION TESTS PASSED SUCCESSFULLY! ');
  console.log('==============================================================');
  process.exit(0);
}

main().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
