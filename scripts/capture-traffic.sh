#!/usr/bin/env bash
# Author / Owner: Selin Koç
# Records WS or WebRTC packets with tcpdump for Wireshark inspection and throughput checks.
#
# Usage:
#   sudo ./scripts/capture-traffic.sh ws lo 60 ws_loss5_trial1
#   sudo ./scripts/capture-traffic.sh webrtc lo 60 rtc_loss5_trial1
#
# Useful Wireshark Display Filters for Report Screenshots:
#   - TCP HoL Retransmissions (WS site):  tcp.port == 3001 && (tcp.analysis.retransmission || tcp.analysis.duplicate_ack)
#   - UDP WebRTC Stream (WebRTC site):    udp.port >= 40000 && udp.port <= 40100

set -euo pipefail

SITE="${1:-ws}"
IFACE="${2:-lo}"
DURATION_SEC="${3:-60}"
LABEL="${4:-session}"
OUT_DIR="./captures"
mkdir -p "$OUT_DIR"

PCAP_FILE="${OUT_DIR}/${SITE}_${LABEL}_$(date +%Y%m%d_%H%M%S).pcap"

# Select site-specific BPF capture filter for WebSocket or WebRTC traffic
if [ "$SITE" = "ws" ]; then
  BPF="tcp port 3001 or tcp port 443"
elif [ "$SITE" = "webrtc" ]; then
  BPF="tcp port 3002 or (udp portrange 40000-40100)"
else
  echo "Site must be 'ws' or 'webrtc'"
  exit 1
fi

echo "[capture] Recording $SITE traffic on $IFACE for ${DURATION_SEC}s -> $PCAP_FILE"
timeout "$DURATION_SEC" tcpdump -i "$IFACE" -nn -s 0 -w "$PCAP_FILE" "$BPF" || true
echo "[capture] Saved $PCAP_FILE"

# Print optional capinfos packet/throughput summary if Wireshark CLI tools exist
if command -v capinfos >/dev/null 2>&1; then
  echo "--- Throughput Summary (capinfos) ---"
  capinfos -d -c -s -y -z "$PCAP_FILE"
fi
