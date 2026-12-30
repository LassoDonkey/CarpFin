#!/bin/sh
# Build the CarpFin Fire TV / Android TV APK without Gradle: aapt2 -> javac -> d8 -> zipalign -> apksigner.
# Usage: android/build.sh [--install SERIAL]
#
# Needs JDK 17 and Android SDK build-tools + platform 34 (JAVA_HOME / ANDROID_SDK_ROOT, or ~/.local/android-build).
# Signing: CARPFIN_KEYSTORE / CARPFIN_KEYSTORE_PASS / CARPFIN_KEY_ALIAS (a key is made on first run if missing).
# Keep the keystore: an update only installs over an APK signed with the same key.
# Version = package.json "version" (versionCode = major*10000 + minor*100 + patch).
set -e
cd "$(dirname "$0")"
INSTALL=""
while [ $# -gt 0 ]; do
    case "$1" in
        --install) INSTALL="$2"; shift 2 ;;
        *) echo "unknown option: $1" >&2; exit 1 ;;
    esac
done

APP_ID=com.lassodonkey.carpfin
KEYSTORE="${CARPFIN_KEYSTORE:-$HOME/.android/carpfin.keystore}"
KEYSTORE_PASS="${CARPFIN_KEYSTORE_PASS:-$(cat "$HOME/.android/carpfin.pass" 2>/dev/null || echo carpfin)}"
KEY_ALIAS="${CARPFIN_KEY_ALIAS:-carpfin}"
# a private build flavor (own package id, key, hosted app URLs) can live in ../home/
HOME_FLAVOR=""
[ -z "$CARPFIN_PUBLIC" ] && [ -f ../home/android.env ] && HOME_FLAVOR=1 && . ../home/android.env

TOOLS="$HOME/.local/android-build"
: "${JAVA_HOME:=$(ls -d "$TOOLS"/jdk-17*/Contents/Home 2>/dev/null | head -1)}"
: "${ANDROID_SDK_ROOT:=${ANDROID_HOME:-$TOOLS/sdk}}"
export JAVA_HOME PATH="$JAVA_HOME/bin:$PATH"
BT="$ANDROID_SDK_ROOT/build-tools/34.0.0"
JAR="$ANDROID_SDK_ROOT/platforms/android-34/android.jar"
ADB="${ADB:-adb}"
OUT="build/carpfin.apk"

VERSION=$(node -p "require('../package.json').version")
CODE=$(node -p "v='$VERSION'.split('.').map(Number); v[0]*10000+v[1]*100+v[2]")

rm -rf build && mkdir -p build/classes build/dex build/assets
# bundled copy of the web app
(cd .. && BASSFIN_NO_APK=1 node build.mjs android/build/assets/www >/dev/null)

cp assets/* build/assets/
cp -R res build/res
[ -n "$HOME_FLAVOR" ] && [ -f ../home/android-config.xml ] && cp ../home/android-config.xml build/res/values/config.xml
sed "s/@APP_ID@/$APP_ID/g" AndroidManifest.xml > build/AndroidManifest.xml

"$BT/aapt2" compile --dir build/res -o build/res.zip
"$BT/aapt2" link -0 mp4 -I "$JAR" --manifest build/AndroidManifest.xml -A build/assets -o build/unsigned.apk \
    --java build/gen --version-code "$CODE" --version-name "$VERSION" --rename-manifest-package "$APP_ID" build/res.zip
javac --release 8 -classpath "$JAR" -d build/classes $(find src build/gen -name '*.java') 2>&1 | grep -v "warning: \[options\]" || true
"$BT/d8" --release --min-api 22 --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q ../unsigned.apk classes.dex)
"$BT/zipalign" -f 4 build/unsigned.apk build/aligned.apk

if [ ! -f "$KEYSTORE" ]; then
    echo "no keystore at $KEYSTORE: making one (keep it for future updates)"
    mkdir -p "$(dirname "$KEYSTORE")"
    keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEYSTORE_PASS" -keypass "$KEYSTORE_PASS" -alias "$KEY_ALIAS" \
        -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=CarpFin" >/dev/null
fi
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass "pass:$KEYSTORE_PASS" --ks-key-alias "$KEY_ALIAS" --out "$OUT" build/aligned.apk
echo "built android/$OUT ($APP_ID $VERSION, code $CODE)"

if [ -n "$INSTALL" ]; then
    "$ADB" -s "$INSTALL" install -r "$OUT"
fi
