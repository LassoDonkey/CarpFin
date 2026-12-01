// Watch Party: Jellyfin SyncPlay. Everyone in a party watches the same title at the same moment;
// play, pause and seek from any member reach all of them. Works with jellyfin-web and other SyncPlay clients.
//
// The server is the referee: members ask it to pause/unpause/seek, it answers every member with a command
// that says what to do and *when* (server time). We keep a clock offset to the server so "when" lines up.

import * as api from './api.js';
import { toast } from './ui.js';
import { go, replace, current } from './router.js';

const TICKS = 10000000;

let ws = null;
let wsTimer = null;
let wsTries = 0;
let keepAlive = null;
let offsetMs = 0; // serverTime = Date.now() + offsetMs
let rttMs = 0;
let clockTimer = null;
let pingTimer = null;

export const party = {
  group: null, // { GroupId, GroupName, Participants, State }
  queue: null, // last PlayQueue update
  playlistItemId: '',
  itemId: '',
  lastCmd: null,
};

let player = null; // the attached player (see attach())
const listeners = [];

export function onChange(fn) {
  listeners.push(fn);
  return () => {
    const i = listeners.indexOf(fn);
    if (i >= 0) listeners.splice(i, 1);
  };
}
function changed() {
  listeners.slice().forEach((fn) => {
    try {
      fn(party);
    } catch (e) {}
  });
}

export function inParty() {
  return !!party.group;
}

// ---------- time ----------

function parseTime(s) {
  // the server sends 7 fraction digits; old TV browsers only parse up to 3
  return Date.parse(String(s).replace(/(\.\d{3})\d+/, '$1'));
}
export function serverNow() {
  return Date.now() + offsetMs;
}
function toLocal(serverMs) {
  return serverMs - offsetMs;
}
function iso(ms) {
  return new Date(ms).toISOString();
}

async function syncClock() {
  let best = null;
  for (let i = 0; i < 4; i++) {
    const t0 = Date.now();
    let r;
    try {
      r = await api.req('/GetUtcTime', { timeout: 4000, noAuthRedirect: true });
    } catch (e) {
      continue;
    }
    const t3 = Date.now();
    const t1 = parseTime(r.RequestReceptionTime);
    const t2 = parseTime(r.ResponseTransmissionTime);
    const rtt = t3 - t0 - (t2 - t1);
    const off = (t1 - t0 + (t2 - t3)) / 2;
    if (!best || rtt < best.rtt) best = { rtt, off };
  }
  if (best) {
    offsetMs = best.off;
    rttMs = best.rtt;
  }
}

// ---------- server calls ----------

const post = (path, body) => api.req('/SyncPlay/' + path, { method: 'POST', body: body || {}, noAuthRedirect: true });

export function listParties() {
  return api.req('/SyncPlay/List', { noAuthRedirect: true }).then((r) => r || []);
}

export async function createParty(itemIds, startTicks) {
  await connect();
  await post('New', { GroupName: (api.session.userName || 'CarpFin') + '’s party' });
  await waitFor(() => party.group, 5000);
  if (itemIds && itemIds.length) await post('SetNewQueue', { PlayingQueue: itemIds, PlayingItemPosition: 0, StartPositionTicks: Math.floor(startTicks || 0) });
}

export async function joinParty(groupId) {
  await connect();
  await post('Join', { GroupId: groupId });
  await waitFor(() => party.group && party.group.GroupId === groupId, 5000);
}

export function leaveParty(quiet) {
  if (!party.group) return Promise.resolve();
  const p = post('Leave').catch(() => null);
  clearGroup(quiet ? null : 'You left the watch party');
  return p;
}

// a party member's player asks the group to do something; the server answers everyone with a command
export function requestPause() {
  return post('Pause').catch(() => toast('Watch party: couldn’t pause'));
}
export function requestUnpause() {
  return post('Unpause').catch(() => toast('Watch party: couldn’t play'));
}
export function requestSeek(sec) {
  return post('Seek', { PositionTicks: Math.floor(sec * TICKS) }).catch(() => toast('Watch party: couldn’t seek'));
}
export function requestNext() {
  return post('NextItem', { PlaylistItemId: party.playlistItemId }).catch(() => null);
}
export function playNow(itemIds, startTicks) {
  return post('SetNewQueue', { PlayingQueue: itemIds, PlayingItemPosition: 0, StartPositionTicks: Math.floor(startTicks || 0) });
}
function sendBuffering(isPlaying) {
  if (!party.group || !player) return;
  post('Buffering', { When: iso(serverNow()), PositionTicks: Math.floor(player.position() * TICKS), IsPlaying: !!isPlaying, PlaylistItemId: party.playlistItemId }).catch(() => null);
}
function sendReady(isPlaying) {
  if (!party.group || !player) return;
  post('Ready', { When: iso(serverNow()), PositionTicks: Math.floor(player.position() * TICKS), IsPlaying: !!isPlaying, PlaylistItemId: party.playlistItemId }).catch(() => null);
}

function waitFor(test, ms) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    (function poll() {
      if (test()) return resolve();
      if (Date.now() - t0 > ms) return reject(new Error('timeout'));
      setTimeout(poll, 100);
    })();
  });
}

// ---------- socket ----------

export function connect() {
  if (ws && ws.readyState <= 1) return ws.readyState === 1 ? Promise.resolve() : new Promise((r) => ws.addEventListener('open', () => r()));
  if (!api.session.server || !api.session.token) return Promise.reject(new Error('signed out'));
  clearTimeout(wsTimer);
  const url = api.session.server.replace(/^http/i, 'ws') + '/socket?ApiKey=' + encodeURIComponent(api.session.token) + '&deviceId=' + encodeURIComponent(api.getDeviceId());
  const sock = new WebSocket(url);
  ws = sock;
  return new Promise((resolve, reject) => {
    sock.onopen = () => {
      wsTries = 0;
      syncClock();
      clearInterval(clockTimer);
      clockTimer = setInterval(syncClock, 60000);
      resolve();
    };
    sock.onerror = () => reject(new Error('socket'));
    sock.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch (x) {
        return;
      }
      onMessage(m);
    };
    sock.onclose = () => {
      clearInterval(keepAlive);
      if (ws !== sock) return;
      ws = null;
      // stay connected while in a party (Wi-Fi blips); otherwise reconnect when needed
      if (party.group && api.session.token) {
        wsTries++;
        wsTimer = setTimeout(() => connect().catch(() => null), Math.min(15000, 1000 * wsTries));
      }
    };
  });
}

function send(type, data) {
  try {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(data === undefined ? { MessageType: type } : { MessageType: type, Data: data }));
  } catch (e) {}
}

function onMessage(m) {
  if (m.MessageType === 'ForceKeepAlive') {
    clearInterval(keepAlive);
    const every = Math.max(10, (m.Data || 60) / 2) * 1000;
    send('KeepAlive');
    keepAlive = setInterval(() => send('KeepAlive'), every);
  } else if (m.MessageType === 'SyncPlayGroupUpdate') onGroupUpdate(m.Data || {});
  else if (m.MessageType === 'SyncPlayCommand') onCommand(m.Data || {});
}

function clearGroup(msg) {
  const was = party.group;
  party.group = null;
  party.queue = null;
  party.playlistItemId = '';
  party.itemId = '';
  party.lastCmd = null;
  clearInterval(pingTimer);
  if (was && msg) toast(msg);
  if (player) player.partyEnded();
  changed();
}

function onGroupUpdate(u) {
  const d = u.Data;
  switch (u.Type) {
    case 'GroupJoined':
      party.group = d;
      toast('Joined ' + (d.GroupName || 'the watch party'));
      clearInterval(pingTimer);
      pingTimer = setInterval(() => post('Ping', { Ping: Math.round(rttMs) }).catch(() => null), 20000);
      changed();
      break;
    case 'UserJoined':
      if (party.group) {
        party.group.Participants = (party.group.Participants || []).concat([d]);
        toast(d + ' joined the party');
        changed();
      }
      break;
    case 'UserLeft':
      if (party.group) {
        const list = (party.group.Participants || []).slice();
        const i = list.indexOf(d);
        if (i >= 0) list.splice(i, 1);
        party.group.Participants = list;
        toast(d + ' left the party');
        changed();
      }
      break;
    case 'GroupLeft':
    case 'NotInGroup':
      clearGroup(party.group ? 'Watch party ended' : null);
      break;
    case 'GroupDoesNotExist':
      clearGroup(null);
      toast('That watch party has ended');
      break;
    case 'LibraryAccessDenied':
      toast('Someone in the party can’t see this title');
      break;
    case 'StateUpdate':
      if (party.group) {
        party.group.State = d && d.State;
        changed();
      }
      break;
    case 'PlayQueue':
      onQueue(d || {});
      break;
  }
}

function onQueue(q) {
  party.queue = q;
  const it = (q.Playlist || [])[q.PlayingItemIndex];
  if (!it) {
    party.playlistItemId = '';
    party.itemId = '';
    changed();
    return;
  }
  const same = it.PlaylistItemId === party.playlistItemId;
  party.playlistItemId = it.PlaylistItemId;
  party.itemId = it.ItemId;
  changed();
  if (same && q.Reason !== 'NewPlaylist' && q.Reason !== 'SetCurrentItem') return;
  // a new title for the party: hold the group while we load it, then open (or restart) the player
  const startSec = (q.StartPositionTicks || 0) / TICKS;
  if (player && player.itemId === it.ItemId && !player.finished) {
    player.partyHold(startSec);
    sendBuffering(false);
    return;
  }
  sendBufferingSoon = true;
  const c = current();
  const path = '/play/' + it.ItemId + '?party=1&start=' + Math.floor(startSec);
  if (c && c.view && c.view.isPlayer) {
    replace(path); // swap the running player for the party's title
  } else go(path);
}
let sendBufferingSoon = false;

function onCommand(c) {
  if (!party.group) return;
  party.lastCmd = c;
  if (!player || c.PlaylistItemId !== party.playlistItemId) return;
  apply(c);
}

// ---------- player link ----------

let pendingPlay = null;
let correctedAt = 0;
let quietUntil = 0;

// ctrl: { itemId, play(), pause(), seek(sec), position(), paused(), canSeek(), partyHold(sec), partyEnded(), setRate(r) }
export function attach(ctrl) {
  player = ctrl;
  if (sendBufferingSoon) {
    sendBufferingSoon = false;
    sendBuffering(false);
  }
}
export function detach(ctrl) {
  if (player !== ctrl) return;
  player = null;
  clearTimeout(pendingPlay);
}

// the attached player finished loading at the requested spot (paused)
export function playerReady() {
  if (!player) return;
  sendReady(false);
}
// the attached player stalled / recovered mid-playback
let bufTimer = null;
let bufSent = false;
export function playerWaiting() {
  if (!player || Date.now() < quietUntil || !party.lastCmd || party.lastCmd.Command !== 'Unpause') return;
  clearTimeout(bufTimer);
  bufTimer = setTimeout(() => {
    bufSent = true;
    sendBuffering(true);
  }, 1200);
}
export function playerPlaying() {
  clearTimeout(bufTimer);
  if (bufSent) {
    bufSent = false;
    sendReady(true);
  }
}
export function reapply() {
  if (player && party.lastCmd && party.lastCmd.PlaylistItemId === party.playlistItemId) apply(party.lastCmd);
}
export function playerEnded() {
  return requestNext();
}

function apply(c) {
  clearTimeout(pendingPlay);
  const pos = (c.PositionTicks || 0) / TICKS;
  const when = toLocal(parseTime(c.When));
  quietUntil = Date.now() + 2500;
  if (c.Command === 'Unpause') {
    const delay = when - Date.now();
    if (delay > 0) {
      if (Math.abs(player.position() - pos) > 0.5) player.seek(pos);
      pendingPlay = setTimeout(() => player && player.play(), delay);
    } else {
      const target = pos - delay / 1000;
      if (Math.abs(player.position() - target) > 0.5) player.seek(target);
      player.play();
    }
    correctedAt = Date.now();
  } else if (c.Command === 'Pause') {
    player.pause();
    if (Math.abs(player.position() - pos) > 0.3) player.seek(pos);
  } else if (c.Command === 'Seek') {
    player.pause();
    player.seek(pos);
    // tell the group once we're loaded at the new spot
    player.whenSeeked(() => sendReady(false));
  } else if (c.Command === 'Stop') {
    player.pause();
  }
}

// called on timeupdate: keep in step with the group (small drift = speed up/slow down, big = jump)
export function tick() {
  const c = party.lastCmd;
  if (!player || !c || c.Command !== 'Unpause' || player.paused() || c.PlaylistItemId !== party.playlistItemId) return;
  const now = Date.now();
  if (now - correctedAt < 3000) return;
  const expected = (c.PositionTicks || 0) / TICKS + (serverNow() - parseTime(c.When)) / 1000;
  const diff = player.position() - expected; // + = we're ahead
  if (Math.abs(diff) > 2) {
    correctedAt = now;
    quietUntil = now + 3000;
    player.setRate(1);
    player.seek(expected + 0.3);
  } else if (Math.abs(diff) > 0.15) {
    correctedAt = now;
    // close the gap over ~3 s
    player.setRate(Math.max(0.9, Math.min(1.1, 1 - diff / 3)));
  } else player.setRate(1);
}

export function ping() {
  return rttMs;
}
