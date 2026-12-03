// Spotlight trailer: local Jellyfin trailer first (best on TVs), YouTube embed as fallback.
// The layer stays invisible until the video is actually playing, so a failed/blocked trailer
// just leaves the artwork up.

import { h } from './dom.js';
import * as api from './api.js';
import { settings } from './store.js';

function ytId(url) {
  const m = /(?:youtu\.be\/|v=|embed\/|shorts\/)([A-Za-z0-9_-]{11})/.exec(url || '');
  return m ? m[1] : null;
}

export async function findTrailer(item) {
  if (!item) return null;
  const target = item.Type === 'Episode' || item.Type === 'Season' ? item.SeriesId : item.Id;
  let it = item;
  if (target !== item.Id) {
    try {
      it = await api.item(target);
    } catch (e) {
      return null;
    }
  }
  if (it.LocalTrailerCount) {
    const local = await api.localTrailers(it.Id);
    if (local && local.length) return { kind: 'local', id: local[0].Id };
  }
  const yt = (it.RemoteTrailers || []).map((t) => ytId(t.Url)).filter(Boolean);
  if (yt.length) return { kind: 'youtube', id: yt[0] };
  return null;
}

// Plays into `host`. Returns a controller { stop(), mute(bool), onend, onplay }.
// The trailer always starts muted and stays invisible until it is really playing. Sound comes in
// together with the picture (reveal), so there is never audio over the still artwork.
// ctl.muted is the viewer's choice (mute button / trailerSound setting), applied from the reveal on.
const FADE_MS = 900; // matches .spot-trailer opacity transition
export function playTrailer(host, t) {
  const ctl = { onend: null, onplay: null, stopped: false, muted: !settings.get('trailerSound') };
  let el;
  let watchdog;
  let revealed = false;
  let ramp;
  let setSound = () => {}; // (on:boolean, fade:boolean) — per kind below
  const reveal = () => {
    if (revealed || ctl.stopped) return;
    revealed = true;
    clearTimeout(watchdog);
    host.classList.add('on');
    if (!ctl.muted) setSound(true, true);
    ctl.onplay && ctl.onplay();
  };
  const fail = () => {
    if (ctl.stopped) return;
    ctl.stop();
    ctl.onend && ctl.onend(false);
  };
  if (t.kind === 'local') {
    el = h('video.trailer-media', { playsinline: true, preload: 'auto' });
    el.muted = true;
    // Fire TV's WebView can report 'playing' before a frame is on screen: wait for time to move too
    const check = () => {
      if (!el.paused && el.currentTime > 0.15) reveal();
    };
    el.addEventListener('playing', check);
    el.addEventListener('timeupdate', check);
    setSound = (on, fade) => {
      clearInterval(ramp);
      if (!on) {
        el.muted = true;
        return;
      }
      if (!fade) {
        el.volume = 1;
        el.muted = false;
        return;
      }
      el.volume = 0;
      el.muted = false;
      const t0 = Date.now();
      ramp = setInterval(() => {
        const k = Math.min(1, (Date.now() - t0) / FADE_MS);
        try {
          el.volume = k;
        } catch (x) {}
        if (k >= 1) clearInterval(ramp);
      }, 50);
    };
    el.addEventListener('ended', () => {
      ctl.stop();
      ctl.onend && ctl.onend(true);
    });
    el.addEventListener('error', fail);
    // static stream; trailers are small mp4/mkv. Let the server remux to HLS if it has to.
    el.src = api.session.server + '/Videos/' + t.id + '/stream?Static=true&ApiKey=' + encodeURIComponent(api.session.token);
    host.appendChild(el);
    const p = el.play(); // muted, so autoplay is allowed everywhere
    if (p && p.catch) p.catch(fail);
  } else {
    const origin = location.protocol === 'file:' ? '' : '&origin=' + encodeURIComponent(location.origin);
    const src =
      'https://www.youtube-nocookie.com/embed/' +
      t.id +
      '?autoplay=1&controls=0&disablekb=1&fs=0&modestbranding=1&rel=0&iv_load_policy=3&playsinline=1&enablejsapi=1' +
      '&mute=1' + // always start muted; sound comes on at the reveal
      origin;
    el = h('iframe.trailer-media.yt', { src, allow: 'autoplay; encrypted-media', frameborder: '0', tabindex: '-1' });
    const send = (func, args) => {
      try {
        el.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: args || [] }), '*');
      } catch (e) {}
    };
    setSound = (on, fade) => {
      clearInterval(ramp);
      if (!on) return send('mute');
      if (!fade) {
        send('setVolume', [100]);
        return send('unMute');
      }
      send('setVolume', [0]);
      send('unMute');
      const t0 = Date.now();
      ramp = setInterval(() => {
        const k = Math.min(1, (Date.now() - t0) / FADE_MS);
        send('setVolume', [Math.round(k * 100)]);
        if (k >= 1) clearInterval(ramp);
      }, 100);
    };
    const onMsg = (e) => {
      if (e.source !== el.contentWindow) return;
      let d;
      try {
        d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch (x) {
        return;
      }
      const st = d && d.info && d.info.playerState;
      if (d && d.event === 'onError') fail();
      if (st === 1 && !revealed && !holding) {
        holding = true;
        clearTimeout(watchdog);
        // hold the art until YouTube's start chrome (big pause button, title bar, "More videos")
        // has auto-hidden: it stays ~3.5s after playback starts, even with controls=0.
        // The video plays muted meanwhile, so nothing is heard until the picture shows.
        setTimeout(reveal, 4000);
      }
      if (st === 0) {
        ctl.stop();
        ctl.onend && ctl.onend(true);
      }
    };
    let holding = false;
    window.addEventListener('message', onMsg);
    el.addEventListener('load', () => {
      try {
        el.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
      } catch (e) {}
    });
    host.appendChild(el);
    ctl._cleanup = () => window.removeEventListener('message', onMsg);
  }
  ctl.mute = (m) => {
    ctl.muted = m;
    if (revealed) setSound(!m, false); // before the reveal: just remember it
  };
  watchdog = setTimeout(fail, 12000);
  ctl.stop = () => {
    if (ctl.stopped) return;
    ctl.stopped = true;
    clearTimeout(watchdog);
    clearInterval(ramp);
    host.classList.remove('on');
    ctl._cleanup && ctl._cleanup();
    const e = el;
    setTimeout(() => {
      try {
        if (e.tagName === 'VIDEO') {
          e.pause();
          e.removeAttribute('src');
          e.load();
        }
      } catch (x) {}
      e.parentNode && e.parentNode.removeChild(e);
    }, 450);
  };
  return ctl;
}
