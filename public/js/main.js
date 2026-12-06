// Authors: Selin Koç (Owner), Mert Cimbar (Contributor - High-DPI Render Loop & Interp Slider), Furkan Çelik (Contributor - F3 Diagnostics & CSV Log), Çağan Kırmızı (Contributor - Monotonic seqCounter)
/**
 * Small-Box Arena // Lobby-Only Frontend Controller
 * Flow: Landing (Host / Join) -> Main Dashboard (Players/Color/Spectator Roster + Game Selection Menu) -> Arena
 */

import {
  GAMES_CATALOG,
  PLAYER_NAMES,
  PLAYER_SLOTS,
  SPECTATOR_ROLE,
  TICK_DT_MS
} from '../../shared/constants.js';
import { PACKET_TYPES } from '../../shared/protocol.js';
import { audio } from './audio.js';
import { InputController } from './particles.js';
import { diagnostics } from './net/diagnostics.js';
import { transportClient } from './net/transportClient.js';
import SumoBumpersClient from './games/sumoBumpersClient.js';
import SymmetryClashClient from './games/symmetryClashClient.js';
import ShowdownClient from './games/showdownClient.js';

// Coordinates landing UI, lobby roster, match lifecycle, and fixed-step render loop
class SmallBoxArenaApp {
  constructor() {
    this.input = new InputController();
    this.activeGame = null;
    this.activeGameKey = null;
    this.pendingGameKey = null;
    this.activeMatchSignature = null;
    // [Contributor: Çağan Kırmızı] Monotonic page-lifetime input sequence counter (never resets across rounds/restarts)
    this.seqCounter = {
      value: 0,
      next() {
        return ++this.value;
      }
    };

    this.initDOM();
    this.bindEvents();
    this.bindNetworkCallbacks();
    this.bootstrapSiteTransport();
    this.startLoop();
  }

  // Cache all landing, lobby, modal, arena, and F3 diagnostics DOM elements
  initDOM() {
    // Landing Screen
    this.entryScreen = document.getElementById('entry-screen');
    this.appContainer = document.getElementById('app-container');
    this.btnEntryHost = document.getElementById('btn-entry-host');
    this.btnEntryJoin = document.getElementById('btn-entry-join');
    this.codeInputs = Array.from(document.querySelectorAll('.code-char-input'));
    this.entryError = document.getElementById('entry-error');

    // Header
    this.logoButton = document.getElementById('logo-button');
    this.btnHelp = document.getElementById('toggle-help');
    this.helpModal = document.getElementById('help-modal');
    this.btnCloseHelp = document.getElementById('close-modal');
    this.btnAudio = document.getElementById('toggle-audio');
    this.audioIcon = document.getElementById('audio-icon');
    this.sliderVolume = document.getElementById('volume-slider');

    // Sidebar Roster & Lobby Info
    this.slotButtons = Array.from(document.querySelectorAll('.color-slot-btn'));
    this.btnBecomeSpectator = document.getElementById('btn-become-spectator');
    this.spectatorCount = document.getElementById('spectator-count');
    this.spectatorList = document.getElementById('spectator-list');
    this.lobbyCodeVal = document.getElementById('lobby-code-val');
    this.btnCopyCode = document.getElementById('btn-copy-code');
    this.lobbyMyRole = document.getElementById('lobby-my-role');
    this.btnDisconnect = document.getElementById('btn-disconnect');

    // Center Stage & Game Selection Menu
    this.dashboardGrid = document.getElementById('dashboard-grid');
    this.selectorScreen = document.getElementById('game-selector-screen');
    this.arenaScreen = document.getElementById('game-arena-screen');
    this.activePlayersPill = document.getElementById('active-players-pill');
    this.guestNotice = document.getElementById('guest-notice');
    this.menuInlineError = document.getElementById('menu-inline-error');
    this.gameGrid = document.getElementById('game-grid');
    this.gameCards = Array.from(document.querySelectorAll('.game-card'));

    // Launch Modal & Modifiers
    this.launchModal = document.getElementById('game-launch-modal');
    this.launchTitle = document.getElementById('launch-game-title');
    this.matchPreviewBox = document.getElementById('match-preview-box');
    this.btnLaunchGame = document.getElementById('btn-launch-game');
    this.btnCloseLaunch = document.getElementById('close-launch-modal');

    this.modTurbo = document.getElementById('mod-turbo');
    this.modLunar = document.getElementById('mod-lunar');
    this.modChaos = document.getElementById('mod-chaos');
    this.modDvd = document.getElementById('mod-dvd');
    this.modPinball = document.getElementById('mod-pinball');
    this.modBlackhole = document.getElementById('mod-blackhole');

    this.modWrapTurbo = document.getElementById('mod-wrap-turbo');
    this.modWrapLunar = document.getElementById('mod-wrap-lunar');
    this.modWrapChaos = document.getElementById('mod-wrap-chaos');
    this.modWrapDvd = document.getElementById('mod-wrap-dvd');
    this.modWrapPinball = document.getElementById('mod-wrap-pinball');
    this.modWrapBlackhole = document.getElementById('mod-wrap-blackhole');

    this.modLabelTurbo = document.getElementById('mod-label-turbo');
    this.modLabelLunar = document.getElementById('mod-label-lunar');

    // Arena
    this.canvas = document.getElementById('game-canvas');
    this.canvasWrapper = document.getElementById('canvas-wrapper');
    this.activeGameTitle = document.getElementById('active-game-title');
    this.arenaRoomVal = document.getElementById('arena-room-code-val');
    this.spectatorBanner = document.getElementById('spectator-banner');
    this.btnExitGame = document.getElementById('exit-game');
    this.btnRestartGame = document.getElementById('restart-game');
    this.controlsSummary = document.getElementById('controls-summary-text');

    this.victoryOverlay = document.getElementById('victory-overlay');
    this.victoryBanner = document.getElementById('victory-banner');
    this.victoryDetails = document.getElementById('victory-details');
    this.btnNextRound = document.getElementById('next-round-btn');
    this.btnMenuReturn = document.getElementById('menu-return-btn');

    this.btnWidescreen = document.getElementById('btn-widescreen');
    this.btnFullscreen = document.getElementById('btn-fullscreen');

    // Hidden Developer Diagnostics Overlay (F3 only)
    this.diagOverlay = document.getElementById('diagnostics-overlay');
    this.diagTransport = document.getElementById('diag-transport');
    this.diagChannel = document.getElementById('diag-channel');
    this.diagTick = document.getElementById('diag-tick');
    this.diagRtt = document.getElementById('diag-rtt');
    this.diagRx = document.getElementById('diag-rx');
    this.diagTx = document.getElementById('diag-tx');
    this.diagSnaps = document.getElementById('diag-snaps');
    this.diagI2r = document.getElementById('diag-i2r');
    this.diagLagComp = document.getElementById('diag-lagcomp');
    this.diagInterpSlider = document.getElementById('diag-interp-slider');
    this.diagInterpLabel = document.getElementById('diag-interp-label');
    this.btnDiagRecord = document.getElementById('btn-diag-record');
  }

  async bootstrapSiteTransport() {
    const mode = await transportClient.detectSiteInfo();
    this.diagTransport.textContent = mode === 'webrtc' ? 'WebRTC / UDP' : 'WS / TCP';
  }

  showEntryError(msg) {
    if (!msg) {
      this.entryError.classList.add('hidden');
      this.entryError.textContent = '';
    } else {
      this.entryError.textContent = msg;
      this.entryError.classList.remove('hidden');
    }
  }

  showMenuError(msg) {
    if (!msg) {
      this.menuInlineError.classList.add('hidden');
      this.menuInlineError.textContent = '';
    } else {
      this.menuInlineError.textContent = msg;
      this.menuInlineError.classList.remove('hidden');
    }
  }

  // Wire landing/lobby inputs, host launch modal, audio toggles, and F3 diagnostics controls
  bindEvents() {
    // Unlock Web Audio API cleanly on the first synchronous user interaction
    const unlockAudio = () => {
      audio.resume();
      window.removeEventListener('click', unlockAudio, { capture: true });
      window.removeEventListener('keydown', unlockAudio, { capture: true });
    };
    window.addEventListener('click', unlockAudio, { capture: true });
    window.addEventListener('keydown', unlockAudio, { capture: true });

    // Landing Page: Host & Join
    this.btnEntryHost.addEventListener('click', () => {
      audio.playMenuSelect();
      this.showEntryError('');
      transportClient.connectAndJoin({ create: true });
    });

    // Auto-advance and paste support for the 4-digit lobby code inputs
    this.codeInputs.forEach((inp, idx) => {
      inp.addEventListener('input', (e) => {
        const val = e.target.value.replace(/\D/g, '');
        e.target.value = val;
        if (val && idx < 3) this.codeInputs[idx + 1].focus();
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !inp.value && idx > 0) {
          this.codeInputs[idx - 1].focus();
        } else if (e.key === 'Enter') {
          this.btnEntryJoin.click();
        }
      });
      inp.addEventListener('paste', (e) => {
        e.preventDefault();
        const digits = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 4);
        digits.split('').forEach((ch, i) => {
          if (this.codeInputs[i]) this.codeInputs[i].value = ch;
        });
      });
    });

    this.btnEntryJoin.addEventListener('click', () => {
      const code = this.codeInputs.map((i) => i.value).join('');
      if (code.length !== 4) {
        this.showEntryError('Please enter a valid 4-digit lobby code.');
        return;
      }
      audio.playMenuSelect();
      this.showEntryError('');
      transportClient.connectAndJoin({ roomCode: code, create: false });
    });

    // Color & Spectator Selection in Sidebar
    this.slotButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.activeGame) return;
        const desiredRole = btn.dataset.role;
        audio.playMenuTick();
        transportClient.claimRole(desiredRole);
      });
    });

    this.btnBecomeSpectator.addEventListener('click', () => {
      if (this.activeGame) return;
      audio.playMenuTick();
      transportClient.claimRole(SPECTATOR_ROLE);
    });

    // Lobby Copy & Disconnect -> Back to Entry Page
    this.btnCopyCode.addEventListener('click', () => {
      if (transportClient.roomCode) {
        navigator.clipboard?.writeText(transportClient.roomCode);
      }
    });

    this.btnDisconnect.addEventListener('click', () => {
      audio.playMenuTick();
      transportClient.disconnect();
    });

    // Header Logo -> Back to Menu (Host only while in game)
    this.logoButton.addEventListener('click', () => {
      if (this.activeGame && transportClient.isHost) {
        this.requestExitMatch();
      }
    });

    // Game Cards (Host only; warns if active player count is below min or above max)
    // Handle host-only game card clicks with min/max active player checks
    this.gameCards.forEach((card) => {
      card.addEventListener('click', () => {
        if (!transportClient.isHost) return;
        const gameKey = card.dataset.game;
        const meta = GAMES_CATALOG[gameKey];
        if (!meta) return;

        const activeCount = (transportClient.players || []).length;
        if (activeCount < meta.minPlayers) {
          audio.playBounce();
          this.showMenuError(
            `${meta.title} requires at least ${meta.minPlayers} active players (currently ${activeCount}).`
          );
          return;
        }
        if (activeCount > meta.maxPlayers) {
          audio.playBounce();
          const excess = activeCount - meta.maxPlayers;
          this.showMenuError(
            `${meta.title} supports at most ${meta.maxPlayers} active players (currently ${activeCount}). ${excess} player${excess > 1 ? 's' : ''} must switch to Spectator first.`
          );
          return;
        }

        this.showMenuError('');
        this.openLaunchModal(gameKey);
      });
    });

    this.btnCloseLaunch.addEventListener('click', () => {
      this.launchModal.classList.add('hidden');
    });

    this.btnLaunchGame.addEventListener('click', () => {
      if (!transportClient.isHost || !this.pendingGameKey) return;
      const meta = GAMES_CATALOG[this.pendingGameKey];
      if (!meta) return;

      const activeCount = (transportClient.players || []).length;
      if (activeCount < meta.minPlayers || activeCount > meta.maxPlayers) {
        this.launchModal.classList.add('hidden');
        this.showMenuError(
          `${meta.title} requires ${meta.minPlayers === meta.maxPlayers ? meta.minPlayers : `${meta.minPlayers}–${meta.maxPlayers}`} active players.`
        );
        return;
      }

      const mods = {
        turbo: !this.modWrapTurbo.classList.contains('hidden') && this.modTurbo.checked,
        lunar: !this.modWrapLunar.classList.contains('hidden') && this.modLunar.checked,
        chaos: !this.modWrapChaos.classList.contains('hidden') && this.modChaos.checked,
        dvd: !this.modWrapDvd.classList.contains('hidden') && this.modDvd.checked,
        pinball: !this.modWrapPinball.classList.contains('hidden') && this.modPinball.checked,
        blackhole: !this.modWrapBlackhole.classList.contains('hidden') && this.modBlackhole.checked
      };

      this.launchModal.classList.add('hidden');
      this.showMenuError('');
      transportClient.send({
        type: PACKET_TYPES.ROOM_ACTION,
        action: 'START_MATCH',
        gameKey: this.pendingGameKey,
        mods
      });
    });

    // Arena Controls (Host controls match return & restart)
    this.btnExitGame.addEventListener('click', () => this.requestExitMatch());
    this.btnMenuReturn.addEventListener('click', () => this.requestExitMatch());

    const triggerRestart = () => {
      if (!transportClient.isHost) return;
      this.victoryOverlay.classList.add('hidden');
      transportClient.send({ type: PACKET_TYPES.ROOM_ACTION, action: 'RESTART_MATCH' });
    };
    this.btnRestartGame.addEventListener('click', triggerRestart);
    this.btnNextRound.addEventListener('click', triggerRestart);

    // Audio, Help & Screen Controls
    this.btnAudio.addEventListener('click', () => {
      const muted = audio.toggleMute();
      this.audioIcon.textContent = muted ? '🔇' : '🔊';
    });
    this.sliderVolume.addEventListener('input', (e) => audio.setVolume(Number(e.target.value)));
    this.btnHelp.addEventListener('click', () => this.helpModal.classList.remove('hidden'));
    this.btnCloseHelp.addEventListener('click', () => this.helpModal.classList.add('hidden'));

    this.btnWidescreen.addEventListener('click', () => {
      this.dashboardGrid.classList.toggle('widescreen');
    });
    this.btnFullscreen.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        this.canvasWrapper.requestFullscreen?.();
      } else {
        document.exitFullscreen?.();
      }
    });

    // [Contributor: Furkan Çelik / Mert Cimbar] F3 overlay toggle, interp delay slider, and CSV logger
    // Developer-only Diagnostics Shortcut (F3)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F3') {
        e.preventDefault();
        this.diagOverlay.classList.toggle('hidden');
      }
    });

    this.diagInterpSlider.addEventListener('input', (e) => {
      const ms = Number(e.target.value);
      this.diagInterpLabel.textContent = `${ms} ms`;
      if (this.activeGame && this.activeGame.interpolator) {
        this.activeGame.interpolator.setDelayMs(ms);
      }
    });

    this.btnDiagRecord.addEventListener('click', () => {
      if (!diagnostics.recording) {
        diagnostics.startTrialRecording();
        this.btnDiagRecord.textContent = '■ STOP & EXPORT CSV';
      } else {
        diagnostics.stopAndExportTrialCsv(this.activeGameKey || 'lobby');
        this.btnDiagRecord.textContent = '● START CSV LOG';
      }
    });
  }

  // Toggle applicable game modifiers inside host launch modal
  configureModifiersForGame(gameKey) {
    // Reset all checkboxes
    this.modTurbo.checked = false;
    this.modLunar.checked = false;
    this.modChaos.checked = false;
    this.modDvd.checked = false;
    this.modPinball.checked = false;
    this.modBlackhole.checked = false;

    // Default visibility & labels
    this.modWrapTurbo.classList.remove('hidden');
    this.modWrapLunar.classList.remove('hidden');
    this.modWrapChaos.classList.remove('hidden');
    this.modWrapDvd.classList.add('hidden');
    this.modWrapPinball.classList.add('hidden');
    this.modWrapBlackhole.classList.add('hidden');

    this.modLabelTurbo.textContent = '⚡ Turbo';
    this.modWrapTurbo.title = 'Speed multiplier 1.4x';
    this.modLabelLunar.textContent = '🌌 Lunar';
    this.modWrapLunar.title = 'Low-friction floaty physics';

    if (gameKey === 'showdown') {
      this.modWrapLunar.classList.add('hidden');
      this.modLabelTurbo.textContent = '🌌 Air Table';
      this.modWrapTurbo.title = 'High-speed frictionless air hockey table physics';
      this.modWrapDvd.classList.remove('hidden');
      this.modWrapPinball.classList.remove('hidden');
    } else if (gameKey === 'bumpers') {
      this.modLabelLunar.textContent = '🌌 Oil Ring';
      this.modWrapLunar.title = 'Slippery oil arena physics';
      this.modWrapBlackhole.classList.remove('hidden');
    }
  }

  // Populate active players/spectators preview and open host launch modal
  openLaunchModal(gameKey) {
    const meta = GAMES_CATALOG[gameKey];
    if (!meta) return;

    audio.playMenuSelect();
    this.pendingGameKey = gameKey;
    this.launchTitle.textContent = meta.title;
    this.configureModifiersForGame(gameKey);

    const activeColors = transportClient.players || [];
    const spectators = (transportClient.members || []).filter(
      (m) => m.role === SPECTATOR_ROLE
    );

    const playingNames = activeColors.map((s) => PLAYER_NAMES[s]).join(', ');
    let html = `<div><strong>Players (${activeColors.length}):</strong> ${playingNames}</div>`;
    if (spectators.length > 0) {
      html += `<div style="color: var(--text-muted);"><strong>Spectators (${spectators.length}):</strong> ${spectators.map((s) => s.label).join(', ')}</div>`;
    }

    this.matchPreviewBox.innerHTML = html;
    this.btnLaunchGame.disabled = false;
    this.launchModal.classList.remove('hidden');
  }

  // Connect transport callbacks for errors, room state transitions, snapshots, and disconnects
  bindNetworkCallbacks() {
    transportClient.onErrorPacket = (pkt) => {
      const msg = pkt.message || pkt.code || 'Connection error';
      if (!transportClient.isConnected) {
        this.showEntryError(msg);
      } else {
        this.showMenuError(msg);
      }
    };

    transportClient.onRoomState = (pkt) => {
      this.showEntryError('');
      this.showMenuError('');

      // Transition from Entry Screen -> Main Dashboard
      this.entryScreen.classList.add('hidden');
      this.appContainer.classList.remove('hidden');

      this.lobbyCodeVal.textContent = pkt.roomCode;
      this.arenaRoomVal.textContent = pkt.roomCode;

      this.renderLobbyRoster(pkt);
      this.updateHostPermissionsUI(Boolean(pkt.isHost), (pkt.players || []).length);

      if (pkt.activeGame) {
        const sig = `${pkt.activeGame}:${pkt.matchId ?? 0}`;
        if (!this.activeGame || this.activeMatchSignature !== sig) {
          this.activeMatchSignature = sig;
          this.startOnlineMatch(pkt);
        }
      } else {
        this.activeMatchSignature = null;
        if (this.activeGame) {
          this.returnToMenuScreen();
        }
      }
    };

    transportClient.onGameSnapshot = (snapshotPkt) => {
      if (this.activeGame && typeof this.activeGame.onServerSnapshot === 'function') {
        this.activeGame.onServerSnapshot(snapshotPkt);
      }
    };

    transportClient.onDisconnect = () => {
      this.activeMatchSignature = null;
      this.returnToMenuScreen();
      this.launchModal.classList.add('hidden');
      this.appContainer.classList.add('hidden');
      this.entryScreen.classList.remove('hidden');
      this.codeInputs.forEach((inp) => { inp.value = ''; });
    };
  }

  // Update left sidebar color slots, spectator chips, and current player summary
  renderLobbyRoster(pkt) {
    const members = pkt.members || [];
    const myId = pkt.memberId;
    const matchRunning = Boolean(pkt.activeGame);

    const byRole = {};
    const spectators = [];

    for (const m of members) {
      if (m.role === SPECTATOR_ROLE) {
        spectators.push(m);
      } else {
        byRole[m.role] = m;
      }
    }

    for (const slot of PLAYER_SLOTS) {
      const btn = document.getElementById(`slot-btn-${slot}`);
      const occ = document.getElementById(`occ-${slot}`);
      if (!btn || !occ) continue;

      const holder = byRole[slot];
      const isMine = Boolean(holder && holder.id === myId);
      btn.classList.toggle('is-mine', isMine);

      if (holder) {
        const suffix = holder.isHost ? ' · Host' : '';
        occ.textContent = isMine ? `You${suffix}` : `${holder.label}${suffix}`;
        occ.classList.add('active-player');
        btn.disabled = true;
      } else {
        occ.textContent = 'Select';
        occ.classList.remove('active-player');
        btn.disabled = matchRunning;
      }
    }

    this.spectatorCount.textContent = String(spectators.length);
    if (spectators.length === 0) {
      this.spectatorList.innerHTML = '<span style="font-size: 0.78rem; color: var(--text-muted);">None</span>';
    } else {
      this.spectatorList.innerHTML = spectators
        .map((s) => {
          const isMine = s.id === myId;
          const label = isMine ? `You${s.isHost ? ' · Host' : ''}` : `${s.label}${s.isHost ? ' · Host' : ''}`;
          return `<span class="spectator-chip ${isMine ? 'is-mine' : ''}">${label}</span>`;
        })
        .join('');
    }

    this.btnBecomeSpectator.disabled = matchRunning || pkt.slot === SPECTATOR_ROLE;

    const myColorText = pkt.slot === SPECTATOR_ROLE ? 'Spectator' : PLAYER_NAMES[pkt.slot] || pkt.slot;
    this.lobbyMyRole.textContent = pkt.isHost ? `${myColorText} (Host)` : myColorText;

    const activeCount = (pkt.players || []).length;
    this.activePlayersPill.textContent =
      `${activeCount} Active Player${activeCount === 1 ? '' : 's'}` +
      (spectators.length > 0 ? ` · ${spectators.length} Spectator${spectators.length === 1 ? '' : 's'}` : '');
  }

  // Enable or lock game cards and arena host buttons based on host role and player count
  updateHostPermissionsUI(isHost, activeCount) {
    // Guests always see all games greyed out and unclickable
    this.gameGrid.classList.toggle('guest-locked', !isHost);
    this.guestNotice.classList.toggle('hidden', isHost);

    // Handle host-only game card clicks with min/max active player checks
    this.gameCards.forEach((card) => {
      const btn = card.querySelector('.card-play-btn');
      const meta = GAMES_CATALOG[card.dataset.game];

      if (!isHost) {
        card.classList.remove('card-unavailable');
        if (btn) btn.textContent = 'HOST ONLY';
        return;
      }

      const tooFew = meta && activeCount < meta.minPlayers;
      const tooMany = meta && activeCount > meta.maxPlayers;
      const unavailable = Boolean(tooFew || tooMany);

      card.classList.toggle('card-unavailable', unavailable);
      if (btn) {
        if (tooFew) {
          btn.textContent = `NEED ${meta.minPlayers}+ PLAYERS`;
        } else if (tooMany) {
          btn.textContent = `MAX ${meta.maxPlayers} PLAYERS`;
        } else {
          btn.textContent = 'SELECT GAME';
        }
      }
    });

    // If the host currently has the launch modal open and player count becomes invalid, close it
    if (isHost && !this.launchModal.classList.contains('hidden') && this.pendingGameKey) {
      const meta = GAMES_CATALOG[this.pendingGameKey];
      if (meta && (activeCount < meta.minPlayers || activeCount > meta.maxPlayers)) {
        this.launchModal.classList.add('hidden');
      }
    }

    this.btnExitGame.classList.toggle('hidden', !isHost);
    this.btnRestartGame.classList.toggle('hidden', !isHost);
    this.btnNextRound.classList.toggle('hidden', !isHost);
    this.btnMenuReturn.classList.toggle('hidden', !isHost);
  }

  // Instantiate selected game client, reset metrics, and switch UI to arena screen
  startOnlineMatch(pkt) {
    if (this.activeGame?.cleanup) this.activeGame.cleanup();
    diagnostics.resetSessionMetrics();

    const gameKey = pkt.activeGame;
    const matchPlayers = pkt.matchPlayers && pkt.matchPlayers.length > 0 ? pkt.matchPlayers : pkt.players;
    const isSpectator = !matchPlayers.includes(pkt.slot);
    const meta = GAMES_CATALOG[gameKey] || GAMES_CATALOG.bumpers;

    this.activeGameKey = gameKey;
    this.victoryOverlay.classList.add('hidden');
    this.launchModal.classList.add('hidden');
    this.input.setGameActive(!isSpectator);
    this.spectatorBanner.classList.toggle('hidden', !isSpectator);

    this.activeGameTitle.textContent = meta.title;

    const commonOpts = {
      localSlot: pkt.slot,
      activeSlots: matchPlayers,
      transport: transportClient,
      seqCounter: this.seqCounter,
      mods: pkt.mods || {}
    };

    const onOver = (winner, scoreStr) => this.handleMatchVictory(winner, scoreStr);

    if (gameKey === 'symmetryclash') {
      this.controlsSummary.textContent = isSpectator
        ? 'Spectating live match'
        : 'Orbit: A / D or ◀ / ▶ · Aim & Fire: Left Click';
      this.activeGame = new SymmetryClashClient(this.canvas, this.input, onOver, commonOpts);
    } else if (gameKey === 'showdown') {
      this.controlsSummary.textContent = isSpectator
        ? 'Spectating live match'
        : 'Move: WASD / Arrows · Power Strike: Space';
      this.activeGame = new ShowdownClient(this.canvas, this.input, onOver, commonOpts);
    } else {
      this.controlsSummary.textContent = isSpectator
        ? 'Spectating live match'
        : 'Move: WASD / Arrows · Dash Boost: Space';
      this.activeGame = new SumoBumpersClient(this.canvas, this.input, onOver, commonOpts);
    }

    const interpMs = Number(this.diagInterpSlider.value) || 75;
    if (this.activeGame.interpolator) {
      this.activeGame.interpolator.setDelayMs(interpMs);
    }

    this.selectorScreen.classList.remove('active');
    this.arenaScreen.classList.add('active');
  }

  requestExitMatch() {
    if (!transportClient.isHost) return;
    transportClient.send({ type: PACKET_TYPES.ROOM_ACTION, action: 'EXIT_MATCH' });
  }

  returnToMenuScreen() {
    if (this.activeGame) {
      if (this.activeGame.cleanup) this.activeGame.cleanup();
      this.activeGame = null;
    }
    this.activeGameKey = null;
    this.input.setGameActive(false);
    this.spectatorBanner.classList.add('hidden');
    this.victoryOverlay.classList.add('hidden');
    this.arenaScreen.classList.remove('active');
    this.selectorScreen.classList.add('active');
    this.dashboardGrid.classList.remove('widescreen');
  }

  handleMatchVictory(winnerKey, scoreStr) {
    const winnerName = PLAYER_NAMES[winnerKey] ? `${PLAYER_NAMES[winnerKey]} Wins!` : 'Match Draw!';
    this.victoryBanner.textContent = winnerName;
    this.victoryDetails.textContent = scoreStr;
    this.victoryOverlay.classList.remove('hidden');
  }

  // [Contributor: Furkan Çelik] Refresh visible F3 metrics overlay text
  updateDiagnosticsDOM() {
    if (this.diagOverlay.classList.contains('hidden')) return;
    this.diagChannel.textContent = diagnostics.channelStatus;
    this.diagTick.textContent = String(diagnostics.serverTick);
    this.diagRtt.textContent = `${diagnostics.rttMs.toFixed(1)} / ${diagnostics.jitterMs.toFixed(1)} ms`;
    this.diagRx.textContent = `${diagnostics.rxKBps.toFixed(2)} KB/s (${diagnostics.rxPps.toFixed(0)} pps)`;
    this.diagTx.textContent = `${diagnostics.txKBps.toFixed(2)} KB/s (${diagnostics.txPps.toFixed(0)} pps)`;
    this.diagSnaps.textContent = `${diagnostics.totalSnaps} (${diagnostics.getSnapsPerMinute()}/min)`;
    this.diagI2r.textContent = `${diagnostics.inputToRenderMs.toFixed(1)} ms`;
    this.diagLagComp.textContent = String(diagnostics.lagCompHits);
  }

  // [Contributor: Mert Cimbar] Fixed 60 Hz simulation + DPR-aware Canvas render loop
  startLoop() {
    let lastTime = performance.now();
    let accumulator = 0;
    let diagUiCounter = 0;

    // Resize backing buffer to DPR, step fixed 60 Hz ticks, render scene, and refresh HUD
    const frame = (now) => {
      const dt = Math.min(100, now - lastTime);
      lastTime = now;
      accumulator += dt;

      this.input.pollGamepads();

      if (this.activeGame) {
        const dpr = window.devicePixelRatio || 1;
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const scale = Math.min(rect.width / 800, rect.height / 500) * dpr;
          const targetW = Math.round(800 * scale);
          const targetH = Math.round(500 * scale);
          if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
            this.canvas.width = targetW;
            this.canvas.height = targetH;
          }
        }

        // Run fixed 16.67 ms game simulation ticks while caught up with frame delta
        while (accumulator >= TICK_DT_MS) {
          if (!this.activeGame.paused) {
            this.activeGame.tick();
          }
          accumulator -= TICK_DT_MS;
        }

        const ctx = this.canvas.getContext('2d');
        ctx.save();
        ctx.scale(this.canvas.width / 800, this.canvas.height / 500);
        this.activeGame.render();
        ctx.restore();

        diagnostics.recordInputRendered(this.input.lastInputEventPerfMs);
        this.input.lastInputEventPerfMs = 0;
      } else {
        accumulator = 0;
      }

      diagUiCounter++;
      if (diagUiCounter >= 10) {
        diagUiCounter = 0;
        this.updateDiagnosticsDOM();
      }

      requestAnimationFrame(frame);
    };

    requestAnimationFrame(frame);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.smallBoxArena = new SmallBoxArenaApp();
});
