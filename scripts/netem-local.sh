#!/usr/bin/env bash
# Author / Owner: Furkan Çelik
# Applies delay, jitter, and packet loss to local loopback (lo) traffic for offline testing.
# Usage:
#   sudo ./scripts/netem-local.sh status
#   sudo ./scripts/netem-local.sh reset
#   sudo ./scripts/netem-local.sh 50ms         # 50ms each way on lo => ~100ms RTT
#   sudo ./scripts/netem-local.sh 150ms        # 150ms each way on lo => ~300ms RTT
#   sudo ./scripts/netem-local.sh 300ms        # 300ms each way on lo => ~600ms RTT
#   sudo ./scripts/netem-local.sh loss5        # 5% packet loss each way
#   sudo ./scripts/netem-local.sh 150ms-loss5  # 150ms + 5% packet loss each way
#   sudo ./scripts/netem-local.sh custom <one_way_delay_ms> <jitter_ms> <loss_pct>

set -euo pipefail

IFACE="${NETEM_IFACE:-lo}"
CMD="${1:-status}"

# Remove active root qdisc emulation rule if present
clear_netem() {
  tc qdisc del dev "$IFACE" root 2>/dev/null || true
}

# Apply requested network emulation preset or custom parameters to loopback
case "$CMD" in
  status)
    tc qdisc show dev "$IFACE"
    ;;
  reset|baseline)
    clear_netem
    echo "[netem-local] Cleared emulation on $IFACE (Baseline: 0ms added delay, 0% loss)."
    ;;
  50ms)
    clear_netem
    tc qdisc add dev "$IFACE" root netem delay 50ms 5ms distribution normal
    echo "[netem-local] Applied 50ms +/- 5ms each way (~100ms RTT) on $IFACE."
    ;;
  150ms)
    clear_netem
    tc qdisc add dev "$IFACE" root netem delay 150ms 10ms distribution normal
    echo "[netem-local] Applied 150ms +/- 10ms each way (~300ms RTT) on $IFACE."
    ;;
  300ms)
    clear_netem
    tc qdisc add dev "$IFACE" root netem delay 300ms 15ms distribution normal
    echo "[netem-local] Applied 300ms +/- 15ms each way (~600ms RTT) on $IFACE."
    ;;
  loss5)
    clear_netem
    tc qdisc add dev "$IFACE" root netem loss 5%
    echo "[netem-local] Applied 5% packet loss each way on $IFACE."
    ;;
  150ms-loss5)
    clear_netem
    tc qdisc add dev "$IFACE" root netem delay 150ms 10ms distribution normal loss 5%
    echo "[netem-local] Applied 150ms +/- 10ms and 5% packet loss each way on $IFACE."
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
    echo "Unknown preset: $CMD (use status|reset|50ms|150ms|300ms|loss5|150ms-loss5|custom)"
    exit 1
    ;;
esac
