#!/usr/bin/env bash
# Author / Owner: Furkan Çelik
# Applies delay, jitter, and loss only to outgoing VPS game ports so SSH and other services stay untouched.
#
# Affected traffic (server -> client):
#   TCP 3101, 3102        WebSocket site / WebRTC site signaling (direct IP:port access, not via Nginx 443)
#   UDP 40000-40031       WebRTC DataChannel
#
# Usage:
#   sudo ./scripts/netem-vps.sh status
#   sudo ./scripts/netem-vps.sh reset           # Real-world baseline
#   sudo ./scripts/netem-vps.sh 50ms            # +50ms +/- 5ms
#   sudo ./scripts/netem-vps.sh 150ms           # +150ms +/- 10ms
#   sudo ./scripts/netem-vps.sh 300ms           # +300ms +/- 15ms
#   sudo ./scripts/netem-vps.sh loss5           # 5% packet loss
#   sudo ./scripts/netem-vps.sh 150ms-loss5     # +150ms +/- 10ms and 5% packet loss
#   sudo ./scripts/netem-vps.sh custom <delay_ms> <jitter_ms> <loss_pct>
#
# Optional env overrides: VPS_IFACE=ens3 GAME_TCP_PORTS="3101 3102"

set -euo pipefail

IFACE="${VPS_IFACE:-$(ip -o -4 route show to default 2>/dev/null | awk '{print $5; exit}')}"
IFACE="${IFACE:-eth0}"
GAME_TCP_PORTS="${GAME_TCP_PORTS:-3101 3102}"
UDP_BASE=40000   # 40000 is a multiple of 32, so mask 0xffe0 matches 40000-40031
UDP_MASK=0xffe0
CMD="${1:-status}"

# Remove root prio/netem qdisc rules safely
clear_netem() {
  tc qdisc del dev "$IFACE" root 2>/dev/null || true
}

# Attach u32 source-port filter routing matched game packets into netem band 1:3
add_filter() {
  # $1 = ip | ip6, $2 = protocol number, $3 = port, $4 = mask
  local PROTO_FAMILY="ip"
  [ "$1" = "ip6" ] && PROTO_FAMILY="ipv6"
  if [ "$1" = "ip" ]; then
    tc filter add dev "$IFACE" protocol ip parent 1:0 prio 1 u32 \
      match ip protocol "$2" 0xff match ip sport "$3" "$4" flowid 1:3
  else
    tc filter add dev "$IFACE" protocol "$PROTO_FAMILY" parent 1:0 prio 2 u32 \
      match ip6 sport "$3" "$4" flowid 1:3
  fi
}

# Build 3-band prio tree keeping non-game traffic in band 1:1 and game ports in band 1:3
apply_game_netem() {
  local NETEM_ARGS="$*"
  clear_netem

  # All packets default to band 1:1 (untouched); only filtered game packets go to band 1:3 (netem)
  tc qdisc add dev "$IFACE" root handle 1: prio bands 3 priomap 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
  tc qdisc add dev "$IFACE" parent 1:3 handle 30: netem $NETEM_ARGS

  # Filter configured WebSocket/signaling TCP source ports into emulated band
  for port in $GAME_TCP_PORTS; do
    add_filter ip 6 "$port" 0xffff
    add_filter ip6 6 "$port" 0xffff
  done
  add_filter ip 17 "$UDP_BASE" "$UDP_MASK"
  add_filter ip6 17 "$UDP_BASE" "$UDP_MASK"

  echo "[netem-vps] Applied 'netem $NETEM_ARGS' on $IFACE to TCP {$GAME_TCP_PORTS} and UDP ${UDP_BASE}-$((UDP_BASE + 31)) only."
  echo "[netem-vps] Remember to run '$0 reset' after the test."
}

# Dispatch CLI subcommand preset or print active qdisc/filter state
case "$CMD" in
  status)
    echo "[netem-vps] Interface: $IFACE"
    tc qdisc show dev "$IFACE"
    tc filter show dev "$IFACE"
    ;;
  reset|baseline)
    clear_netem
    echo "[netem-vps] Cleared emulation on $IFACE (real-world baseline)."
    ;;
  50ms)
    apply_game_netem delay 50ms 5ms distribution normal
    ;;
  150ms)
    apply_game_netem delay 150ms 10ms distribution normal
    ;;
  300ms)
    apply_game_netem delay 300ms 15ms distribution normal
    ;;
  loss5)
    apply_game_netem loss 5%
    ;;
  150ms-loss5)
    apply_game_netem delay 150ms 10ms distribution normal loss 5%
    ;;
  custom)
    DELAY="${2:-50}"
    JITTER="${3:-5}"
    LOSS="${4:-0}"
    ARGS="delay ${DELAY}ms"
    if [ "$JITTER" != "0" ]; then
      ARGS="${ARGS} ${JITTER}ms distribution normal"
    fi
    if [ "$LOSS" != "0" ]; then
      ARGS="${ARGS} loss ${LOSS}%"
    fi
    apply_game_netem $ARGS
    ;;
  *)
    echo "Usage: sudo $0 {status|reset|50ms|150ms|300ms|loss5|150ms-loss5|custom <delay_ms> <jitter_ms> <loss_pct>}"
    exit 1
    ;;
esac
