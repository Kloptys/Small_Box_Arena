/**
 * Small-Box Arena // Automated End-to-End Architecture & Protocol Verification Suite
 * Validates:
 *  1. Shared Deterministic Physics, Client-Side Prediction & Server Reconciliation
 *  2. Remote Entity Interpolation (50-100 ms Hermite ring buffer)
 *  3. Server-Side Lag Compensation (200-250 ms State Rewind) in Sumo Bumpers & Symmetry Clash
 *  4. Live WebSocket (TCP) Site: JOIN_ROOM -> ROOM_STATE -> 60 Hz CLIENT_INPUT / SERVER_SNAPSHOT / PING-PONG
 *  5. Live WebRTC DataChannel (UDP Unordered/Unreliable) Site: SDP/ICE Signaling + UDP Game Traffic
 */

import assert from 'node:assert/strict';
import WebSocket from 'ws';
import nodeDataChannel from 'node-datachannel';
import { INPUT_BITS } from '../shared/constants.js';
import {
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
  stepBumpersWorld,
  validateAndApplyBumpersDash
} from '../shared/physics/bumpersPhysics.js';
import {
  createSymmetryState,
  stepSymmetryWorld,
  validateAndApplySymmetryShot
} from '../shared/physics/symmetryPhysics.js';
import { LagCompensator } from '../server/lagCompensator.js';
import { createSmallBoxServer } from '../server/index.js';
import { ClientPredictor } from '../public/js/net/predictor.js';
import { EntityInterpolator } from '../public/js/net/interpolator.js';
import { diagnostics } from '../public/js/net/diagnostics.js';

const { PeerConnection } = nodeDataChannel;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function testPredictionAndReconciliation() {
  console.log('▶ [1/5] Testing Deterministic Prediction & Server Reconciliation...');
  diagnostics.resetSessionMetrics();

  const serverState = createBumpersState(['p1', 'p2'], {});
  const clientLocal = createBumperEntity('p1', serverState.entities.p1.x, serverState.entities.p1.y, {});
  const predictor = new ClientPredictor();

  // Predict 10 ticks moving right + up
  const mask = INPUT_BITS.RIGHT | INPUT_BITS.UP;
  for (let i = 0; i < 10; i++) {
    predictor.recordAndPredict(clientLocal, mask, 0, (ent, m, _a, t) =>
      stepBumperEntity(ent, m, {}, t, null)
    );
  }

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

  // Now simulate unexpected external knockback on server and verify reconciliation snap + replay
  authSnapAt6.x -= 25;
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
  assert.equal(diagnostics.totalSnaps, 1, 'External collision impulse must increment reconciliation snap counter');
  console.log('  ✔ Deterministic prediction, rollback-replay & snap metric verified.');
}

async function testEntityInterpolation() {
  console.log('▶ [2/5] Testing 50-100 ms Hermite Entity Interpolation...');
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

async function testLagCompensationBothGames() {
  console.log('▶ [3/5] Testing 200-250 ms Server-Side Lag Compensation (Sumo Bumpers & Symmetry Clash)...');

  // A) Sumo Bumpers Dash Rewind
  const bumpers = createBumpersState(['p1', 'p2'], {});
  const lagComp = new LagCompensator();

  // At t = 100 ms (attacker's viewTime), p2 was right in front of p1's dash (x = 310, y = 250)
  bumpers.entities.p1.x = 260;
  bumpers.entities.p1.y = 250;
  bumpers.entities.p2.x = 310;
  bumpers.entities.p2.y = 250;
  lagComp.record(6, 100, bumpers.entities);

  // By t = 250 ms (150 ms latency later on server), p2 moved away to y = 390 (out of current reach!)
  bumpers.tick = 15;
  bumpers.entities.p2.x = 310;
  bumpers.entities.p2.y = 390;
  bumpers.entities.p1.isBoosting = true;
  lagComp.record(15, 250, bumpers.entities);

  const rewound = lagComp.getRewoundEntities(100, 250);
  const dashRes = validateAndApplyBumpersDash({
    currentState: bumpers,
    rewoundEntities: rewound,
    attackerSlot: 'p1',
    targetId: 'p2',
    dirX: 1,
    dirY: 0
  });

  assert.equal(dashRes.accepted, true, 'Lag-compensated Sumo Bumpers dash must hit rewound target');
  assert.ok(bumpers.entities.p2.vx > 5, 'Target must receive authoritative knockback velocity');

  // B) Symmetry Clash Live-Hitbox Kill + Fast Knockback Animation + Dodge/Miss Verification
  // Case 1: Stationary target gets hit on live hitbox -> fast knockback (~100ms / 6 ticks) -> dies!
  const symHit = createSymmetryState(['p1', 'p2', 'p3'], {});
  const aimAtP2 = Math.atan2(
    symHit.entities.p2.y - symHit.entities.p1.y,
    symHit.entities.p2.x - symHit.entities.p1.x
  );
  const fireEvs = stepSymmetryWorld(symHit, { p1: { mask: INPUT_BITS.ACTION, aim: aimAtP2 } });
  assert.equal(symHit.projectiles.length, 1, 'Bolt must spawn and fly');
  assert.equal(fireEvs.some((e) => e.kind === 'projectileHit'), false, 'Must NOT hit instantly on click');
  assert.equal(symHit.entities.p2.dead, false, 'Target must stay alive while bolt is flying');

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

  let boltPassedOldPos = false;
  let phantomHit = false;
  for (let t = 1; t <= 60; t++) {
    // P2 dodges clockwise along the hexagon while the bolt travels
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
  console.log('  ✔ Sumo Bumpers rewind & Symmetry Clash live-hitbox kill + dodge verification passed.');
}

async function testLiveWebSocketSite() {
  console.log('▶ [4/5] Testing Live WebSocket (TCP) Authoritative Site at 60 Hz...');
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

async function connectWebRtcPeerClient(port, joinPacket) {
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

async function testLiveWebRtcSite() {
  console.log('▶ [5/5] Testing Live WebRTC DataChannel (UDP Unordered/Unreliable) Site at 60 Hz...');
  const server = createSmallBoxServer({ transportMode: 'webrtc', port: 0 });
  const port = await server.start();

  try {
    const c1 = await connectWebRtcPeerClient(port, buildJoinRoomPacket('', true));
    assert.ok(c1.roomState.offer?.sdp, 'WebRTC site ROOM_STATE must include server SDP offer');
    const c2 = await connectWebRtcPeerClient(port, buildJoinRoomPacket(c1.roomState.roomCode, false));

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

async function testLobbyColorSelectionHostLockAndSpectatorOverflow() {
  console.log('▶ [6/6] Testing Color Selection, Host-Only Start & 3-Player Spectator Unlock (2P Showdown)...');
  const server = createSmallBoxServer({ transportMode: 'ws', port: 0 });
  const port = await server.start();

  try {
    const connectClient = async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await new Promise((r) => ws.once('open', r));
      const inbox = [];
      ws.on('message', (raw) => inbox.push(JSON.parse(raw.toString())));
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
    };

    const c1 = await connectClient();
    const c2 = await connectClient();
    const c3 = await connectClient();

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

async function main() {
  console.log('==============================================================');
  console.log('  SMALL-BOX ARENA // AUTOMATED VERIFICATION SUITE');
  console.log('==============================================================');
  await testPredictionAndReconciliation();
  await testEntityInterpolation();
  await testLagCompensationBothGames();
  await testLiveWebSocketSite();
  await testLiveWebRtcSite();
  await testLobbyColorSelectionHostLockAndSpectatorOverflow();
  console.log('==============================================================');
  console.log('  ALL 6 ARCHITECTURAL & PROTOCOL TESTS PASSED SUCCESSFULLY!   ');
  console.log('==============================================================');
  process.exit(0);
}

main().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
