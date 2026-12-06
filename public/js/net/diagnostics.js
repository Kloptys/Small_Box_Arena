// Authors: Furkan Çelik (Owner), Selin Koç (Contributor - Bandwidth & PPS Counters), Çağan Kırmızı (Contributor - LagComp & Tick Gate)
// Measures RTT, jitter, bandwidth (KB/s, pps), snaps/min, input latency, and exports CSV logs.

export class NetworkDiagnostics {
  constructor() {
    this.transportMode = 'ws';
    this.channelStatus = 'OFFLINE';

    // Latency & Clock Synchronization
    this.rttMs = 0;
    this.jitterMs = 0;
    this.lastRttMs = null;
    this.clockOffsetMs = 0; // serverTime - clientPerfNow
    this.hasClockSync = false;

    // Rolling 1-second bandwidth & packet counters
    this._winStartMs = performance.now();
    this._txBytesAcc = 0;
    this._rxBytesAcc = 0;
    this._txPktsAcc = 0;
    this._rxPktsAcc = 0;

    this.txKBps = 0;
    this.rxKBps = 0;
    this.txPps = 0;
    this.rxPps = 0;

    // Playability metrics
    this.totalSnaps = 0;
    this.snapTimestamps = []; // Rolling 60-second window for snaps/min
    this.lastSnapErrorPx = 0;
    this.inputToRenderMs = 0;
    this.lagCompHits = 0;
    this.serverTick = 0;

    // Structured Trial Recording (for 3x repeated netem trials)
    this.recording = false;
    this.trialStartTime = 0;
    this.trialSamples = [];
    this.trialSnapCountStart = 0;
  }

  // Clear per-match telemetry counters on new match or exit
  resetSessionMetrics() {
    this.totalSnaps = 0;
    this.snapTimestamps = [];
    this.lastSnapErrorPx = 0;
    this.lagCompHits = 0;
    this.serverTick = 0;
  }

  // [Contributor: Selin Koç] Accumulate outbound byte/packet counts into 1s window
  recordTx(byteLen) {
    this._txBytesAcc += byteLen;
    this._txPktsAcc += 1;
    this._rollWindowIfNeeded();
  }

  // [Contributor: Selin Koç] Accumulate inbound byte/packet counts into 1s window
  recordRx(byteLen) {
    this._rxBytesAcc += byteLen;
    this._rxPktsAcc += 1;
    this._rollWindowIfNeeded();
  }

  // Flush 1-second bandwidth/packet rates and append trial CSV row when recording
  _rollWindowIfNeeded() {
    const now = performance.now();
    const elapsedSec = (now - this._winStartMs) / 1000;
    if (elapsedSec >= 1.0) {
      this.txKBps = this._txBytesAcc / 1024 / elapsedSec;
      this.rxKBps = this._rxBytesAcc / 1024 / elapsedSec;
      this.txPps = this._txPktsAcc / elapsedSec;
      this.rxPps = this._rxPktsAcc / elapsedSec;

      this._winStartMs = now;
      this._txBytesAcc = 0;
      this._rxBytesAcc = 0;
      this._txPktsAcc = 0;
      this._rxPktsAcc = 0;

      if (this.recording) {
        this.trialSamples.push({
          tSec: Number(((now - this.trialStartTime) / 1000).toFixed(1)),
          rttMs: Number(this.rttMs.toFixed(2)),
          jitterMs: Number(this.jitterMs.toFixed(2)),
          rxKBps: Number(this.rxKBps.toFixed(2)),
          txKBps: Number(this.txKBps.toFixed(2)),
          rxPps: Number(this.rxPps.toFixed(1)),
          txPps: Number(this.txPps.toFixed(1)),
          snapsPerMin: this.getSnapsPerMinute(),
          inputToRenderMs: Number(this.inputToRenderMs.toFixed(2))
        });
      }
    }
  }

  // Compute EMA RTT, RFC 3550 jitter, and smoothed server clock offset from PONG
  onPong(sendTimePerfMs, serverTimeMs) {
    const now = performance.now();
    const sampleRtt = Math.max(0, now - sendTimePerfMs);

    if (this.lastRttMs !== null) {
      const diff = Math.abs(sampleRtt - this.lastRttMs);
      // RFC 3550 smoothed jitter estimator
      this.jitterMs += (diff - this.jitterMs) / 16;
    } else {
      this.jitterMs = 0;
    }
    this.lastRttMs = sampleRtt;
    this.rttMs = this.rttMs === 0 ? sampleRtt : this.rttMs * 0.7 + sampleRtt * 0.3;

    if (typeof serverTimeMs === 'number') {
      const estimatedServerNow = serverTimeMs + sampleRtt * 0.5;
      const offsetSample = estimatedServerNow - now;
      if (!this.hasClockSync) {
        this.clockOffsetMs = offsetSample;
        this.hasClockSync = true;
      } else {
        this.clockOffsetMs = this.clockOffsetMs * 0.85 + offsetSample * 0.15;
      }
    }
  }

  // [Contributor: Çağan Kırmızı] Monotonic snapshot tick guard & fallback clock init
  /**
   * Updates clock sync passively from incoming SERVER_SNAPSHOT timestamps if PONG hasn't arrived yet.
   */
  observeSnapshotTime(serverTimeMs, tick) {
    if (typeof tick === 'number' && tick > this.serverTick) {
      this.serverTick = tick;
    }
    if (!this.hasClockSync && typeof serverTimeMs === 'number') {
      this.clockOffsetMs = serverTimeMs - performance.now();
      this.hasClockSync = true;
    }
  }

  estimatedServerNow() {
    return performance.now() + this.clockOffsetMs;
  }

  // [Contributor: Çağan Kırmızı] Log reconciliation snap (>threshold) within sliding 60s window
  recordReconciliationSnap(errorPx) {
    const now = performance.now();
    this.totalSnaps++;
    this.lastSnapErrorPx = errorPx;
    this.snapTimestamps.push(now);
    const cutoff = now - 60000;
    while (this.snapTimestamps.length > 0 && this.snapTimestamps[0] < cutoff) {
      this.snapTimestamps.shift();
    }
  }

  getSnapsPerMinute() {
    const now = performance.now();
    const cutoff = now - 60000;
    while (this.snapTimestamps.length > 0 && this.snapTimestamps[0] < cutoff) {
      this.snapTimestamps.shift();
    }
    return this.snapTimestamps.length;
  }

  // Return smoothed time between keydown and first rendered frame
  recordInputRendered(lastInputEventPerfMs) {
    if (lastInputEventPerfMs > 0) {
      const delta = performance.now() - lastInputEventPerfMs;
      if (delta >= 0 && delta < 100) {
        this.inputToRenderMs = this.inputToRenderMs === 0
          ? delta
          : this.inputToRenderMs * 0.8 + delta * 0.2;
      }
    }
  }

  // Begin capturing 1 Hz telemetry rows for CSV export
  startTrialRecording() {
    this.recording = true;
    this.trialStartTime = performance.now();
    this.trialSamples = [];
    this.trialSnapCountStart = this.totalSnaps;
  }

  // Stop trial recording and download formatted CSV with # summary metadata header
  stopAndExportTrialCsv(scenarioLabel = 'trial') {
    this.recording = false;
    const durationSec = Math.max(1, (performance.now() - this.trialStartTime) / 1000);
    const snapsDuringTrial = this.totalSnaps - this.trialSnapCountStart;

    const header = [
      'transport',
      'tSec',
      'rttMs',
      'jitterMs',
      'rxKBps',
      'txKBps',
      'rxPps',
      'txPps',
      'snapsPerMin',
      'inputToRenderMs'
    ].join(',');

    const rows = this.trialSamples.map((s) =>
      [
        this.transportMode,
        s.tSec,
        s.rttMs,
        s.jitterMs,
        s.rxKBps,
        s.txKBps,
        s.rxPps,
        s.txPps,
        s.snapsPerMin,
        s.inputToRenderMs
      ].join(',')
    );

    const summaryComment = `# summary: transport=${this.transportMode}, durationSec=${durationSec.toFixed(1)}, totalSnaps=${snapsDuringTrial}, lagCompHits=${this.lagCompHits}`;
    const csvContent = [summaryComment, header, ...rows].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `smallbox_${this.transportMode}_${scenarioLabel}_${Date.now()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}

export const diagnostics = new NetworkDiagnostics();
export default diagnostics;
