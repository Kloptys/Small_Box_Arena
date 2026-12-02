#!/usr/bin/env bash
# Small-Box Arena // Environment B: Cloud VPS Network Emulation Script (PDF Section 5.1)
# Applies netem on $IFACE (default eth0) while STRICTLY EXCLUDING SSH (TCP port 22) via prio + u32 filter!
# Also arms an optional background safety rollback timer (default 300s) to guarantee VPS SSH reachability.

set -euo pipefail

IFACE="${VPS_IFACE:-eth0}"
SSH_PORT="${SSH_PORT:-22}"
AUTO_REVERT_SEC="${AUTO_REVERT_SEC:-300}"
CMD="${1:-status}"

clear_vps_netem() {
  tc qdisc del dev "$IFACE" root 2>/dev/null || true
}

apply_protected_netem() {
  local NETEM_ARGS="$*"
  clear_vps_netem

  # Band 1:1 = Unimpaired SSH traffic; Band 1:3 = Emulated game traffic (TCP 443/3001/3002 & UDP 40000-40100)
  tc qdisc add dev "$IFACE" root handle 1: prio bands 3 priomap 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2
  tc qdisc add dev "$IFACE" parent 1:1 handle 10: pfifo_fast
  tc qdisc add dev "$IFACE" parent 1:3 handle 30: netem $NETEM_ARGS

  # Exclude SSH source & destination port 22 into Band 1:1
  tc filter add dev "$IFACE" protocol ip parent 1:0 prio 1 u32 \
    match ip protocol 6 0xff \
    match ip sport "$SSH_PORT" 0xffff \
    flowid 1:1

  tc filter add dev "$IFACE" protocol ip parent 1:0 prio 1 u32 \
    match ip protocol 6 0xff \
    match ip dport "$SSH_PORT" 0xffff \
    flowid 1:1

  echo "[netem-vps] Applied 'netem $NETEM_ARGS' on $IFACE (SSH port $SSH_PORT excluded)."

  if [ "$AUTO_REVERT_SEC" -gt 0 ]; then
    nohup bash -c "sleep $AUTO_REVERT_SEC && tc qdisc del dev $IFACE root 2>/dev/null || true" >/dev/null 2>&1 &
    echo "[netem-vps] Safety watchdog armed: auto-reset in ${AUTO_REVERT_SEC}s."
  fi
}

case "$CMD" in
  status)
    tc qdisc show dev "$IFACE"
    tc filter show dev "$IFACE"
    ;;
  reset|baseline)
    clear_vps_netem
    echo "[netem-vps] Cleared emulation on $IFACE (Real-world baseline)."
    ;;
  50ms)
    apply_protected_netem delay 50ms 5ms
    ;;
  150ms)
    apply_protected_netem delay 150ms 10ms
    ;;
  300ms)
    apply_protected_netem delay 300ms 15ms
    ;;
  loss5)
    apply_protected_netem loss 5%
    ;;
  150ms-loss5)
    apply_protected_netem delay 150ms 10ms loss 5%
    ;;
  *)
    echo "Usage: sudo $0 {status|reset|50ms|150ms|300ms|loss5|150ms-loss5}"
    exit 1
    ;;
esac
