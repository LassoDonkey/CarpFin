# CarpFin

A Jellyfin app for your TV that feels like a streaming service. Big artwork, trailers on the home screen,
clean title pages, and a player with Skip Intro and Up Next. **Watch Party** lets friends watch together in sync.

Runs on **Fire TV**, **Android TV / Google TV**, **LG (webOS)**, **Samsung (Tizen)**, and in any **web browser** (via Docker).
It updates itself: when a new version comes out, the app shows an **Update available** popup.

![CarpFin home screen](docs/screenshots/home.jpg)

## Screenshots

| | |
|---|---|
| ![Title page](docs/screenshots/title.jpg) | ![Home rows](docs/screenshots/home-rows.jpg) |
| **Title page**: logo, ratings, quality tags, trailer, Watch Party | **Home rows**: the spotlight follows the card you're on |
| ![Seasons, cast and More Like This](docs/screenshots/episodes.jpg) | ![Library](docs/screenshots/library.jpg) |
| **Shows**: seasons, episodes, cast and More Like This | **Libraries**: Browse rows or All Titles with sort and filters |
| ![Player](docs/screenshots/player.jpg) | ![Watch Party](docs/screenshots/watch-party.jpg) |
| **Player**: clean controls, time left and when it ends | **Watch Party**: start one from any title |

## Features

- **Home spotlight**: artwork first, then the trailer fades in. Rows for Continue Watching, Next Up, and new titles.
- **Title pages**: logo, ratings, quality tags (4K, HDR, Dolby Vision), seasons and episodes, cast, and More Like This.
- **Player**: direct play when the TV can handle the file, otherwise the server converts it. Skip Intro, Up Next,
  audio and subtitle pickers (including image subtitles), versions, and preview thumbnails while you scrub.
- **Watch Party**: watch together with anyone on your Jellyfin server. Play, pause and seek reach everyone, and
  everyone stays in sync. It uses Jellyfin's own SyncPlay, so it works with the Jellyfin web app too.
- **Seerr requests**: search for something that isn't on your server and request it from the TV
  (Jellyseerr / Overseerr / Seerr). A Trending row on Home shows what you could add.
- **Remote-first**: built for a TV remote, and works with a mouse and keyboard too. Sign in with Quick Connect.
- **Auto updates**: a popup offers each new release. One click installs it.

## Opening

The app opens with a koi jumping to hyperspace. It drops out with a shockwave, lands as the logo with a splash, and the stars jump once more into the first screen. A slow TV gets a lighter version by itself. `web/src/warp.js` draws it and `web/src/splash.js` runs it; the first screen is built once it lands. To see it without a TV, run `node tools/tv-sim/serve.mjs`, open http://localhost:3598 and press R to replay.

## Install

### Fire TV / Android TV (easiest)

1. On the TV, install **Downloader** (by AFTVnews) from the app store.
2. Allow it to install apps:
   - **Fire TV:** Settings → My Fire TV → Developer Options → Install unknown apps → Downloader → On.
     If you don't see Developer Options, go to Settings → My Fire TV → About and press OK on the device name 7 times.
   - **Android TV / Google TV:** Settings → Apps → Security & restrictions → Unknown sources → Downloader → On.
3. Open Downloader and type this address:

   ```
   https://github.com/LassoDonkey/CarpFin/releases/latest/download/CarpFin.apk
   ```

4. Choose **Install**, then **Open**. Enter your Jellyfin server address (for example `192.168.1.20:8096`),
   then sign in with your password or with **Quick Connect**.

### With adb (from a computer)

Turn on **ADB debugging** on the TV (in the same Developer Options menu), then run:

```sh
curl -LO https://github.com/LassoDonkey/CarpFin/releases/latest/download/CarpFin.apk
adb connect <tv-ip>:5555        # accept the prompt on the TV
adb install -r CarpFin.apk
```

### Let an AI agent do it

Using Claude Code, Codex or another coding agent with a terminal? Paste this:

> Install CarpFin on my TV at `<tv-ip>`. Follow the steps in
> https://github.com/LassoDonkey/CarpFin/blob/main/AGENTS.md

The agent installs adb if needed, connects to the TV, installs the latest release and opens it.
It can also set up the Docker web app. [AGENTS.md](AGENTS.md) lists every step.

### LG TV (webOS)

Download `CarpFin.ipk` from the [latest release](https://github.com/LassoDonkey/CarpFin/releases/latest).

1. On the TV, install **Developer Mode** from the LG Content Store, sign in with an LG developer account
   (free) and turn Dev Mode on. The TV restarts.
2. On your computer: `npm install -g @webos-tools/cli`, then `ares-setup-device` and add the TV
   (its IP, and the passphrase shown in the Developer Mode app).
3. `ares-install -d <tv-name> CarpFin.ipk`

Dev Mode lasts 50 hours at a time; press **Extend** in the Developer Mode app to keep it. On a rooted TV you can
install the `.ipk` with the Homebrew Channel instead and skip all that.

### Samsung TV (Tizen)

Download `CarpFin.wgt` from the [latest release](https://github.com/LassoDonkey/CarpFin/releases/latest). Samsung
only installs signed apps, so it has to be signed with your own (free) Samsung certificate:

1. On the TV: Apps → press **1 2 3 4 5** on the remote → turn **Developer mode** on and enter your computer's IP.
   Restart the TV.
2. Install **Tizen Studio** with the TV extensions, and make a Samsung certificate profile in its Certificate
   Manager (pick the TV, it's free).
3. ```sh
   tizen package -t wgt -s <your-profile> -- CarpFin.wgt
   sdb connect <tv-ip>
   tizen install -n CarpFin.wgt -t <tv-name>
   ```

No certificate? **TizenBrew** (github.com/reisxd/TizenBrew) can run web apps like this one on most Samsung TVs.

Updates: the LG and Samsung versions tell you when a new release is out. Install the new file the same way.

### Web browser (Docker)

```sh
curl -O https://raw.githubusercontent.com/LassoDonkey/CarpFin/main/docker-compose.yml
docker compose up -d
```

Open `http://<that-machine>:3500`. Or run it with one command:

```sh
docker run -d --name carpfin -p 3500:80 --restart unless-stopped ghcr.io/lassodonkey/carpfin:latest
```

You can pre-fill your server address so nobody has to type it. See the comments in `docker-compose.yml`.

## Updates

- **TV app**: about every 15 minutes (and whenever you open it), CarpFin checks this repo's
  [releases](https://github.com/LassoDonkey/CarpFin/releases). When there's a newer one, you get an **Update available**
  popup. Choose **Update now** and it downloads and installs the update. The first time, Android asks you to let
  CarpFin install apps: turn that on and press Back. You can also check by hand in **Settings → Check for updates**.
- **Docker**: run `docker compose pull && docker compose up -d`. Or turn on the Watchtower service in
  `docker-compose.yml` to update automatically. Any open browser then shows the update popup.

## Watch Party

1. Open any movie or episode and select **Watch Party** → **Start a watch party**.
2. Your friends open **Settings → Join a watch party** (or the Watch Party button on any title) and pick your party.
   People using the Jellyfin web app can join from its SyncPlay menu.
3. Anyone can play, pause or seek, and it happens for everyone. With an episode, the rest of the season plays next for
   the whole party.
4. To leave, select the **Party** button in the player, or just exit the player.

Watch Party uses Jellyfin's built-in **SyncPlay**, so you don't need a plugin. Each user needs SyncPlay allowed
(Dashboard → Users → user → *SyncPlay access*), which is on by default.

## Seerr requests

Search shows a **Request with Seerr** row for titles that aren't on your server. Select one and press **Request**
(for shows: all seasons, or just the latest). Titles you already have open straight away. Home gets a
**Trending** row too (Settings → Requests → Trending on Home).

- **TV app**: Settings → Requests → **Seerr** → enter your Seerr address and your Jellyfin username and password, once.
- **Docker**: set `SEERR_UPSTREAM` to your Seerr address and the browser app finds it by itself (Seerr doesn't allow
  calls from other sites, so the container passes them through):

  ```sh
  docker run -d --name carpfin -p 3500:80 -e SEERR_UPSTREAM=http://192.168.1.20:5055 ghcr.io/lassodonkey/carpfin:latest
  ```
- **Nobody signs in** (optional): put `"seerr": { "urls": ["http://192.168.1.20:5055"], "apiKey": "…" }` in
  `config.json`. CarpFin then requests as the Seerr user linked to whoever is signed in to Jellyfin.

## Remote keys

| Key | Does |
|---|---|
| Arrows / OK | move / select |
| Back | go back (press it twice on Home to exit) |
| In the player: OK | play / pause |
| In the player: ← / → | back 10 s / forward 30 s (presses add up) |
| In the player: ↑ / ↓ | show the controls |

## Requirements

- A Jellyfin server (tested with Jellyfin 12).
- Fire TV or Android TV on Android 5.1 or newer (Fire TV Stick, Fire TV Cube, Chromecast with Google TV, Shield, Sony/Hisense/TCL Google TVs and others).
- LG: webOS 4 or newer (2018+ TVs). Samsung: Tizen 4 or newer (2018+ TVs).
- For the web app: any modern browser.

## Build it yourself

```sh
npm ci
npm run build              # web app → dist/
npm run dev                # web app at http://localhost:3599
android/build.sh           # TV app → android/build/carpfin.apk (needs JDK 17 + Android SDK build-tools/platform 34)
docker build -t carpfin .   # web app image
```

It's one plain-JavaScript web app (no framework). The TV app is a small full-screen WebView around it, built
without Gradle. Code is built for old TV browsers (Chromium 53+).

| Path | What |
|---|---|
| `web/src` | the app (views, player, Watch Party in `syncplay.js`, updates in `update.js`) |
| `android/` | the Fire TV / Android TV app |
| `platforms/` | LG webOS and Samsung Tizen manifests and icons (`scripts/build-webos.sh`, `scripts/build-tizen.sh`) |
| `tests/` | headless-browser tests (`smoke.mjs`, `party.mjs`) against a Jellyfin test server |

**Releasing** (maintainers): run `scripts/release.sh 0.4.1`. It tags the release, and GitHub Actions builds
`CarpFin.apk` and the Docker image. Every installed app then offers the update. The APK signing key is stored in the
repo secrets `CARPFIN_KEYSTORE_B64` and `CARPFIN_KEYSTORE_PASS`.

## Credits

CarpFin is an independent app and isn't affiliated with Jellyfin. Uses [hls.js](https://github.com/video-dev/hls.js),
[libpgs](https://github.com/Arcus92/libpgs-js) and the [Inter](https://rsms.me/inter/) font. Key art credits are in
[`web/assets/CREDITS.md`](web/assets/CREDITS.md).

MIT license. See [LICENSE](LICENSE).
