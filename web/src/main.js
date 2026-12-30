// CarpFin: a Jellyfin client for TVs (Fire TV, Android TV, webOS, Tizen) and the browser.

import './polyfills.js';
import * as api from './api.js';
import { store } from './store.js';
import { route, start, reset, go, back, current, depth } from './router.js';
import { move, initMouse, currentFocus, focus, focusFirst } from './nav.js';
import { setLibraries, topModal, toast } from './ui.js';
import { bridge } from './bridge.js';
import { initPerf, keyMark } from './perf.js';
import { homeView, armEntrance } from './views/home.js';
import { detailView } from './views/detail.js';
import { gridView } from './views/grid.js';
import { libraryView } from './views/library.js';
import { searchView } from './views/search.js';
import { settingsView } from './views/settings.js';
import { loginView } from './views/login.js';
import { playerView } from './views/player.js';
import { initUpdates } from './update.js';
import * as seerr from './seerr.js';

const ctx = {
  config: {},
  focus,
  onLogin(s) {
    seerr.reset();
    store.set('session', s);
    applySession(s);
    afterLogin();
  },
  async signOut() {
    await api.logout();
    store.del('session');
    Object.assign(api.session, { token: '', userId: '' });
    reset('/login');
  },
};

function applySession(s) {
  Object.assign(api.session, { server: s.server, serverId: s.serverId, token: s.token, userId: s.userId, userName: s.userName });
}

async function afterLogin() {
  api.me().catch(() => {});
  try {
    setLibraries(await api.views());
  } catch (e) {}
  reset('/home');
}

// ---------- routes ----------

route('/login', (p) => loginView(p, ctx));
route('/home', () => homeView());
route('/item/:id', (p) => detailView(p));
route('/library/:id', (p) => libraryView(p));
route('/favorites', (p) => gridView(p, 'favorites'));
route('/person/:id', (p) => gridView(p, 'person'));
route('/search', () => searchView());
route('/settings', (p) => settingsView(p, ctx));
route('/play/:id', (p) => playerView(p));

// ---------- keys ----------

const KEYMAP = {
  37: 'left',
  38: 'up',
  39: 'right',
  40: 'down',
  13: 'enter',
  27: 'back',
  461: 'back', // webOS
  10009: 'back', // Tizen
  8: 'back',
  179: 'playpause',
  10252: 'playpause',
  415: 'play',
  19: 'pause',
  413: 'stop',
  412: 'rw',
  417: 'ff',
  227: 'rw',
  228: 'ff',
};

let exitArmed = 0;

export function handleBack() {
  const m = topModal();
  if (m) {
    m._close();
    return true;
  }
  const v = current() && current().view;
  if (v && v.onBack && v.onBack()) return true;
  if (depth() > 1) {
    back();
    return true;
  }
  // at the root: first Back goes to the top of the page, second (within 2.5s) exits on TVs
  const top = v && v.el.querySelector('.btn-play, .nav-link.on');
  if (top && currentFocus() !== top && !(v.el.querySelector('.login'))) {
    focus(top, { instant: true });
    const vs = v.el.querySelector('.vscroll');
    if (vs) vs.scrollTop = 0;
    return true;
  }
  if (bridge.canExit()) {
    if (Date.now() - exitArmed < 2500) {
      bridge.exit();
      return true;
    }
    exitArmed = Date.now();
    toast('Press Back again to exit');
    return true;
  }
  return false;
}
// The Android shell calls this for the hardware Back button; returning false lets it close the app.
window.bassfinBack = () => handleBack();

document.addEventListener('keydown', (e) => {
  const k = KEYMAP[e.keyCode];
  if (!k) return;
  keyMark(e.timeStamp);
  handleKey(k, e);
});

// Native shells send media keys here (Android WebView doesn't always turn them into DOM keys).
window.bassfinKey = (k) => handleKey(k, { keyCode: 0, preventDefault() {} });

function handleKey(k, e) {
  const ae = document.activeElement;
  const typing = ae && ae.tagName === 'INPUT';
  if (k === 'back' && e.keyCode === 8 && !typing && !api.isTV()) return; // browser: Backspace isn't Back unless TV mode
  if (typing) {
    if (k === 'back' && e.keyCode === 8) return; // Backspace deletes text
    if ((k === 'left' || k === 'right') && ae.value) {
      const atStart = ae.selectionStart === 0 && ae.selectionEnd === 0;
      const atEnd = ae.selectionStart === ae.value.length;
      if ((k === 'left' && !atStart) || (k === 'right' && !atEnd)) return;
    }
    if (k === 'enter') return; // the input's own handler submits
  }
  const v = current() && current().view;
  if (v && v.onKey && !topModal() && v.onKey(k, e)) {
    e.preventDefault();
    return;
  }
  if (k === 'back') {
    if (handleBack()) e.preventDefault();
    return;
  }
  if (k === 'enter') {
    const f = currentFocus();
    if (f) {
      e.preventDefault();
      if (f.tagName === 'INPUT') f.focus();
      else f.click();
    }
    return;
  }
  if (k === 'left' || k === 'right' || k === 'up' || k === 'down') {
    e.preventDefault();
    move(k);
  }
}

// ---------- boot ----------

// config.json next to the app. Packaged TV apps run from file://, where fetch() can't read files: use XHR there.
function loadConfig() {
  return fetch('config.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(
      () =>
        new Promise((resolve) => {
          try {
            const x = new XMLHttpRequest();
            x.open('GET', 'config.json');
            x.onload = () => {
              try {
                resolve(JSON.parse(x.responseText) || {});
              } catch (e) {
                resolve({});
              }
            };
            x.onerror = () => resolve({});
            x.send();
          } catch (e) {
            resolve({});
          }
        }),
    );
}

// Samsung: media keys only reach the app once registered
function registerTizenKeys() {
  const d = window.tizen && tizen.tvinputdevice;
  if (!d) return;
  ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind'].forEach((k) => {
    try {
      d.registerKey(k);
    } catch (e) {}
  });
}

async function boot() {
  const app = document.getElementById('app');
  document.documentElement.classList.toggle('tv', api.isTV());
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) document.body.classList.add('reduce-motion');
  initMouse();
  initPerf();
  ctx.config = await loadConfig();
  registerTizenKeys();
  seerr.configure(ctx.config.seerr);
  api.setUnauthorizedHandler(() => {
    store.del('session');
    reset('/login?reason=' + encodeURIComponent('You were signed out. Sign in again.'));
  });

  const s = store.get('session');
  if (s && s.token) {
    // same server, several addresses (LAN / tailnet / domain): use whichever answers first
    const list = (s.servers && s.servers.length ? s.servers : [s.server]).concat((ctx.config.servers || []).map(api.normalizeServer));
    const uniq = list.filter((x, i) => x && list.indexOf(x) === i);
    const hit = await api.pickFastest(uniq, 3500);
    if (hit && (!s.serverId || hit.info.Id === s.serverId)) {
      s.server = hit.server;
      applySession(s);
      try {
        await api.me();
        const libs = await api.views();
        setLibraries(libs);
        await splashLanded();
        const startHash = location.hash.slice(1);
        const to = startHash && startHash !== '/login' && startHash.indexOf('/play/') !== 0 ? startHash : '/home';
        const ent = to === '/home' ? armEntrance() : null;
        start(app, to);
        // keep the logo up until the top of the home screen is really there (or it takes too long)
        if (ent) await Promise.race([ent.ready, new Promise((r) => setTimeout(r, 3000))]);
        hideSplash(ent && ent.play);
        return;
      } catch (e) {}
    }
  }
  // demo build (carpfin.com "Try it"): sign straight in to the public Jellyfin demo server
  const demo = ctx.config.demo;
  if (demo && demo.server) {
    try {
      const server = api.normalizeServer(demo.server);
      const auth = await api.loginByName(server, demo.user || 'demo', demo.pw || '');
      const sess = { server, servers: [server], serverId: auth.ServerId, token: auth.AccessToken, userId: auth.User.Id, userName: auth.User.Name };
      store.set('session', sess);
      applySession(sess);
      setLibraries(await api.views());
      await splashLanded();
      start(app, '/home');
      hideSplash();
      return;
    } catch (e) {}
  }
  await splashLanded();
  start(app, '/login');
  hideSplash();
}

// The opening (splash.js) plays until the koi lands as the logo; the first screen is built behind it while the
// wordmark rises, then it zooms through.
let landedAt = 0;
function splashLanded() {
  const p = window.carpSplash ? window.carpSplash.landed : Promise.resolve();
  return p.then((at) => (landedAt = landedAt || at || Date.now()));
}
const WORDMARK = 1100;
function hideSplash(then) {
  const sp = document.getElementById('splash');
  if (!sp) return then && then();
  const word = window.carpSplash && window.carpSplash.leave ? 400 : WORDMARK; // the shell reports in once the name is out
  const wait = document.body.classList.contains('reduce-motion') ? 0 : Math.max(0, word - (Date.now() - landedAt));
  // on Android TV the shell's opening covers the page: it fades to the page colour first, then the page fades in
  const leave = window.carpSplash && window.carpSplash.leave;
  setTimeout(() => (leave ? leave() : Promise.resolve()).then(() => {
    sp.classList.add('out');
    if (then) then();
    setTimeout(() => {
      if (window.carpSplash && window.carpSplash.warp) window.carpSplash.warp.stop();
      if (sp.parentNode) sp.parentNode.removeChild(sp);
    }, 950);
  }), wait);
}

boot().then(() => {
  if (!(ctx.config && ctx.config.demo)) initUpdates();
});
