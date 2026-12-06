#!/bin/sh
# Build the "Try it" demo for carpfin.com: public flavor, signs itself in to Jellyfin's public demo server.
# Usage: scripts/build-demo.sh [out-dir]   (default ../carpfin-site/app)
set -e
cd "$(dirname "$0")/.."
OUT="${1:-../carpfin-site/app}"
CARPFIN_PUBLIC=1 BASSFIN_NO_APK=1 BASSFIN_CONFIG=demo/config.json node build.mjs "$OUT"
