// In-app updates: notices a newer CarpFin and offers it in a popup.
//  - TV app from GitHub (the shell's update_repo): a newer release's APK -> "Update now" downloads it
//    and opens the Android installer
//  - hosted web app (Docker / your own server): a new build -> "Update now" reloads the page;
//    a newer APK listed in its version.json -> same download + install as above
// Checked at start, every 15 minutes and when the app comes back to the foreground. Never during playback.

import { h } from './dom.js';
import { pushScope, popScope, focusFirst } from './nav.js';
import { current } from './router.js';
import { toast } from './ui.js';
import { platform, APP_VERSION } from './api.js';

/* global __BUILD__ */
const BUILD = typeof __BUILD__ !== 'undefined' ? __BUILD__ : '';
const N = window.BassFinNative;
let shownFor = ''; // don't nag twice for the same update after "Later"
let pending = null;

function shellCode() {
  try {
    return N && N.versionCode ? Number(N.versionCode()) : 0;
  } catch (e) {
    return 0;
  }
}

function updateRepo() {
  try {
    return (N && N.updateRepo && N.updateRepo()) || '';
  } catch (e) {
    return '';
  }
}

// "v1.2.3" -> 10203 (same rule as android/build.sh)
export function versionCode(v) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? +m[1] * 10000 + +m[2] * 100 + +m[3] : 0;
}

// newest GitHub release with an .apk attached
async function fromGitHub(repo) {
  const r = await fetch('https://api.github.com/repos/' + repo + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
  if (!r.ok) return null;
  const rel = await r.json();
  const asset = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
  if (!asset || rel.draft || rel.prerelease) return null;
  return { code: versionCode(rel.tag_name), name: String(rel.tag_name).replace(/^v/, ''), url: asset.browser_download_url, notes: rel.body || '' };
}

async function check(manual) {
  const code = shellCode();
  // a shell without installUpdate() can't self-install: only offer web updates there
  const canApk = N && N.installUpdate && code > 0;
  let next = null;
  const repo = updateRepo();
  if (canApk && repo) {
    try {
      const g = await fromGitHub(repo);
      if (g && g.code > code) next = { kind: 'apk', key: 'apk' + g.code, name: g.name, url: g.url };
    } catch (e) {}
  }
  if (!next && location.protocol !== 'file:') {
    let v = null;
    try {
      v = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    } catch (e) {}
    if (v && canApk && v.apk && v.apk.code > code) {
      next = { kind: 'apk', key: 'apk' + v.apk.code, name: v.apk.name, url: new URL(v.apk.url, location.href).href };
    } else if (v && BUILD && v.build && v.build !== BUILD) {
      next = { kind: 'web', key: 'web' + v.build, name: v.version };
    }
  }
  // LG / Samsung packages can't install themselves: just say a newer release is out
  if (!next && location.protocol === 'file:' && /webOS|Tizen/.test(platform())) {
    try {
      const rel = await fetch('https://api.github.com/repos/LassoDonkey/CarpFin/releases/latest', { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
      if (rel && !rel.draft && versionCode(rel.tag_name) > versionCode(APP_VERSION)) next = { kind: 'notice', key: 'n' + rel.tag_name, name: String(rel.tag_name).replace(/^v/, '') };
    } catch (e) {}
  }
  pending = next;
  if (manual) {
    if (!next) return toast('CarpFin is up to date');
    shownFor = '';
  }
  maybeShow();
}

export function checkNow() {
  return check(true);
}

function busy() {
  const c = current();
  const hash = location.hash || '';
  return !c || hash.indexOf('#/play/') === 0 || document.querySelector('.modal:not(.out)');
}

function maybeShow() {
  if (!pending || pending.key === shownFor || busy()) return;
  shownFor = pending.key;
  const p = pending;
  const apk = p.kind === 'apk';
  const notice = p.kind === 'notice';
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    popScope(layer);
    layer.classList.add('out');
    setTimeout(() => layer.parentNode && layer.parentNode.removeChild(layer), 200);
  };
  const now = notice ? h('button.f.btn.btn-play.autofocus', { onclick: close }, 'OK') : h(
    'button.f.btn.btn-play.autofocus',
    {
      onclick: () => {
        close();
        if (apk) {
          toast('Downloading update…');
          try {
            N.installUpdate(p.url);
          } catch (e) {
            toast('Update failed');
          }
        } else {
          location.reload();
        }
      },
    },
    'Update now',
  );
  const later = notice ? null : h('button.f.btn.btn-glass', { onclick: close }, 'Later');
  const layer = h(
    'div.modal.update-modal',
    null,
    h(
      'div.sheet',
      null,
      h('h3', null, 'Update available'),
      h(
        'p.update-text',
        null,
        notice
          ? 'CarpFin ' + p.name + ' is out. Install it the same way you installed this one (carpfin.com has the steps).'
          : apk ? 'A new version of the CarpFin app' + (p.name ? ' (' + p.name + ')' : '') + ' is ready to install.' : 'A newer version of CarpFin is ready.',
      ),
      h('div.update-actions', { 'data-row': 'update' }, now, later),
    ),
  );
  layer._close = close;
  document.body.appendChild(layer);
  pushScope(layer);
  focusFirst(layer);
}

export function initUpdates() {
  window.bassfinUpdateFailed = () => toast('Update download failed. Try again later.');
  setTimeout(() => check(), 8000);
  setInterval(() => check(), 15 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });
  // an update found during playback shows once the player closes
  window.addEventListener('hashchange', () => setTimeout(maybeShow, 600));
}
