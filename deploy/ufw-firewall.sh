#!/usr/bin/env bash
# Small-Box Arena // VPS Firewall Setup (UFW: SSH TCP 22, HTTPS TCP 443, WebRTC UDP 40000:40100)
set -euo pipefail

ufw allow 22/tcp comment 'SSH Management'
ufw allow 80/tcp comment 'HTTP ACME Challenge'
ufw allow 443/tcp comment 'HTTPS & WSS Dual Sites'
ufw allow 40000:40100/udp comment 'Small-Box Arena WebRTC DataChannel UDP Endpoint'
ufw status verbose
