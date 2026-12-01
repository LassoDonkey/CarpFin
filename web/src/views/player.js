// Video player: direct play when the device can, HLS remux/transcode otherwise (hls.js whenever the browser has MSE —
// TV WebViews claim native HLS but often can't play Jellyfin's fMP4 streams).
// If a stream fails it steps down: direct play → server remux → safe H.264/AAC stereo, then shows a clear error.
// Remote: OK = play/pause, ←/→ = -10s/+30s (presses add up), ↑/↓ = controls, Back = hide controls / exit.

import Hls from 'hls.js/dist/hls.light.min.js';
import { PgsRenderer } from 'libpgs';
import { h, icon, clear } from '../dom.js';
import * as api from '../api.js';
import * as fmt from '../format.js';
import { settings } from '../store.js';
import { deviceProfile, caps } from '../profile.js';
import { picker, toast, spinner } from '../ui.js';
import { focus, focusFirst, currentFocus } from '../nav.js';
import { go, replace, back, current } from '../router.js';
import { bridge } from '../bridge.js';
import * as sp from '../syncplay.js';

const TICKS = 10000000;

// Open the right thing for "Play": series → next up / first episode; season → its first unwatched.
export async function playItem(it, opts) {
  opts = opts || {};
  let target = it;
  try {
    if (it.Type === 'Series' || it.Type === 'Season') {
      const seriesId = it.Type === 'Series' ? it.Id : it.SeriesId;
      const nu = await api.req('/Shows/NextUp', { query: { userId: api.session.userId, SeriesId: seriesId, Limit: 1, EnableResumable: true } });
      target = nu.Items && nu.Items[0];
      if (!target) {
        const eps = await api.episodes(seriesId, it.Type === 'Season' ? it.Id : undefined);
        target = eps.find((e) => !(e.UserData && e.UserData.Played)) || eps[0];
      }
    }
  } catch (e) {}
  if (!target) return toast('Nothing to play yet');
  let q = [];
  if (opts.fromStart) q.push('start=0');
  if (opts.mediaSourceId) q.push('ms=' + opts.mediaSourceId);
  go('/play/' + target.Id + (q.length ? '?' + q.join('&') : ''));
}

export function playerView(params) {
  const video = h('video.pv', { playsinline: true, crossorigin: 'anonymous', preload: 'auto' });

  // top: title on the left, clock + "ends at" on the right; overview shows while paused
  const titleBox = h('div.p-title');
  const pauseInfo = h('div.p-about');
  const clockEl = h('b');
  const endsEl = h('small');
  const top = h('div.osd-top', null, h('div.p-head', null, titleBox, pauseInfo), h('div.p-clock', null, clockEl, endsEl));

  // scrubber
  const buf = h('i.p-buf');
  const fill = h('i.p-fill');
  const knob = h('i.p-knob');
  const thumb = h('div.p-thumb.off');
  const bubbleTime = h('b');
  const bubble = h('div.p-bubble', null, thumb, bubbleTime);
  const track = h('div.p-track', null, buf, fill);
  const scrub = h('div.f.p-scrub', null, track, knob, bubble);
  const tCur = h('span.p-time', null, '0:00');
  const tEnd = h('span.p-time.end', null, '');
  const controls = h('div.p-controls', { 'data-row': '1', 'data-edge': 'stop' });
  const bottom = h('div.osd-bot', null, scrub, h('div.p-times', null, tCur, tEnd), controls);
  const osd = h('div.osd', null, h('div.osd-shade'), top, bottom);

  const skipBtn = h('button.f.skip.off', null, 'Skip Intro');
  const upNext = h('div.upnext.off');
  // first load: dimmed artwork + logo + thin ring; later stalls: just the ring
  const posterArt = h('div.pp-art');
  const posterMark = h('div.pp-mark');
  const poster = h('div.p-poster', null, posterArt, h('div.pp-scrim'), h('div.pp-center', null, posterMark, spinner()));
  const stall = h('div.p-stall', null, spinner());
  const errBox = h('div.p-error.off');
  const el = h('div.player.starting', null, video, poster, stall, osd, skipBtn, upNext, errBox);

  let item = null;
  let info = null; // PlaybackInfo response
  let source = null; // chosen MediaSource
  let playSessionId = null;
  let playMethod = 'DirectPlay';
  let hls = null;
  let alive = true;
  let audioIndex = null;
  let subIndex = -1;
  let offsetSec = 0; // when the server starts a transcode mid-file
  let progressTimer = null;
  let osdTimer = null;
  let clockTimer = null;
  let segs = [];
  let nextEp = null;
  let upNextShown = false;
  let seekAcc = 0;
  let seekTimer = null;
  let ended = false;
  // fallback ladder: 0 = best (direct play allowed), 1 = server remux/transcode, 2 = safe H.264 + stereo
  let level = 0;
  let startWatch = null;
  let hlsNetRetries = 0;
  let hlsMediaRetries = 0;
  let started = false; // got a first frame for this stream
  let trick = null; // trickplay info for this source
  // Watch Party: the group decides play/pause/seek; this player follows its commands
  const party = () => sp.inParty() && sp.party.itemId === params.id;
  let partyWaitReady = params.party === '1';
  let seekedCb = null;

  const now = () => offsetSec + (video.currentTime || 0);
  const duration = () => (item && item.RunTimeTicks ? item.RunTimeTicks / TICKS : video.duration || 0);

  // ---------- OSD ----------

  function showOsd(keep) {
    if (!errBox.classList.contains('off')) return;
    el.classList.add('osd-on');
    clearTimeout(osdTimer);
    if (!keep && !video.paused) osdTimer = setTimeout(hideOsd, 5000);
    const f = currentFocus();
    if (!controls.contains(f) && f !== scrub && !skipBtn.classList.contains('focused') && !upNext.contains(f)) {
      const pp = controls.querySelector('.pp');
      if (pp) focus(pp, { noScroll: true });
    }
    tickClock();
  }
  function hideOsd() {
    if (video.paused || seekAcc) return;
    el.classList.remove('osd-on');
  }

  function tickClock() {
    const d = new Date();
    clockEl.textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const left = duration() - now();
    if (left > 0 && duration()) {
      const e = new Date(Date.now() + left * 1000);
      endsEl.textContent = 'Ends at ' + e.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    } else endsEl.textContent = '';
  }

  function updateBar() {
    const d = duration();
    const t = Math.max(0, Math.min(d, now() + seekAcc));
    const p = d ? (100 * t) / d : 0;
    fill.style.width = p + '%';
    knob.style.left = p + '%';
    tCur.textContent = fmt.clock(t);
    tEnd.textContent = d ? '-' + fmt.clock(d - t) : '';
    try {
      if (video.buffered.length) buf.style.width = Math.min(100, (100 * (offsetSec + video.buffered.end(video.buffered.length - 1))) / (d || 1)) + '%';
    } catch (e) {}
    // time bubble (and trickplay frame) while seeking or when the bar has focus
    const showBubble = !!seekAcc || scrub.classList.contains('focused');
    el.classList.toggle('scrubbing', showBubble);
    if (showBubble) {
      bubbleTime.textContent = fmt.clock(t);
      bubble.style.left = Math.max(6, Math.min(94, p)) + '%';
      setThumb(t);
    }
  }

  function setThumb(t) {
    if (!trick) return thumb.classList.add('off');
    const per = trick.TileWidth * trick.TileHeight;
    const n = Math.min(trick.ThumbnailCount - 1, Math.floor((t * 1000) / trick.Interval));
    const sheet = Math.floor(n / per);
    const pos = n % per;
    const x = pos % trick.TileWidth;
    const y = Math.floor(pos / trick.TileWidth);
    thumb.classList.remove('off');
    const url =
      api.session.server + '/Videos/' + item.Id + '/Trickplay/' + trick.Width + '/' + sheet + '.jpg?MediaSourceId=' + source.Id + '&ApiKey=' + encodeURIComponent(api.session.token);
    if (thumb._url !== url) {
      thumb._url = url;
      thumb.style.backgroundImage = 'url("' + url + '")';
      thumb.style.backgroundSize = trick.TileWidth * 100 + '% ' + trick.TileHeight * 100 + '%';
    }
    thumb.style.backgroundPosition = (trick.TileWidth > 1 ? (100 * x) / (trick.TileWidth - 1) : 0) + '% ' + (trick.TileHeight > 1 ? (100 * y) / (trick.TileHeight - 1) : 0) + '%';
  }

  function pickTrickplay() {
    trick = null;
    const all = item && item.Trickplay && source && item.Trickplay[source.Id];
    if (!all) return;
    const widths = Object.keys(all)
      .map(Number)
      .sort((a, b) => a - b);
    const w = widths.find((x) => x >= 280) || widths[widths.length - 1];
    if (w) trick = Object.assign({ Width: w }, all[w]);
  }

  function ppIcon() {
    const pp = controls.querySelector('.pp');
    if (pp) clear(pp).appendChild(icon(video.paused ? 'play' : 'pause'));
    el.classList.toggle('paused', !!video.paused && started);
  }

  function buildControls() {
    const keep = currentFocus();
    const keepKey = keep && controls.contains(keep) ? keep.getAttribute('data-k') : null;
    clear(controls);
    const round = (k, ic, label, fn, cls) => {
      const b = h('button.f.pround' + (cls ? '.' + cls : ''), { 'aria-label': label, 'data-k': k, onclick: fn }, icon(ic));
      controls.appendChild(b);
      return b;
    };
    const pill = (k, ic, label, fn, value) => {
      const b = h('button.f.ppill', { 'aria-label': label, 'data-k': k, onclick: fn }, icon(ic), h('span', null, label), value ? h('em', null, value) : null);
      controls.appendChild(b);
      return b;
    };
    round('pp', video.paused ? 'play' : 'pause', 'Play/Pause', togglePlay, 'pp');
    round('b10', 'back10', 'Back 10 seconds', () => seekBy(-10));
    round('f30', 'fwd30', 'Forward 30 seconds', () => seekBy(30));
    controls.appendChild(h('div.spacer'));
    const audios = streams('Audio');
    if (audios.length > 1) {
      const a = audios.find((x) => x.Index === audioIndex);
      pill('audio', 'audio', 'Audio', pickAudio, a ? shortLang(a) : '');
    }
    const s = streams('Subtitle').find((x) => x.Index === subIndex);
    pill('subs', 'cc', 'Subtitles', pickSubs, s ? shortLang(s) : 'Off');
    if (item && item.MediaSources && item.MediaSources.length > 1) pill('ver', 'layers', 'Version', pickVersion);
    if (nextEp) pill('next', 'next', 'Next Episode', () => playNext());
    if (party()) pill('party', 'party', 'Party', partyMenu, String((sp.party.group.Participants || []).length));
    if (keepKey) {
      const b = controls.querySelector('[data-k="' + keepKey + '"]');
      if (b) focus(b, { noScroll: true });
    }
  }

  function shortLang(s) {
    const l = s.Language ? s.Language.toUpperCase().slice(0, 3) : '';
    return l || (s.DisplayTitle || '').split(' ')[0];
  }

  function streams(type) {
    return ((source && source.MediaStreams) || []).filter((s) => s.Type === type);
  }

  // ---------- loading ----------

  async function start(startSec, mediaSourceId) {
    el.classList.add('loading');
    errBox.classList.add('off');
    teardownMedia();
    started = false;
    hlsNetRetries = 0;
    hlsMediaRetries = 0;
    const maxBitrate = settings.get('maxBitrate');
    const safe = level >= 2;
    try {
      info = await api.playbackInfo(item.Id, {
        DeviceProfile: level >= 1 && !safe ? Object.assign(deviceProfile(maxBitrate), { DirectPlayProfiles: [] }) : deviceProfile(maxBitrate, { safe }),
        MaxStreamingBitrate: safe ? Math.min(maxBitrate, 20000000) : maxBitrate,
        StartTimeTicks: Math.floor(startSec * TICKS),
        AudioStreamIndex: audioIndex != null ? audioIndex : undefined,
        SubtitleStreamIndex: subIndex,
        MediaSourceId: mediaSourceId || undefined,
        EnableDirectPlay: level === 0,
        EnableDirectStream: !safe,
        EnableTranscoding: true,
        AllowVideoStreamCopy: true,
        AllowAudioStreamCopy: !safe,
        AutoOpenLiveStream: true,
      });
    } catch (e) {
      return showError('Couldn’t reach the server', 'Check that the server is on and try again.', 'PlaybackInfo: ' + (e.message || e));
    }
    if (!alive) return;
    source = (mediaSourceId && info.MediaSources.find((m) => m.Id === mediaSourceId)) || info.MediaSources[0];
    if (!source) return showError('Nothing to play', 'This title has no playable file.', 'no MediaSources');
    playSessionId = info.PlaySessionId;
    pickTrickplay();
    if (audioIndex == null) {
      audioIndex = pickAudioTrack();
      if (params._subsAuto !== false) subIndex = pickSubTrack();
      // the server built this stream for its own default track: ask again for the one we picked
      const defSub = source.DefaultSubtitleStreamIndex != null ? source.DefaultSubtitleStreamIndex : -1;
      if ((audioIndex != null && audioIndex !== source.DefaultAudioStreamIndex) || subIndex !== defSub) return start(startSec, source.Id);
    }

    const server = api.session.server;
    const token = encodeURIComponent(api.session.token);
    let url;
    offsetSec = 0;
    if (level === 0 && source.SupportsDirectPlay && !source.TranscodingUrl) {
      playMethod = 'DirectPlay';
      url =
        server + '/Videos/' + item.Id + '/stream.' + (source.Container || 'mp4').split(',')[0] + '?Static=true&mediaSourceId=' + source.Id +
        '&deviceId=' + encodeURIComponent(api.getDeviceId()) + '&ApiKey=' + token + '&PlaySessionId=' + playSessionId;
    } else if (source.TranscodingUrl) {
      playMethod = /videocodec=copy/i.test(source.TranscodingUrl) || (source.SupportsDirectStream && !/TranscodeReasons=/.test(source.TranscodingUrl)) ? 'DirectStream' : 'Transcode';
      // Use the stream itself, not the master list: for HDR titles the master also offers a slow server-side
      // SDR conversion, and hls.js picks that one on TVs whose browser doesn't report HDR.
      url = server + source.TranscodingUrl.replace('/master.m3u8', '/main.m3u8');
      if (!/ApiKey=|api_key=/i.test(url)) url += (url.indexOf('?') > 0 ? '&' : '?') + 'ApiKey=' + token;
    } else {
      return fail('no TranscodingUrl');
    }

    const isHls = /\.m3u8/i.test(url);
    if (isHls && Hls.isSupported()) {
      hls = new Hls({ startPosition: startSec, maxBufferLength: 30, maxMaxBufferLength: 60, backBufferLength: 30, enableWorker: true, fragLoadingMaxRetry: 6, manifestLoadingMaxRetry: 2 });
      hls.on(Hls.Events.ERROR, (_, d) => {
        if (!d.fatal || !hls) return;
        const what = d.type + '/' + d.details + (d.reason ? ' ' + d.reason : '') + (d.error && d.error.message ? ' ' + d.error.message : '');
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR && hlsNetRetries < 3 && !/manifest|level/i.test(d.details || '')) {
          hlsNetRetries++;
          setTimeout(() => hls && hls.startLoad(), 800 * hlsNetRetries);
        } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && hlsMediaRetries < 2) {
          if (hlsMediaRetries === 1) hls.swapAudioCodec();
          hlsMediaRetries++;
          hls.recoverMediaError();
        } else fail('hls ' + what);
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else {
      video.src = url;
      if (startSec > 0) {
        const seekOnce = () => {
          video.removeEventListener('loadedmetadata', seekOnce);
          try {
            video.currentTime = startSec;
          } catch (e) {}
        };
        video.addEventListener('loadedmetadata', seekOnce);
      }
    }
    addSubtitleTrack();
    if (party()) {
      // load paused at the party's spot; the group starts everyone together.
      // A reload mid-party (track change, fallback) rejoins where the group is now.
      whenSeeked(() => {
        markStarted();
        if (partyWaitReady) {
          partyWaitReady = false;
          sp.playerReady();
        } else sp.reapply();
      });
    } else {
      const p = video.play();
      if (p && p.catch) p.catch(() => {});
    }
    // nothing on screen after 35s: treat it as a failure and step down
    clearTimeout(startWatch);
    startWatch = setTimeout(() => {
      if (alive && !started) fail('no picture after 35s (' + playMethod + ', readyState ' + video.readyState + ')');
    }, 35000);
    api.reportStart(report());
    clearInterval(progressTimer);
    progressTimer = setInterval(() => api.reportProgress(report()), 10000);
    buildControls();
  }

  // a stream failed: log why, then try the next safer way to play it
  function fail(why) {
    if (!alive) return;
    const at = Math.max(0, now());
    const ms = source && source.Id;
    const v = source && (source.MediaStreams || []).find((s) => s.Type === 'Video');
    const a = source && (source.MediaStreams || []).find((s) => s.Index === audioIndex);
    const detail =
      'Playback failed (level ' + level + ', ' + playMethod + '): ' + why + '\n' +
      'Item: ' + (item ? fmt.title(item) + ' ' + fmt.epLabel(item) + ' ' + item.Id : '?') + '\n' +
      'Source: ' + (source ? source.Container + ' ' + (v ? v.Codec + ' ' + (v.Profile || '') + ' ' + (v.BitDepth || '') + 'bit ' + (v.VideoRangeType || '') + ' ' + v.Width + 'x' + v.Height : '') + ' / ' + (a ? a.Codec + ' ' + a.Channels + 'ch' : '') : '?') + '\n' +
      'Url: ' + ((source && source.TranscodingUrl) || 'direct').replace(/(ApiKey|api_key)=[^&]+/gi, '$1=…') + '\n' +
      'Video error: ' + (video.error ? video.error.code + ' ' + (video.error.message || '') : 'none') + '\n' +
      'Caps: ' + JSON.stringify(caps());
    api.clientLog(detail);
    if (playSessionId && playMethod !== 'DirectPlay') api.stopEncoding(playSessionId);
    clearTimeout(startWatch);
    let nextLevel = level + 1;
    if (level === 0 && playMethod !== 'DirectPlay') nextLevel = 2; // it already was a server stream
    if (nextLevel <= 2) {
      level = nextLevel;
      start(at, ms);
      return;
    }
    teardownMedia();
    showError('This video won’t play right now', 'CarpFin tried three different ways. The details were sent to your server’s log.', why);
  }

  function showError(title, text, code) {
    el.classList.remove('loading', 'osd-on');
    clearTimeout(startWatch);
    clear(errBox);
    const retry = h('button.f.btn.btn-play.autofocus', { onclick: () => ((level = 0), start(Math.max(0, now()), source && source.Id)) }, icon('play'), h('span', null, 'Try Again'));
    const leave = h('button.f.btn.btn-glass', { onclick: () => back() }, h('span', null, 'Back'));
    errBox.appendChild(
      h('div.pe-card', null, h('h2', null, title), h('p', null, text), code ? h('code', null, String(code).slice(0, 160)) : null, h('div.pe-btns', { 'data-row': '1' }, retry, leave)),
    );
    errBox.classList.remove('off');
    focus(retry, { noScroll: true });
  }

  // ---------- language choice ----------
  // Files often mark a dub as default (e.g. Italian). Prefer the user's language, then the TV's language.
  function prefLang() {
    const cfg = (api.session.user && api.session.user.Configuration) || {};
    return toIso3(cfg.AudioLanguagePreference || (navigator.language || 'en').slice(0, 2));
  }
  function pickAudioTrack() {
    const list = streams('Audio');
    const want = prefLang();
    const mine = list.filter((s) => toIso3(s.Language) === want);
    const pick = mine.find((s) => s.IsDefault) || mine[0];
    if (pick) return pick.Index;
    return source.DefaultAudioStreamIndex != null ? source.DefaultAudioStreamIndex : list[0] ? list[0].Index : null;
  }
  function pickSubTrack() {
    const cfg = (api.session.user && api.session.user.Configuration) || {};
    const mode = cfg.SubtitleMode || 'Default';
    if (mode === 'None') return -1;
    // a burned-in track means converting the whole video; skip those when that's slow (10-bit, 4K, HDR, AV1) —
    // they're still in the Subtitles menu
    const vs = streams('Video')[0];
    const heavy = vs && (vs.BitDepth > 8 || vs.Width > 2000 || (vs.VideoRangeType && vs.VideoRangeType !== 'SDR') || /av1/i.test(vs.Codec || ''));
    const subs = streams('Subtitle').filter((s) => !(heavy && s.DeliveryMethod === 'Encode'));
    const want = toIso3(cfg.SubtitleLanguagePreference || prefLang());
    const audio = streams('Audio').find((s) => s.Index === audioIndex);
    const audioLang = audio ? toIso3(audio.Language) : want;
    const inMine = subs.filter((s) => toIso3(s.Language) === want);
    if (mode === 'Always' && inMine.length) return (inMine.find((s) => !s.IsForced) || inMine[0]).Index;
    // speaking another language: show subtitles in mine
    if (audioLang && audioLang !== want && inMine.length) return (inMine.find((s) => !s.IsForced) || inMine[0]).Index;
    // same language: only forced ones (signs, foreign lines)
    const forced = subs.find((s) => s.IsForced && toIso3(s.Language) === audioLang);
    return forced ? forced.Index : -1;
  }

  // PGS (Blu-ray picture subtitles) are drawn on a canvas over the video, so the server never has to burn them in
  let pgs = null;
  let pgsCanvas = null;
  function dropPgs() {
    if (pgs) {
      try {
        pgs.dispose();
      } catch (e) {}
      pgs = null;
    }
    if (pgsCanvas && pgsCanvas.parentNode) pgsCanvas.parentNode.removeChild(pgsCanvas);
    pgsCanvas = null;
  }
  function isPgs(s) {
    return /^(pgssub|pgs|hdmv_pgs_subtitle)$/i.test((s && s.Codec) || '');
  }

  function addSubtitleTrack() {
    Array.prototype.slice.call(video.querySelectorAll('track')).forEach((t) => t.parentNode.removeChild(t));
    dropPgs();
    if (subIndex == null || subIndex < 0) return;
    const s = streams('Subtitle').find((x) => x.Index === subIndex);
    if (!s || s.DeliveryMethod !== 'External' || !s.DeliveryUrl) return; // encoded subs are burned in by the server
    const abs = (u) => {
      u = (/^https?:/.test(u) ? '' : api.session.server) + u;
      return /ApiKey=|api_key=/i.test(u) ? u : u + (u.indexOf('?') > 0 ? '&' : '?') + 'ApiKey=' + encodeURIComponent(api.session.token);
    };
    if (isPgs(s)) {
      pgsCanvas = h('canvas.p-pgs', { style: { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none' } });
      el.insertBefore(pgsCanvas, video.nextSibling);
      try {
        // main thread: no worker file to ship, and a PGS track is small enough to decode there
        pgs = new PgsRenderer({ video, canvas: pgsCanvas, mode: 'mainThread', aspectRatio: 'contain', timeOffset: offsetSec, subUrl: abs(s.DeliveryUrl) });
        // the server extracts the track from the file the first time (can take ~40s on big remuxes; cached after)
        pgs.ready.catch((e) => api.clientLog('PGS subtitles failed: ' + (e && e.message ? e.message : e)));
      } catch (e) {
        api.clientLog('PGS renderer failed: ' + (e && e.message ? e.message : e));
        dropPgs();
      }
      return;
    }
    let src = abs(s.DeliveryUrl.replace(/\/Stream\.\w+/, '/Stream.vtt'));
    const tr = h('track', { kind: 'subtitles', src, srclang: s.Language || 'und', label: s.DisplayTitle || 'Subtitles', default: true });
    video.appendChild(tr);
    tr.addEventListener('load', () => {
      if (video.textTracks[0]) video.textTracks[0].mode = 'showing';
    });
    setTimeout(() => video.textTracks[0] && (video.textTracks[0].mode = 'showing'), 300);
  }

  function report(extra) {
    return Object.assign(
      {
        ItemId: item.Id,
        MediaSourceId: source && source.Id,
        PlaySessionId: playSessionId,
        PositionTicks: Math.floor(now() * TICKS),
        IsPaused: video.paused,
        IsMuted: video.muted,
        PlayMethod: playMethod,
        AudioStreamIndex: audioIndex,
        SubtitleStreamIndex: subIndex,
        CanSeek: true,
      },
      extra || {},
    );
  }

  function teardownMedia() {
    dropPgs();
    if (hls) {
      const old = hls;
      hls = null;
      try {
        old.destroy();
      } catch (e) {}
    }
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch (e) {}
  }

  // ---------- controls ----------

  function togglePlay() {
    if (party()) {
      if (video.paused) sp.requestUnpause();
      else sp.requestPause();
      return showOsd();
    }
    if (video.paused) video.play();
    else video.pause();
    showOsd();
  }

  function seekTo(sec) {
    if (party()) {
      sp.requestSeek(Math.max(0, Math.min(duration() - 2, sec)));
      return updateBar();
    }
    localSeek(sec);
  }

  function localSeek(sec) {
    sec = Math.max(0, Math.min(duration() - 2, sec));
    if (offsetSec && sec < offsetSec) return start(sec, source && source.Id);
    try {
      video.currentTime = sec - offsetSec;
    } catch (e) {}
    updateBar();
  }

  // repeated presses add up, then one seek fires (TV remotes repeat fast)
  function seekBy(sec) {
    seekAcc += sec;
    const t = now();
    seekAcc = Math.max(-t, Math.min(duration() - 2 - t, seekAcc));
    showOsd(true);
    updateBar();
    clearTimeout(seekTimer);
    seekTimer = setTimeout(() => {
      const target = now() + seekAcc;
      seekAcc = 0;
      seekTo(target);
      showOsd();
    }, 650);
  }

  async function restartWith() {
    const at = now();
    params._subsAuto = false;
    await start(at, source && source.Id);
  }

  function pickAudio() {
    const list = streams('Audio').map((s) => ({ label: s.DisplayTitle || s.Language || 'Track ' + s.Index, value: s.Index, selected: s.Index === audioIndex }));
    picker('Audio', list).then((o) => {
      if (!o || o.value === audioIndex) return;
      audioIndex = o.value;
      restartWith();
    });
  }

  function pickSubs() {
    const list = [{ label: 'Off', value: -1, selected: subIndex < 0 }].concat(
      streams('Subtitle').map((s) => ({
        label: s.DisplayTitle || s.Language || 'Track ' + s.Index,
        sub: s.DeliveryMethod === 'Encode' ? 'Burned in by the server (slower)' : s.IsForced ? 'Forced' : '',
        value: s.Index,
        selected: s.Index === subIndex,
      })),
    );
    picker('Subtitles', list).then((o) => {
      if (!o || o.value === subIndex) return;
      const prev = streams('Subtitle').find((s) => s.Index === subIndex);
      const next = streams('Subtitle').find((s) => s.Index === o.value);
      subIndex = o.value;
      // external → external/off: just swap the track; anything burned-in needs a new stream
      const needRestart = (prev && prev.DeliveryMethod === 'Encode') || (next && next.DeliveryMethod === 'Encode');
      if (needRestart) restartWith();
      else {
        addSubtitleTrack();
        buildControls();
      }
    });
  }

  function partyMenu() {
    const g = sp.party.group;
    if (!g) return;
    const people = (g.Participants || []).map((n) => ({ label: n, sub: 'Watching', value: 'who' }));
    picker(g.GroupName || 'Watch Party', people.concat([{ label: 'Leave the party', sub: 'Keep watching on your own', value: 'leave' }])).then((o) => {
      if (o && o.value === 'leave') {
        sp.leaveParty();
        buildControls();
      }
    });
  }

  function pickVersion() {
    const list = item.MediaSources.map((m) => ({ label: m.Name || 'Version', sub: versionSub(m), value: m.Id, selected: source && m.Id === source.Id }));
    picker('Version', list).then((o) => {
      if (!o || (source && o.value === source.Id)) return;
      const at = now();
      audioIndex = null;
      subIndex = -1;
      level = 0;
      start(at, o.value);
    });
  }

  // ---------- skip intro / up next ----------

  function checkSegments() {
    const t = now();
    const intro = segs.find((s) => s.Type === 'Intro' && t >= s.StartTicks / TICKS && t < s.EndTicks / TICKS - 1);
    const mode = settings.get('skipIntro');
    if (intro && mode !== 'off') {
      if (mode === 'auto') {
        seekTo(intro.EndTicks / TICKS);
        toast('Skipped intro');
      } else if (skipBtn.classList.contains('off')) {
        skipBtn.classList.remove('off');
        skipBtn._end = intro.EndTicks / TICKS;
        if (!el.classList.contains('osd-on')) focus(skipBtn, { noScroll: true });
      }
    } else if (!skipBtn.classList.contains('off')) {
      const hadFocus = skipBtn.classList.contains('focused');
      skipBtn.classList.add('off');
      if (hadFocus) showOsd();
    }
    // up next: outro segment, or the last 25s
    if (nextEp && settings.get('autoplayNext') && !upNextShown) {
      const outro = segs.find((s) => s.Type === 'Outro');
      const d = duration();
      if ((outro && t >= outro.StartTicks / TICKS) || (d && d - t < 25)) showUpNext();
    }
  }

  skipBtn.addEventListener('click', () => {
    if (skipBtn._end) seekTo(skipBtn._end);
    skipBtn.classList.add('off');
    showOsd();
  });

  let upNextTimer = null;
  function showUpNext() {
    upNextShown = true;
    clear(upNext);
    let n = 10;
    const ring = h('i.un-count');
    const play = h('button.f.btn.btn-play.autofocus', { onclick: playNext }, icon('play'), h('span', null, 'Play Next'));
    const hide = h('button.f.btn.btn-glass', { onclick: () => cancelUpNext() }, h('span', null, 'Hide'));
    const label = h('small', null, 'Up next in 10');
    upNext.appendChild(h('div.un-art', null, h('img', { src: api.thumbUrl(nextEp, 480) }), ring));
    upNext.appendChild(
      h('div.un-text', null, label, h('b', null, (fmt.epLabel(nextEp) ? fmt.epLabel(nextEp) + '  ·  ' : '') + (nextEp.Name || '')), h('div.un-btns', { 'data-row': '1' }, play, hide)),
    );
    upNext.classList.remove('off');
    // let the bar start empty, then fill over 10s
    requestAnimationFrame(() => requestAnimationFrame(() => upNext.classList.add('run')));
    focus(play, { noScroll: true });
    upNextTimer = setInterval(() => {
      n--;
      label.textContent = 'Up next in ' + n;
      if (n <= 0) {
        clearInterval(upNextTimer);
        playNext();
      }
    }, 1000);
  }
  function cancelUpNext() {
    clearInterval(upNextTimer);
    upNext.classList.add('off');
    upNext.classList.remove('run');
    showOsd();
  }
  function playNext() {
    if (!nextEp) return;
    clearInterval(upNextTimer);
    if (party()) {
      const q = sp.party.queue;
      if (q && q.Playlist && q.PlayingItemIndex < q.Playlist.length - 1) sp.requestNext();
      else sp.playNow([nextEp.Id]);
      return;
    }
    const id = nextEp.Id;
    stopAll();
    replace('/play/' + id);
  }

  async function findNext() {
    if (item.Type !== 'Episode') return;
    try {
      const eps = await api.req('/Shows/' + item.SeriesId + '/Episodes', {
        query: { userId: api.session.userId, StartItemId: item.Id, Limit: 2, Fields: 'Overview' },
      });
      const list = (eps && eps.Items) || [];
      nextEp = list.find((e) => e.Id !== item.Id) || null;
      buildControls();
    } catch (e) {}
  }

  // ---------- video events ----------

  function markStarted() {
    const first = !started && el.classList.contains('starting');
    started = true;
    clearTimeout(startWatch);
    el.classList.remove('loading', 'starting');
    ppIcon();
    if (first) setTimeout(() => alive && showOsd(), 700);
    else if (el.classList.contains('osd-on')) showOsd();
  }
  video.addEventListener('playing', () => {
    markStarted();
    bridge.keepScreenOn(true);
    if (party()) sp.playerPlaying();
  });
  video.addEventListener('waiting', () => {
    el.classList.add('loading');
    if (party()) sp.playerWaiting();
  });
  // run fn once the video can play at its current spot (after a load or a seek)
  function whenSeeked(fn) {
    seekedCb = fn;
    checkSeeked();
  }
  function checkSeeked() {
    if (!seekedCb || video.seeking || video.readyState < 3) return;
    const fn = seekedCb;
    seekedCb = null;
    el.classList.remove('loading');
    fn();
  }
  video.addEventListener('canplay', checkSeeked);
  video.addEventListener('seeked', checkSeeked);
  video.addEventListener('canplaythrough', checkSeeked);
  video.addEventListener('pause', () => {
    ppIcon();
    showOsd(true);
    api.reportProgress(report());
    bridge.keepScreenOn(false);
  });
  video.addEventListener('play', ppIcon);
  video.addEventListener('timeupdate', () => {
    if (!seekAcc) updateBar();
    checkSegments();
    if (party()) sp.tick();
  });
  video.addEventListener('ended', () => {
    ended = true;
    ctrl.finished = true;
    if (party()) {
      const q = sp.party.queue;
      if (q && q.Playlist && q.PlayingItemIndex < q.Playlist.length - 1) return sp.playerEnded();
    }
    if (nextEp && settings.get('autoplayNext')) playNext();
    else back();
  });
  video.addEventListener('error', () => {
    if (hls || !alive || !video.getAttribute('src')) return; // hls.js reports its own errors
    fail('video element error ' + (video.error ? video.error.code + ' ' + (video.error.message || '') : ''));
  });
  el.addEventListener('click', (e) => {
    if (e.target === video || e.target.classList.contains('osd-shade')) togglePlay();
  });
  el.addEventListener('mousemove', () => showOsd());

  // the bar: focus it (↑ from the buttons) and ←/→ scrubs with a preview, OK jumps there now
  scrub._nav = {
    left: () => (seekBy(-10), true),
    right: () => (seekBy(10), true),
    up: () => true,
  };
  scrub.addEventListener('click', (e) => {
    if (e.clientX && scrub.getBoundingClientRect().width) {
      const r = track.getBoundingClientRect();
      seekTo(duration() * Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
    } else if (seekAcc) {
      clearTimeout(seekTimer);
      const target = now() + seekAcc;
      seekAcc = 0;
      seekTo(target);
    }
  });
  scrub.addEventListener('bf-focus', () => updateBar());
  el.addEventListener('bf-focus', (e) => {
    if (e.target !== scrub) el.classList.toggle('scrubbing', !!seekAcc);
  });

  // ---------- keys ----------

  function onKey(k) {
    const f = currentFocus();
    if (!errBox.classList.contains('off')) return k === 'up' || k === 'down'; // stay on the error card
    const osdOn = el.classList.contains('osd-on');
    const onSkip = f === skipBtn && !skipBtn.classList.contains('off');
    const onUpNext = !upNext.classList.contains('off');
    if (k === 'playpause') return togglePlay(), true;
    if (k === 'play') return party() ? sp.requestUnpause() : video.play(), showOsd(), true;
    if (k === 'pause') return party() ? sp.requestPause() : video.pause(), true;
    if (k === 'ff') return seekBy(30), true;
    if (k === 'rw') return seekBy(-10), true;
    if (k === 'stop') return back(), true;
    if (onUpNext || onSkip) return false; // let normal focus handling run
    if (!osdOn) {
      if (k === 'left') return seekBy(-10), true;
      if (k === 'right') return seekBy(30), true;
      if (k === 'enter') return togglePlay(), true;
      if (k === 'up' || k === 'down') return showOsd(), true;
    } else {
      showOsd(video.paused);
      if (k === 'down' && controls.contains(f)) return true;
    }
    return false;
  }

  function onBack() {
    if (!errBox.classList.contains('off')) return false;
    if (!upNext.classList.contains('off')) return cancelUpNext(), true;
    if (seekAcc) {
      clearTimeout(seekTimer);
      seekAcc = 0;
      updateBar();
      showOsd();
      return true;
    }
    if (el.classList.contains('osd-on') && !video.paused) return hideOsd(), true;
    return false;
  }

  function stopAll() {
    if (!alive) return;
    alive = false;
    clearInterval(progressTimer);
    clearInterval(upNextTimer);
    clearInterval(clockTimer);
    clearTimeout(osdTimer);
    clearTimeout(startWatch);
    if (item && source) {
      api.reportStop(report({ Failed: false }));
      if (playMethod !== 'DirectPlay') api.stopEncoding(playSessionId);
    }
    api.forgetItem(params.id);
    teardownMedia();
    bridge.keepScreenOn(false);
    sp.detach(ctrl);
    offParty();
    // leaving the player (not just switching to the party's next title) leaves the party
    if (sp.inParty())
      setTimeout(() => {
        const c = current();
        if (!(c && c.view && c.view.isPlayer)) sp.leaveParty();
      }, 400);
  }

  const ctrl = {
    itemId: params.id,
    finished: false,
    play: () => {
      const p = video.play();
      if (p && p.catch) p.catch(() => {});
    },
    pause: () => video.pause(),
    seek: (sec) => localSeek(sec),
    position: () => now(),
    paused: () => video.paused,
    setRate: (r) => {
      try {
        if (Math.abs(video.playbackRate - r) > 0.001) video.playbackRate = r;
      } catch (e) {}
    },
    whenSeeked,
    partyHold: (sec) => {
      video.pause();
      localSeek(sec);
      whenSeeked(() => sp.playerReady());
    },
    partyEnded: () => {
      try {
        video.playbackRate = 1;
      } catch (e) {}
      buildControls();
    },
  };
  if (params.party === '1') sp.attach(ctrl);
  const offParty = sp.onChange(() => alive && started && buildControls());

  // ---------- go ----------

  (async () => {
    try {
      item = await api.item(params.id, true);
    } catch (e) {
      return showError('Couldn’t load this title', 'Check that the server is on and try again.', e && e.message);
    }
    if (!alive) return;
    const logo = api.logoUrl(item, 500);
    const bd = api.backdropUrl(item, 1280) || api.thumbUrl(item, 1280);
    if (bd) {
      const im = h('img', { src: bd, alt: '' });
      im.onload = () => posterArt.classList.add('in');
      posterArt.appendChild(im);
    }
    const nameEl = () => h('b.p-name', null, fmt.title(item));
    posterMark.appendChild(logo ? h('img.pp-logo', { src: logo, alt: '', onerror: function () { this.parentNode && this.parentNode.replaceChild(nameEl(), this); } }) : nameEl());
    if (item.Type === 'Episode') posterMark.appendChild(h('div.pp-ep', null, fmt.epLabel(item) + '  ·  ' + (item.Name || '')));

    clear(titleBox);
    titleBox.appendChild(logo ? h('img.p-logo', { src: logo, alt: '' }) : nameEl());
    if (item.Type === 'Episode') titleBox.appendChild(h('div.p-ep', null, fmt.epLabel(item) + '  ·  ' + (item.Name || '')));
    const facts = [item.ProductionYear, item.OfficialRating, item.RunTimeTicks ? fmt.runtime(item.RunTimeTicks) : null].filter(Boolean).join('  ·  ');
    clear(pauseInfo);
    if (facts) pauseInfo.appendChild(h('div.pa-facts', null, facts));
    if (item.Overview) pauseInfo.appendChild(h('p', null, item.Overview));

    const ud = item.UserData || {};
    const resumeAt = params.party === '1' ? Number(params.start) || 0 : params.start === '0' ? 0 : ud.PlaybackPositionTicks ? ud.PlaybackPositionTicks / TICKS : 0;
    segs = await api.segments(item.Id);
    findNext();
    start(resumeAt, params.ms);
    clockTimer = setInterval(() => el.classList.contains('osd-on') && tickClock(), 15000);
  })();

  return {
    el,
    manualFocus: true,
    onKey,
    onBack,
    isPlayer: true,
    destroy: stopAll,
  };
}

const ISO3 = { en: 'eng', es: 'spa', fr: 'fre', fra: 'fre', de: 'ger', deu: 'ger', it: 'ita', pt: 'por', ja: 'jpn', ko: 'kor', zh: 'chi', zho: 'chi', hi: 'hin', ru: 'rus', ar: 'ara', nl: 'dut', nld: 'dut', sv: 'swe', pl: 'pol', tr: 'tur' };
function toIso3(l) {
  l = String(l || '').toLowerCase();
  return ISO3[l] || l;
}

export function versionSub(m) {
  const v = (m.MediaStreams || []).find((s) => s.Type === 'Video');
  const a = (m.MediaStreams || []).find((s) => s.Type === 'Audio');
  const parts = [];
  if (v) {
    parts.push(v.Width >= 3800 ? '4K' : v.Height >= 1000 ? '1080p' : v.Height ? v.Height + 'p' : '');
    if (v.VideoRangeType && v.VideoRangeType !== 'SDR') parts.push(v.VideoRangeType.replace(/^DOVI.*/, 'Dolby Vision'));
    if (v.Codec) parts.push(v.Codec.toUpperCase());
  }
  if (a) parts.push(a.DisplayTitle ? a.DisplayTitle.split(' - ')[0] : a.Codec);
  if (m.Size) parts.push((m.Size / 1073741824).toFixed(1) + ' GB');
  return parts.filter(Boolean).join(' · ');
}
