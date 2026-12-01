#!/bin/sh
# Cut a release: scripts/release.sh 0.4.1
# Bumps package.json, commits, tags v0.4.1 and pushes. GitHub Actions then builds CarpFin.apk + the Docker
# image, and every installed CarpFin shows "Update available" within 15 minutes.
set -e
cd "$(dirname "$0")/.."
V="$1"
[ -n "$V" ] || { echo "usage: scripts/release.sh X.Y.Z" >&2; exit 1; }
echo "$V" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "version must look like 1.2.3" >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "commit or stash your changes first" >&2; exit 1; }
node -e "const f='package.json',p=require('./'+f);p.version='$V';require('fs').writeFileSync(f,JSON.stringify(p,null,2)+'\n')"
npm install --package-lock-only --silent >/dev/null 2>&1 || true
git add package.json package-lock.json
git commit -m "CarpFin $V"
git tag "v$V"
git push origin HEAD "v$V"
echo "Tagged v$V. Watch the build: https://github.com/$(git remote get-url origin | sed -E 's#.*github.com[:/]##; s#\.git$##')/actions"
