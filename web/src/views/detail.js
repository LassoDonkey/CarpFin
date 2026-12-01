// Title page, built like Versionarr's Jeva look: full-bleed art, logo → facts → chips → tagline →
// overview → actions (white Play pill + round glass buttons) → resume bar, then seasons/episodes,
// cast and More Like This rows.

import { h, icon, img, clear } from '../dom.js';
import * as api from '../api.js';
import * as fmt from '../format.js';
import { store } from '../store.js';
import { infoBlock, row, card, picker, toast, spinner, openItem, skeletonInfo } from '../ui.js';
import { focus, currentFocus } from '../nav.js';
import { go } from '../router.js';
import { findTrailer, playTrailer } from '../trailer.js';
import { playItem, versionSub } from './player.js';
import { openParty } from './party.js';

export function detailView(params) {
  const bg = h('div.d-bg');
  const trailerHost = h('div.d-trailer');
  const top = h('section.d-top', { 'data-anchor': 'top' });
  const body = h('div.d-body');
  const scroll = h('div.vscroll.d-scroll', { 'data-mode': 'anchor', 'data-offset': '6' }, top, body);
  const el = h('div.detail', null, bg, trailerHost, h('div.d-scrim'), scroll, h('div.d-sk', null, skeletonInfo()));
  let alive = true;
  let item = null;
  let trailer = null;
  let msId = null;

  function stopTrailer() {
    if (trailer) trailer.stop();
    trailer = null;
    el.classList.remove('trailer-on');
  }

  async function load(fresh) {
    try {
      item = await api.item(params.id, fresh);
    } catch (e) {
      clear(top).appendChild(h('div.empty', null, 'Could not load this title.'));
      return;
    }
    if (!alive) return;
    el.classList.add('ready');
    const sp = el.querySelector('.d-sk');
    sp && sp.parentNode.removeChild(sp);
    clear(bg).appendChild(img(api.backdropUrl(item, 1920), 'd-bg-img'));
    renderTop();
    renderBody();
  }

  function renderTop() {
    const keepIdx = currentFocus() && top.contains(currentFocus()) ? Array.prototype.indexOf.call(top.querySelectorAll('.f'), currentFocus()) : -1;
    clear(top);
    const ms = item.MediaSources || [];
    if (ms.length > 1) {
      const saved = store.get('ver.' + item.Id);
      msId = ms.some((m) => m.Id === saved) ? saved : ms[0].Id;
    } else msId = null;
    top.appendChild(infoBlock(item, { tagline: true, long: true }));

    const acts = h('div.actions', { 'data-row': '1', 'data-edge': 'stop' });
    const left = fmt.timeLeft(item);
    const isFolder = item.Type === 'Series' || item.Type === 'Season';
    const play = h(
      'button.f.btn.btn-play.autofocus',
      { onclick: () => playItem(item, { mediaSourceId: msId }) },
      icon('play'),
      h('span', null, left ? 'Resume' : 'Play'),
    );
    acts.appendChild(play);
    if (left)
      acts.appendChild(
        h('button.f.btn-round', { 'aria-label': 'Start Over', onclick: () => playItem(item, { fromStart: true, mediaSourceId: msId }) }, icon('back10'), h('span.lbl', null, 'Start Over')),
      );
    const tr = h('button.f.btn-round', { 'aria-label': 'Trailer', onclick: toggleTrailer }, icon('film'), h('span.lbl', null, 'Trailer'));
    acts.appendChild(tr);
    if (item.MediaType === 'Video' || isFolder)
      acts.appendChild(h('button.f.btn-round', { 'aria-label': 'Watch Party', onclick: () => openParty(item) }, icon('party'), h('span.lbl', null, 'Watch Party')));
    const ud = item.UserData || {};
    const watched = h(
      'button.f.btn-round' + (ud.Played ? '.on' : ''),
      {
        'aria-label': 'Watched',
        onclick: async () => {
          const on = !(item.UserData && item.UserData.Played);
          try {
            await api.setPlayed(item.Id, on);
            api.forgetItem(item.Id);
            toast(on ? 'Marked as watched' : 'Marked as unwatched');
            load(true);
          } catch (e) {
            toast('Could not update');
          }
        },
      },
      icon('check'),
      h('span.lbl', null, ud.Played ? 'Watched' : 'Watched?'),
    );
    acts.appendChild(watched);
    const fav = h(
      'button.f.btn-round' + (ud.IsFavorite ? '.on' : ''),
      {
        'aria-label': 'Favorite',
        onclick: async () => {
          const on = !(item.UserData && item.UserData.IsFavorite);
          try {
            await api.setFavorite(item.Id, on);
            item.UserData = Object.assign({}, item.UserData, { IsFavorite: on });
            api.forgetItem(item.Id);
            fav.classList.toggle('on', on);
            fav.replaceChild(icon(on ? 'heartOn' : 'heart'), fav.firstChild);
          } catch (e) {
            toast('Could not update');
          }
        },
      },
      icon(ud.IsFavorite ? 'heartOn' : 'heart'),
      h('span.lbl', null, 'Favorite'),
    );
    acts.appendChild(fav);
    if (ms.length > 1) {
      const cur = ms.find((m) => m.Id === msId);
      acts.appendChild(
        h(
          'button.f.btn-round',
          {
            'aria-label': 'Versions',
            onclick: () =>
              picker(
                'Choose Version',
                ms.map((m) => ({ label: m.Name || 'Version', sub: versionSub(m), value: m.Id, selected: m.Id === msId })),
              ).then((o) => {
                if (!o) return;
                msId = o.value;
                store.set('ver.' + item.Id, msId);
                renderTop();
              }),
          },
          icon('layers'),
          h('span.lbl', null, 'Versions'),
        ),
      );
    }
    void isFolder;
    top.appendChild(acts);
    if (ms.length > 1) {
      const cur = ms.find((m) => m.Id === msId);
      top.appendChild(h('div.version-line', null, 'Version: ', h('b', null, cur ? cur.Name : ''), cur ? '  ·  ' + versionSub(cur) : ''));
    }
    const pct = fmt.progress(item);
    if (left) top.appendChild(h('div.resume', null, h('div.bar', null, h('i', { style: { width: pct + '%' } })), h('span', null, left)));
    const target = keepIdx >= 0 ? top.querySelectorAll('.f')[keepIdx] : play;
    focus(target || play, { instant: true });
  }

  async function toggleTrailer() {
    if (trailer) return stopTrailer();
    const t = await findTrailer(item);
    if (!t) return toast('No trailer for this title');
    trailer = playTrailer(trailerHost, t);
    trailer.mute(false);
    trailer.onplay = () => el.classList.add('trailer-on');
    trailer.onend = () => {
      trailer = null;
      el.classList.remove('trailer-on');
    };
  }

  async function renderBody() {
    clear(body);
    if (item.Type === 'Series' || item.Type === 'Season' || item.Type === 'Episode') await renderSeasons();
    if (!alive) return;
    const cast = (item.People || []).filter((p) => p.Type === 'Actor').slice(0, 20);
    if (cast.length) {
      const track = h('div.track', { 'data-row': '1' });
      cast.forEach((p) =>
        track.appendChild(
          h(
            'button.f.person',
            { onclick: () => go('/person/' + p.Id + '?name=' + encodeURIComponent(p.Name)) },
            h('div.face', null, img(api.personUrl(p, 260), null, p.Name), h('span.initial', null, (p.Name || '?').charAt(0))),
            h('b', null, p.Name),
            h('small', null, p.Role || ''),
          ),
        ),
      );
      body.appendChild(h('section.row.row-cast', { 'data-anchor': 'row' }, h('h2.row-title', null, 'Cast & Crew'), track));
    }
    const simId = item.Type === 'Episode' || item.Type === 'Season' ? item.SeriesId : item.Id;
    const sim = await api.similar(simId).catch(() => []);
    if (!alive) return;
    if (sim.length) body.appendChild(row('More Like This', sim, 'poster'));
    body.appendChild(h('div.rows-end'));
  }

  async function renderSeasons() {
    const seriesId = item.Type === 'Series' ? item.Id : item.SeriesId;
    const list = await api.seasons(seriesId).catch(() => []);
    if (!alive || !list.length) return;
    let current = params.season || (item.Type === 'Season' ? item.Id : item.Type === 'Episode' ? item.SeasonId : null);
    if (!current) {
      // first season with something unwatched
      current = (list.find((s) => !(s.UserData && s.UserData.Played)) || list[0]).Id;
    }
    const tabs = h('div.track.tabs', { 'data-row': '1' });
    const epHost = h('div.ep-host');
    const sec = h('section.row.row-eps', { 'data-anchor': 'row' }, tabs, epHost);
    body.appendChild(sec);
    const showSeason = async (id) => {
      current = id;
      Array.prototype.forEach.call(tabs.children, (t) => t.classList.toggle('on', t._id === id));
      clear(epHost).appendChild(spinner());
      const eps = await api.episodes(seriesId, id).catch(() => []);
      if (!alive || current !== id) return;
      clear(epHost);
      const track = h('div.track', { 'data-row': '1' });
      eps.forEach((e) => {
        const c = card(e, 'thumb', { episodeOnly: true, onclick: (x) => (item.Type === 'Episode' && x.Id === item.Id ? playItem(x) : go('/item/' + x.Id)) });
        c.classList.add('ep');
        if (e.Overview) c.appendChild(h('p.ep-ov', null, e.Overview));
        if (item.Type === 'Episode' && e.Id === item.Id) c.classList.add('here');
        track.appendChild(c);
      });
      epHost.appendChild(track);
      // start the row at the next unwatched / current episode
      const startAt = eps.findIndex((e) => (item.Type === 'Episode' ? e.Id === item.Id : !(e.UserData && e.UserData.Played)));
      if (startAt > 0) {
        const target = track.children[startAt];
        track._last = target;
        setTimeout(() => {
          track.scrollLeft = Math.max(0, target.offsetLeft - (parseFloat(getComputedStyle(track).paddingLeft) || 0));
        }, 0);
      }
    };
    list.forEach((s) => {
      const t = h('button.f.tab', { onclick: () => showSeason(s.Id) }, s.Name);
      t._id = s.Id;
      t.addEventListener('bf-focus', () => {
        if (current !== s.Id) showSeason(s.Id);
      });
      tabs.appendChild(t);
    });
    tabs._last = Array.prototype.find.call(tabs.children, (t) => t._id === current);
    await showSeason(current);
  }

  load();

  return {
    el,
    manualFocus: true,
    onShow(first) {
      if (!first) {
        api.forgetItem(params.id);
        load(true);
      }
    },
    onHide() {
      stopTrailer();
    },
    onBack() {
      if (trailer) {
        stopTrailer();
        return true;
      }
      return false;
    },
    destroy() {
      alive = false;
      stopTrailer();
    },
  };
}
