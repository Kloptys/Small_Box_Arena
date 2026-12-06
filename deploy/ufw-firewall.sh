#!/usr/bin/env bash
# Author / Owner: Berke Arslan
# Small-Box Arena // VPS Firewall Setup (UFW: SSH TCP 22, HTTPS TCP 443, WebRTC UDP 40000:40100)
set -euo pipefail

# Allow SSH, HTTP/HTTPS reverse proxy, and direct WebRTC UDP media/game ports
ufw allow 22/tcp comment 'SSH Management'
ufw allow 80/tcp comment 'HTTP ACME Challenge'
ufw allow 443/tcp comment 'HTTPS & WSS Dual Sites'
ufw allow 40000:40100/udp comment 'Small-Box Arena WebRTC DataChannel UDP Endpoint'
ufw status verbose
