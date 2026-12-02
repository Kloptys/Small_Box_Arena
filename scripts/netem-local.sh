#!/usr/bin/env bash
# Small-Box Arena // Environment A: Local Loopback (lo) Network Emulation Script (PDF Section 5.1)
# Usage:
#   sudo ./scripts/netem-local.sh status
#   sudo ./scripts/netem-local.sh reset
#   sudo ./scripts/netem-local.sh rtt50        # 25ms each way on lo => ~50ms RTT
#   sudo ./scripts/netem-local.sh rtt150       # 75ms each way on lo => ~150ms RTT
#   sudo ./scripts/netem-local.sh rtt300       # 150ms each way on lo => ~300ms RTT
#   sudo ./scripts/netem-local.sh loss5        # ~5% packet loss
#   sudo ./scripts/netem-local.sh rtt150-loss5 # 150ms RTT + 10ms jitter + 5% packet loss
#   sudo ./scripts/netem-local.sh custom <one_way_delay_ms> <jitter_ms> <loss_pct>

set -euo pipefail

IFACE="${NETEM_IFACE:-lo}"
CMD="${1:-status}"

clear_netem() {
  tc qdisc del dev "$IFACE" root 2>/dev/null || true
}

case "$CMD" in
  status)
    tc qdisc show dev "$IFACE"
    ;;
  reset|baseline)
    clear_netem
    echo "[netem-local] Cleared emulation on $IFACE (Baseline: 0ms added delay, 0% loss)."
    ;;
  rtt50|50ms)
    clear_netem
    tc qdisc add dev "$IFACE" root netem delay 25ms 3ms distribution normal
    echo "[netem-local] Applied ~50ms RTT (25ms +/- 3ms each way) on $IFACE."
    ;;
  rtt150|150ms)
    clear_netem
    tc qdisc add dev "$IFACE" root netem delay 75ms 8ms distribution normal
    echo "[netem-local] Applied ~150ms RTT (75ms +/- 8ms each way) on $IFACE."
    ;;
  rtt300|300ms)
    clear_netem
    tc qdisc add dev "$IFACE" root netem delay 150ms 12ms distribution normal
    echo "[netem-local] Applied ~300ms RTT (150ms +/- 12ms each way) on $IFACE."
    ;;
  loss5)
    clear_netem
    tc qdisc add dev "$IFACE" root netem loss 2.53%
    echo "[netem-local] Applied ~5% round-trip packet loss (~2.53% per direction) on $IFACE."
    ;;
  rtt150-loss5)
    clear_netem
    tc qdisc add dev "$IFACE" root netem delay 75ms 10ms distribution normal loss 2.53%
    echo "[netem-local] Applied ~150ms RTT + 5% loss on $IFACE."
    ;;
  custom)
    DELAY="${2:-50}"
    JITTER="${3:-5}"
    LOSS="${4:-0}"
    clear_netem
    tc qdisc add dev "$IFACE" root netem delay "${DELAY}ms" "${JITTER}ms" loss "${LOSS}%"
    echo "[netem-local] Applied custom one-way delay=${DELAY}ms jitter=${JITTER}ms loss=${LOSS}% on $IFACE."
    ;;
  *)
    echo "Unknown preset: $CMD"
    exit 1
    ;;
esac
