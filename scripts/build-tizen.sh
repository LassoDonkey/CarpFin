#!/bin/sh
# Samsung Tizen package: scripts/build-tizen.sh → dist-tizen/CarpFin.wgt
# The .wgt is unsigned. To install it on a TV in Developer Mode, sign + install with Tizen Studio's CLI:
#   tizen package -t wgt -s <your-certificate-profile> -- dist-tizen/CarpFin.wgt
#   tizen install -n dist-tizen/CarpFin.wgt -t <tv>
# If the Tizen CLI is on PATH and TIZEN_PROFILE is set, this script signs it for you.
set -e
cd "$(dirname "$0")/.."
V=$(node -p "require('./package.json').version")
APP=dist-tizen/app
rm -rf dist-tizen && mkdir -p "$APP"
CARPFIN_PUBLIC=1 BASSFIN_NO_APK=1 node build.mjs "$APP" >/dev/null
cp platforms/tizen/icon-512.png "$APP/"
sed "s/version=\"0.0.0\"/version=\"$V\"/" platforms/tizen/config.xml > "$APP/config.xml"
rm -f "$APP/version.json"
if command -v tizen >/dev/null 2>&1 && [ -n "$TIZEN_PROFILE" ]; then
    (cd "$APP" && tizen package -t wgt -s "$TIZEN_PROFILE" -o .. >/dev/null)
    mv dist-tizen/*.wgt dist-tizen/CarpFin.wgt 2>/dev/null || true
    echo "built + signed dist-tizen/CarpFin.wgt"
else
    (cd "$APP" && rm -f ../CarpFin.wgt && zip -qr -X ../CarpFin.wgt .)
    echo "built dist-tizen/CarpFin.wgt (unsigned: sign it with Tizen Studio, see the comment at the top)"
fi
