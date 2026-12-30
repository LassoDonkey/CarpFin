// Jellyfin API client. Uses `Authorization: MediaBrowser ...` (Jellyfin 12 default; legacy auth may be off).

import { store } from './store.js';

export const APP_VERSION = __VERSION__;

export const LIST_FIELDS = 'PrimaryImageAspectRatio,ProductionYear,Overview,Genres,OfficialRating,CommunityRating,RunTimeTicks,ChildCount,ParentId';

export function platform() {
  const ua = navigator.userAgent;
  if (/BassFin-FireTV|AFT[A-Z0-9]/.test(ua)) return 'Fire TV';
  if (/BassFin-AndroidTV/.test(ua)) return 'Android TV';
  if (/Web0S|webOS/i.test(ua)) return 'LG webOS';
  if (/Tizen/i.test(ua)) return 'Samsung Tizen';
  return 'Browser';
}

export function isTV() {
  return platform() !== 'Browser' || /[?&]tv=1/.test(location.search);
}

function deviceId() {
  let id = store.get('device');
  if (!id) {
    id = 'bf-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    store.set('device', id);
  }
  return id;
}

export const session = {
  server: '',
  serverId: '',
  token: '',
  userId: '',
  userName: '',
  user: null,
};

function q(v) {
  return String(v).replace(/"/g, '');
}

export function authHeader(token) {
  let s =
    'MediaBrowser Client="CarpFin", Device="' + q(platform()) + '", DeviceId="' + q(deviceId()) + '", Version="' + APP_VERSION + '"';
  const t = token === undefined ? session.token : token;
  if (t) s += ', Token="' + q(t) + '"';
  return s;
}

function qs(query) {
  if (!query) return '';
  const parts = [];
  for (const k in query) {
    const v = query[k];
    if (v == null || v === '') continue;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(Array.isArray(v) ? v.join(',') : v));
  }
  return parts.length ? '?' + parts.join('&') : '';
}

function timeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

export async function req(path, opts) {
  opts = opts || {};
  const server = opts.server || session.server;
  const headers = { Authorization: authHeader(opts.token), Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await timeout(
    fetch(server + path + qs(opts.query), {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }),
    opts.timeout || 20000,
  );
  if (res.status === 401 && !opts.noAuthRedirect) {
    onUnauthorized();
    throw new Error('unauthorized');
  }
  if (!res.ok) {
    const err = new Error('HTTP ' + res.status);
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return null;
  const ct = res.headers.get('content-type') || '';
  return ct.indexOf('json') >= 0 ? res.json() : res.text();
}

// ---- servers ----

export function normalizeServer(s) {
  s = String(s || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  if (/^http:\/\/[^/:]+$/i.test(s)) s += ':8096';
  return s.replace(/\/web$/i, '');
}

export async function probe(server, ms) {
  const info = await req('/System/Info/Public', { server, token: '', timeout: ms || 4000, noAuthRedirect: true });
  if (!info || !info.Id) throw new Error('not a Jellyfin server');
  return info;
}

// Try every address for the same server at once; first answer wins, in list order.
export function pickFastest(servers, ms) {
  return new Promise((resolve) => {
    const results = new Array(servers.length);
    let done = 0;
    let resolved = false;
    const finish = () => {
      if (resolved) return;
      for (let i = 0; i < servers.length; i++) {
        if (results[i] === undefined) return; // wait for higher-priority answers
        if (results[i]) {
          resolved = true;
          return resolve({ server: servers[i], info: results[i] });
        }
      }
      resolved = true;
      resolve(null);
    };
    servers.forEach((s, i) => {
      probe(s, ms).then(
        (info) => {
          results[i] = info;
          done++;
          finish();
        },
        () => {
          results[i] = null;
          done++;
          finish();
        },
      );
    });
    if (!servers.length) resolve(null);
  });
}

// ---- auth ----

export function publicUsers(server) {
  return req('/Users/Public', { server, token: '', noAuthRedirect: true });
}

export function loginByName(server, user, pw) {
  return req('/Users/AuthenticateByName', {
    server,
    token: '',
    method: 'POST',
    body: { Username: user, Pw: pw || '' },
    noAuthRedirect: true,
  });
}

export function quickConnectEnabled(server) {
  return req('/QuickConnect/Enabled', { server, token: '', noAuthRedirect: true }).catch(() => false);
}

export function quickConnectInitiate(server) {
  return req('/QuickConnect/Initiate', { server, token: '', method: 'POST', noAuthRedirect: true });
}

export function quickConnectState(server, secret) {
  return req('/QuickConnect/Connect', { server, token: '', query: { secret }, noAuthRedirect: true });
}

export function quickConnectAuth(server, secret) {
  return req('/Users/AuthenticateWithQuickConnect', {
    server,
    token: '',
    method: 'POST',
    body: { Secret: secret },
    noAuthRedirect: true,
  });
}

export function logout() {
  return req('/Sessions/Logout', { method: 'POST', noAuthRedirect: true }).catch(() => null);
}

// ---- library ----

const U = () => ({ userId: session.userId });

export const me = () => req('/Users/Me').then((u) => ((session.user = u), u));
export const views = () => req('/UserViews', { query: U() }).then((r) => r.Items || []);

export const resume = () =>
  req('/UserItems/Resume', {
    query: Object.assign(U(), { Limit: 20, MediaTypes: 'Video', Fields: LIST_FIELDS, EnableImageTypes: 'Primary,Backdrop,Thumb,Logo' }),
  }).then((r) => r.Items || []);

export const nextUp = () =>
  req('/Shows/NextUp', {
    query: Object.assign(U(), { Limit: 20, Fields: LIST_FIELDS, EnableImageTypes: 'Primary,Backdrop,Thumb,Logo', EnableResumable: false }),
  }).then((r) => r.Items || []);

export const latest = (parentId, limit) =>
  req('/Items/Latest', { query: Object.assign(U(), { ParentId: parentId, Limit: limit || 20, Fields: LIST_FIELDS }) });

export function items(query) {
  return req('/Items', { query: Object.assign(U(), { Fields: LIST_FIELDS }, query) });
}

export async function byIds(ids) {
  if (!ids || !ids.length) return [];
  const r = await items({ Ids: ids.join(','), Fields: LIST_FIELDS });
  const map = {};
  (r.Items || []).forEach((i) => (map[i.Id] = i));
  return ids.map((id) => map[id]).filter(Boolean);
}

// Versionarr's Top 10 (movies + shows by viewers this week). Missing plugin = empty row.
export async function top10(type) {
  try {
    const ids = await req('/Versionarr/Top', { query: { type: type || 'All' }, noAuthRedirect: true });
    return byIds(ids || []);
  } catch (e) {
    return [];
  }
}

const itemCache = {};
export function item(id, fresh) {
  if (!fresh && itemCache[id] && Date.now() - itemCache[id].at < 60000) return itemCache[id].p;
  const p = req('/Items/' + id, { query: U() });
  itemCache[id] = { at: Date.now(), p };
  p.catch(() => delete itemCache[id]);
  return p;
}
export function forgetItem(id) {
  delete itemCache[id];
}

export const seasons = (seriesId) =>
  req('/Shows/' + seriesId + '/Seasons', { query: Object.assign(U(), { Fields: 'ChildCount' }) }).then((r) => r.Items || []);

export const episodes = (seriesId, seasonId) =>
  req('/Shows/' + seriesId + '/Episodes', {
    query: Object.assign(U(), { SeasonId: seasonId, Fields: 'Overview,RunTimeTicks,PrimaryImageAspectRatio' }),
  }).then((r) => r.Items || []);

export const similar = (id) =>
  req('/Items/' + id + '/Similar', { query: Object.assign(U(), { Limit: 16, Fields: LIST_FIELDS }) }).then((r) => r.Items || []);

export const localTrailers = (id) => req('/Items/' + id + '/LocalTrailers', { query: U() }).catch(() => []);

export const segments = (id) =>
  req('/MediaSegments/' + id, { noAuthRedirect: true })
    .then((r) => (r && r.Items) || [])
    .catch(() => []);

export function setFavorite(id, on) {
  return req('/UserFavoriteItems/' + id, { method: on ? 'POST' : 'DELETE', query: U() });
}

export function setPlayed(id, on) {
  return req('/UserPlayedItems/' + id, { method: on ? 'POST' : 'DELETE', query: U() });
}

export function search(term, limit) {
  return items({
    searchTerm: term,
    Recursive: true,
    IncludeItemTypes: 'Movie,Series,Episode',
    Limit: limit || 48,
    EnableImageTypes: 'Primary,Thumb,Backdrop',
  }).then((r) => r.Items || []);
}

// ---- playback ----

export function playbackInfo(id, body) {
  return req('/Items/' + id + '/PlaybackInfo', { method: 'POST', query: U(), body });
}

export function reportStart(body) {
  return req('/Sessions/Playing', { method: 'POST', body }).catch(() => null);
}
export function reportProgress(body) {
  return req('/Sessions/Playing/Progress', { method: 'POST', body }).catch(() => null);
}
export function reportStop(body) {
  return req('/Sessions/Playing/Stopped', { method: 'POST', body }).catch(() => null);
}
export function stopEncoding(playSessionId) {
  return req('/Videos/ActiveEncodings', { method: 'DELETE', query: { deviceId: deviceId(), playSessionId } }).catch(() => null);
}

// Sends a short report to the server's log folder (Dashboard → Logs), so playback problems on a TV can be read later.
export function clientLog(text) {
  if (!session.server || !session.token) return Promise.resolve(null);
  return timeout(
    fetch(session.server + '/ClientLog/Document', {
      method: 'POST',
      headers: { Authorization: authHeader(), 'Content-Type': 'text/plain' },
      body: '[CarpFin ' + APP_VERSION + ' · ' + platform() + ' · ' + navigator.userAgent + ']\n' + text,
    }),
    8000,
  ).catch(() => null);
}

export function getDeviceId() {
  return deviceId();
}

// ---- images (no auth needed) ----

// TVs decode images on a slow CPU: ask the server for what's on screen at 1080p, not more (the big artwork fills
// the screen, so it comes at full size)
function tvSize(n) {
  return isTV() ? Math.round(n * 0.72) : n;
}

function imgUrl(id, type, tag, opts, index) {
  if (!id || !tag) return '';
  const q = Object.assign({ tag, quality: 90 }, opts || {});
  return session.server + '/Items/' + id + '/Images/' + type + (index != null ? '/' + index : '') + qs(q);
}

export function posterUrl(it, height) {
  const o = { fillHeight: tvSize(height || 480), quality: 85 };
  if (it.Type === 'Episode' && it.SeriesPrimaryImageTag) return imgUrl(it.SeriesId, 'Primary', it.SeriesPrimaryImageTag, o);
  if (it.ImageTags && it.ImageTags.Primary) return imgUrl(it.Id, 'Primary', it.ImageTags.Primary, o);
  if (it.SeriesPrimaryImageTag) return imgUrl(it.SeriesId, 'Primary', it.SeriesPrimaryImageTag, o);
  return '';
}

export function thumbUrl(it, width) {
  const o = { fillWidth: tvSize(width || 640), quality: 85 };
  if (it.Type === 'Episode' && it.ImageTags && it.ImageTags.Primary) return imgUrl(it.Id, 'Primary', it.ImageTags.Primary, o);
  if (it.ImageTags && it.ImageTags.Thumb) return imgUrl(it.Id, 'Thumb', it.ImageTags.Thumb, o);
  if (it.ParentThumbItemId && it.ParentThumbImageTag) return imgUrl(it.ParentThumbItemId, 'Thumb', it.ParentThumbImageTag, o);
  if (it.BackdropImageTags && it.BackdropImageTags.length) return imgUrl(it.Id, 'Backdrop', it.BackdropImageTags[0], o, 0);
  if (it.ParentBackdropItemId && it.ParentBackdropImageTags && it.ParentBackdropImageTags.length)
    return imgUrl(it.ParentBackdropItemId, 'Backdrop', it.ParentBackdropImageTags[0], o, 0);
  if (it.ImageTags && it.ImageTags.Primary) return imgUrl(it.Id, 'Primary', it.ImageTags.Primary, o);
  return '';
}

export function backdropUrl(it, width) {
  const o = { maxWidth: width || 1920, quality: 90 };
  if (it.BackdropImageTags && it.BackdropImageTags.length) return imgUrl(it.Id, 'Backdrop', it.BackdropImageTags[0], o, 0);
  if (it.ParentBackdropItemId && it.ParentBackdropImageTags && it.ParentBackdropImageTags.length)
    return imgUrl(it.ParentBackdropItemId, 'Backdrop', it.ParentBackdropImageTags[0], o, 0);
  return '';
}

export function logoUrl(it, width) {
  const o = { maxWidth: width || 800 };
  if (it.ImageTags && it.ImageTags.Logo) return imgUrl(it.Id, 'Logo', it.ImageTags.Logo, o);
  if (it.ParentLogoItemId && it.ParentLogoImageTag) return imgUrl(it.ParentLogoItemId, 'Logo', it.ParentLogoImageTag, o);
  return '';
}

export function personUrl(p, height) {
  return p.PrimaryImageTag ? imgUrl(p.Id, 'Primary', p.PrimaryImageTag, { fillHeight: height || 300 }) : '';
}

export function userImageUrl(u) {
  return u && u.PrimaryImageTag ? session.server + '/Users/' + u.Id + '/Images/Primary?quality=90&fillHeight=160&tag=' + u.PrimaryImageTag : '';
}
