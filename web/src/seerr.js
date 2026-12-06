// Seerr (Jellyseerr/Overseerr) requests: find titles that aren't on the server yet and ask for them.
//
// Where it talks to Seerr (Seerr sends no CORS headers, so a plain fetch from the app is usually blocked):
//  - TV app: the Android shell's BassFinNative.http (native HTTP, no CORS)
//  - hosted web app with a proxy: config.json "seerr": { "proxy": "/seerr" } (nginx SEERR_UPSTREAM)
//  - otherwise a direct fetch (works when Seerr sits behind a proxy that allows it)
// How it signs in:
//  - config.json "seerr": { "url", "apiKey" }: the API key, acting as the Seerr user linked to the
//    signed-in Jellyfin user (X-Api-User), so requests are theirs and nobody types anything
//  - else Settings → Requests: the user's Jellyfin username + password, once (Seerr session cookie)

import * as api from './api.js';
import { store } from './store.js';

let cfg = {};
let seerrUserId = 0;
const N = window.BassFinNative;
const hasNative = !!(N && N.http);

export function configure(c) {
  cfg = c || {};
}

function saved() {
  return store.get('seerr', {}) || {};
}

function baseUrl() {
  if (cfg.proxy && !hasNative) return String(cfg.proxy).replace(/\/+$/, '');
  return String(saved().url || cfg.url || '').replace(/\/+$/, '');
}

// ---- transport ----

let seq = 0;
const waiting = {};
window.bassfinHttpDone = (id, status, cookie, body) => {
  const w = waiting[id];
  if (!w) return;
  delete waiting[id];
  w({ status, cookie, body });
};

function nativeHttp(method, url, headers, body) {
  return new Promise((resolve) => {
    const id = 's' + ++seq;
    waiting[id] = resolve;
    setTimeout(() => waiting[id] && (delete waiting[id], resolve({ status: 0, cookie: '', body: '' })), 25000);
    N.http(id, method, url, JSON.stringify(headers), body || '');
  });
}

async function call(method, path, body, opts) {
  opts = opts || {};
  const base = opts.base || baseUrl();
  if (!base) throw Object.assign(new Error('no seerr'), { status: -1 });
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const s = saved();
  if (cfg.apiKey && !opts.noKey) {
    headers['X-Api-Key'] = cfg.apiKey;
    if (seerrUserId && !opts.asAdmin) headers['X-Api-User'] = String(seerrUserId);
  } else if (s.cookie && hasNative) headers.Cookie = s.cookie;
  const payload = body !== undefined ? JSON.stringify(body) : undefined;
  let status, text, cookie;
  if (hasNative && !(cfg.proxy && base === cfg.proxy)) {
    const r = await nativeHttp(method, base + '/api/v1' + path, headers, payload);
    status = r.status;
    text = r.body;
    cookie = r.cookie;
  } else {
    let res;
    try {
      res = await fetch(base + '/api/v1' + path, { method, headers, body: payload, credentials: 'include' });
    } catch (e) {
      throw Object.assign(new Error('Seerr unreachable'), { status: 0 }); // offline, or blocked cross-origin
    }
    status = res.status;
    text = await res.text();
  }
  if (cookie && opts.keepCookie) store.set('seerr', Object.assign(saved(), { cookie }));
  if (!status) throw Object.assign(new Error('Seerr unreachable'), { status: 0 });
  if (status >= 400) throw Object.assign(new Error('HTTP ' + status), { status });
  try {
    return text ? JSON.parse(text) : null;
  } catch (e) {
    return null;
  }
}

// ---- setup ----

// true once Seerr answers and we know who we are there
let ready = null;
export function available() {
  if (ready) return ready;
  ready = (async () => {
    // several addresses for the same Seerr (LAN / tailnet / domain): first that answers wins
    if (cfg.urls && cfg.urls.length && !saved().url && !(cfg.proxy && !hasNative)) {
      const hit = await Promise.all(
        cfg.urls.map((u) =>
          call('GET', '/status', undefined, { base: u, noKey: true }).then(
            () => u,
            () => '',
          ),
        ),
      );
      cfg.url = hit.filter(Boolean)[0] || '';
    }
    // hosted web app: a /seerr proxy next to the app (Docker SEERR_UPSTREAM)?
    if (!baseUrl() && !hasNative && /^https?:/.test(location.protocol)) {
      const st = await call('GET', '/status', undefined, { base: 'seerr', noKey: true }).catch(() => null);
      if (st && st.version) cfg.proxy = 'seerr';
    }
    if (!baseUrl()) return false;
    try {
      if (cfg.apiKey && cfg.userId) {
        seerrUserId = cfg.userId; // one fixed Seerr user for everyone on this install
        return true;
      }
      if (cfg.apiKey) {
        const me = String(api.session.userId || '').replace(/-/g, '');
        const list = await call('GET', '/user?take=500', undefined, { asAdmin: true });
        const u = ((list && list.results) || []).find((x) => String(x.jellyfinUserId || '').replace(/-/g, '') === me);
        if (!u) return false;
        seerrUserId = u.id;
        return true;
      }
      const me = await call('GET', '/auth/me');
      return !!(me && me.id);
    } catch (e) {
      return false;
    }
  })();
  return ready;
}

export function reset() {
  ready = null;
  seerrUserId = 0;
}

export function managed() {
  return !!(cfg.apiKey || cfg.proxy) && !!(cfg.url || cfg.proxy || (cfg.urls && cfg.urls.length));
}

export function configuredUrl() {
  return saved().url || cfg.url || (cfg.proxy ? 'this server' : '');
}

// sign in with Jellyfin credentials (Seerr's own Jellyfin login)
export async function signIn(url, username, password) {
  url = String(url || '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) url = 'http://' + url;
  if (url && !/:\d+$/.test(url.replace(/^https?:\/\//, '')) && !/^https:/i.test(url)) url += ':5055';
  const base = cfg.proxy && !hasNative ? cfg.proxy : url;
  await call('GET', '/status', undefined, { base, noKey: true });
  await call('POST', '/auth/jellyfin', { username, password }, { base, noKey: true, keepCookie: true });
  store.set('seerr', Object.assign(saved(), { url }));
  reset();
  return available();
}

export function signOut() {
  store.del('seerr');
  reset();
}

// ---- data ----

export const STATUS = { 1: '', 2: 'Requested', 3: 'Requested', 4: 'Partly available', 5: 'Available', 6: '' };

export function statusOf(r) {
  return (r && r.mediaInfo && r.mediaInfo.status) || 1;
}

export function poster(r, w) {
  return r && r.posterPath ? 'https://image.tmdb.org/t/p/w' + (w || 342) + r.posterPath : '';
}

export function backdrop(r) {
  return r && r.backdropPath ? 'https://image.tmdb.org/t/p/w1280' + r.backdropPath : '';
}

export function title(r) {
  return r.title || r.name || '';
}

export function year(r) {
  return String(r.releaseDate || r.firstAirDate || '').slice(0, 4);
}

export async function search(q) {
  const r = await call('GET', '/search?query=' + encodeURIComponent(q).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16)) + '&page=1');
  return ((r && r.results) || []).filter((x) => x.mediaType === 'movie' || x.mediaType === 'tv');
}

export async function trending() {
  const r = await call('GET', '/discover/trending?page=1');
  return ((r && r.results) || []).filter((x) => (x.mediaType === 'movie' || x.mediaType === 'tv') && x.posterPath);
}

export function details(r) {
  return call('GET', '/' + r.mediaType + '/' + r.id);
}

// seasons: 'all' or [numbers] (TV only)
export function request(r, seasons) {
  const body = { mediaType: r.mediaType, mediaId: r.id };
  if (r.mediaType === 'tv') body.seasons = seasons || 'all';
  return call('POST', '/request', body);
}
