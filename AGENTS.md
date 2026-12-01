# Installing CarpFin (guide for AI agents)

You are helping someone install CarpFin, a Jellyfin TV app. Do the steps for the part they asked for. Tell them in
plain words what they need to do on the TV (they hold the remote). Don't guess their Jellyfin password: they sign
in on the TV themselves, and Quick Connect is easiest.

- Latest TV app: `https://github.com/LassoDonkey/CarpFin/releases/latest/download/CarpFin.apk`
- Package name: `com.lassodonkey.carpfin`
- Web app image: `ghcr.io/lassodonkey/carpfin:latest` (nginx on port 80)

## A. Fire TV / Android TV over the network (adb)

1. **adb**: check with `adb version`. If it's missing, install Android platform-tools:
   macOS `brew install --cask android-platform-tools`, Debian/Ubuntu `sudo apt install adb`,
   Windows `winget install Google.PlatformTools`.
2. **TV address**: ask for it, or have them read it from the TV.
   Fire TV: Settings → My Fire TV → About → Network. Android TV: Settings → Network & Internet → (network).
3. **Turn on ADB debugging** (they do this on the TV):
   - Fire TV: Settings → My Fire TV → Developer Options → ADB debugging → On. If Developer Options is missing:
     Settings → My Fire TV → About, press OK on the device name 7 times, then go back.
   - Android TV / Google TV: Settings → System → About → press OK on "Android TV OS build" 7 times, then
     Settings → System → Developer options → USB debugging → On.
4. **Connect**: `adb connect <tv-ip>:5555`. The TV shows "Allow USB debugging?". They choose **Always allow** → OK.
   Check with `adb devices` (it should say `device`, not `unauthorized`).
5. **Install**:
   ```sh
   curl -L -o /tmp/CarpFin.apk https://github.com/LassoDonkey/CarpFin/releases/latest/download/CarpFin.apk
   adb -s <tv-ip>:5555 install -r /tmp/CarpFin.apk
   ```
   If you get `INSTALL_FAILED_UPDATE_INCOMPATIBLE`, a copy signed with a different key is already there. Ask before
   removing it (`adb uninstall com.lassodonkey.carpfin`), because that also signs them out.
6. **Open it**: `adb -s <tv-ip>:5555 shell am start -n com.lassodonkey.carpfin/.MainActivity`
7. **Updates**: if they will use the in-app updates, have them allow it once:
   Fire TV: Settings → My Fire TV → Developer Options → Install unknown apps → CarpFin → On.
   (Android asks for this by itself the first time they press "Update now".)
8. Tell them to enter their Jellyfin server address on the TV (like `192.168.1.20:8096` or `https://jellyfin.example.com`)
   and sign in. You can turn ADB debugging back off afterwards if they want.

## B. Web app with Docker

```sh
docker run -d --name carpfin -p 3500:80 --restart unless-stopped ghcr.io/lassodonkey/carpfin:latest
```

Or use `docker-compose.yml` from the repo (it has optional auto-updates with Watchtower, and an optional
pre-filled server list). To pre-fill the server, mount a file with
`{ "servers": ["http://<jellyfin-ip>:8096"] }` at `/usr/share/nginx/html/config.json`.
Check `http://<host>:3500/version.json` answers, then give them the URL.

## C. Point the TV app at their own hosted copy (optional, advanced)

The TV app normally runs the copy built into the APK and updates from GitHub releases. If they want the TVs to load the
Docker web app instead (so updating the container updates the TVs), edit `android/res/values/config.xml`
(`app_urls`, for example `http://<host>:3500/`), then build with `android/build.sh`. This needs JDK 17 and Android
SDK build-tools 34. Their own build has a different signing key from the GitHub releases, so it can't update over a
GitHub install, and the other way round.

## Checks

- `adb shell dumpsys package com.lassodonkey.carpfin | grep versionName` shows the installed version.
- Latest release: `curl -s https://api.github.com/repos/LassoDonkey/CarpFin/releases/latest | grep tag_name`.
- Watch Party needs nothing extra. It uses Jellyfin's SyncPlay, which is allowed for users by default
  (Dashboard → Users → SyncPlay access).
