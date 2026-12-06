#!/bin/sh
# LG webOS package: scripts/build-webos.sh → dist-webos/CarpFin_<version>_all.ipk
# Install on a TV in Developer Mode: ares-setup-device, then ares-install dist-webos/CarpFin_*.ipk
# (ares-* = npm i -g @webos-tools/cli). Or install it with the Homebrew Channel on a rooted TV.
set -e
cd "$(dirname "$0")/.."
V=$(node -p "require('./package.json').version")
APP=dist-webos/app
rm -rf dist-webos && mkdir -p "$APP"
CARPFIN_PUBLIC=1 BASSFIN_NO_APK=1 node build.mjs "$APP" >/dev/null
cp platforms/webos/icon-80.png platforms/webos/icon-130.png platforms/webos/splash.png "$APP/"
node -e "const f=require('fs'),p='platforms/webos/appinfo.json',a=JSON.parse(f.readFileSync(p));a.version='$V';f.writeFileSync('$APP/appinfo.json',JSON.stringify(a,null,2))"
rm -f "$APP/version.json"   # packaged: no web-build update checks

OUT="dist-webos/CarpFin_${V}_all.ipk"
# LG's own packager when it's available (npm, no install needed)
if [ -z "$NO_ARES" ] && npx --yes -p @webos-tools/cli ares-package "$APP" -o dist-webos >/dev/null 2>&1; then
    mv "dist-webos/com.lassodonkey.carpfin_${V}_all.ipk" "$OUT"
    echo "built $OUT (ares-package)"
    exit 0
fi

# fallback: .ipk = ar archive of debian-binary, control.tar.gz, data.tar.gz (what ares-package makes)
ID=com.lassodonkey.carpfin
T=$(mktemp -d)
mkdir -p "$T/data/usr/palm/applications/$ID" "$T/data/usr/palm/packages/$ID" "$T/control"
cp -R "$APP/." "$T/data/usr/palm/applications/$ID/"
printf '{\n  "id": "%s",\n  "version": "%s",\n  "app": "%s"\n}\n' "$ID" "$V" "$ID" > "$T/data/usr/palm/packages/$ID/packageinfo.json"
SIZE=$(du -sk "$T/data" | cut -f1)
cat > "$T/control/control" <<CTL
Package: $ID
Version: $V
Section: misc
Priority: optional
Architecture: all
Installed-Size: $SIZE
Maintainer: LassoDonkey <https://www.carpfin.com>
Description: CarpFin, a Jellyfin client for TVs
webOS-Package-Format-Version: 2
webOS-Packager-Version: x.y.x
CTL
echo "2.0" > "$T/debian-binary"
(cd "$T/control" && COPYFILE_DISABLE=1 tar --format=gnu -czf ../control.tar.gz --owner=0 --group=0 ./control 2>/dev/null || COPYFILE_DISABLE=1 tar -czf ../control.tar.gz ./control)
(cd "$T/data" && COPYFILE_DISABLE=1 tar --format=gnu -czf ../data.tar.gz --owner=0 --group=0 ./usr 2>/dev/null || COPYFILE_DISABLE=1 tar -czf ../data.tar.gz ./usr)
# plain "!<arch>" (GNU/Debian ar format, no symbol table; macOS ar would add one)
node -e '
const fs=require("fs"),path=require("path"),[dir,out]=process.argv.slice(1);
const pad=(s,n)=>String(s).padEnd(n," ");
const parts=[Buffer.from("!<arch>\n")];
for(const n of ["debian-binary","control.tar.gz","data.tar.gz"]){
  const d=fs.readFileSync(path.join(dir,n));
  parts.push(Buffer.from(pad(n,16)+pad(Math.floor(Date.now()/1000),12)+pad(0,6)+pad(0,6)+pad("100644",8)+pad(d.length,10)+"`\n"),d);
  if(d.length%2)parts.push(Buffer.from("\n"));
}
fs.writeFileSync(out,Buffer.concat(parts));' "$T" "$OUT"
rm -rf "$T"
echo "built $OUT"
