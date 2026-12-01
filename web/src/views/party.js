// Watch Party menu: start a party for a title, join one someone else started, or leave.

import * as api from '../api.js';
import * as sp from '../syncplay.js';
import { picker, toast } from '../ui.js';

const TICKS = 10000000;

// what the party should play for this item: an episode brings the rest of its season along
async function queueFor(it) {
  let target = it;
  if (it.Type === 'Series' || it.Type === 'Season') {
    const seriesId = it.Type === 'Series' ? it.Id : it.SeriesId;
    const nu = await api.req('/Shows/NextUp', { query: { userId: api.session.userId, SeriesId: seriesId, Limit: 1, EnableResumable: true } }).catch(() => null);
    target = nu && nu.Items && nu.Items[0];
    if (!target) {
      const eps = await api.episodes(seriesId, it.Type === 'Season' ? it.Id : undefined);
      target = eps.find((e) => !(e.UserData && e.UserData.Played)) || eps[0];
    }
    if (!target) return null;
  }
  const ids = [target.Id];
  if (target.Type === 'Episode' && target.SeriesId) {
    const eps = await api.episodes(target.SeriesId, target.SeasonId).catch(() => []);
    const at = eps.findIndex((e) => e.Id === target.Id);
    if (at >= 0) eps.slice(at + 1, at + 25).forEach((e) => ids.push(e.Id));
  }
  const ud = target.UserData || {};
  return { ids, start: ud.PlaybackPositionTicks && !ud.Played ? ud.PlaybackPositionTicks : 0 };
}

function stateLabel(g) {
  const n = (g.Participants || []).length;
  const s = g.State === 'Playing' ? 'watching now' : g.State === 'Paused' ? 'paused' : g.State === 'Waiting' ? 'getting ready' : 'waiting for a title';
  return n + (n === 1 ? ' person' : ' people') + ' · ' + s;
}

export async function openParty(item) {
  let groups = [];
  try {
    groups = await sp.listParties();
  } catch (e) {
    if (e && e.status === 403) return toast('Watch Party is turned off for your account on this server');
    return toast('Couldn’t reach the server');
  }
  const opts = [];
  const mine = sp.party.group;
  const name = item ? (item.Type === 'Episode' ? item.SeriesName + ' · ' + (item.Name || '') : item.Name) : '';
  if (mine) {
    if (item) opts.push({ label: 'Play this for the party', sub: name, value: 'play' });
    opts.push({ label: 'Leave ' + (mine.GroupName || 'the party'), sub: stateLabel(mine), value: 'leave' });
  } else {
    if (item) opts.push({ label: 'Start a watch party', sub: 'Friends on this server can join and watch ' + name + ' with you', value: 'new' });
    groups.forEach((g) => opts.push({ label: 'Join ' + (g.GroupName || 'watch party'), sub: stateLabel(g), value: 'join', group: g }));
    if (!opts.length) return toast('No watch parties right now. Start one from a title’s page.');
  }
  const o = await picker('Watch Party', opts);
  if (!o) return;
  try {
    if (o.value === 'leave') return sp.leaveParty();
    if (o.value === 'join') {
      await sp.joinParty(o.group.GroupId);
      if (o.group.State === 'Idle') toast('Joined. The movie starts when someone picks one.');
      return;
    }
    const q = await queueFor(item);
    if (!q) return toast('Nothing to play yet');
    if (o.value === 'new') await sp.createParty(q.ids, q.start);
    else await sp.playNow(q.ids, q.start);
  } catch (e) {
    toast(e && e.status === 403 ? 'Watch Party is turned off for your account on this server' : 'Watch party: something went wrong');
  }
}

export { TICKS };
