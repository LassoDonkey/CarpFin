// Seerr cards + the request sheet (shared by Search and Home).

import { h, icon, img } from '../dom.js';
import { pushScope, popScope, focusFirst } from '../nav.js';
import { toast, openItem } from '../ui.js';
import * as seerr from '../seerr.js';

export function seerrCard(r) {
  const st = seerr.statusOf(r);
  const label = seerr.STATUS[st];
  const src = seerr.poster(r);
  const art = h('div.art', null, img(src, null, seerr.title(r)));
  if (!src) {
    art.classList.add('loaded');
    art.appendChild(h('div.art-name', null, seerr.title(r)));
  }
  if (label) art.appendChild(h('div.sr-badge.st-' + st, null, label));
  const c = h('button.f.card.poster.sr-card', { onclick: () => openRequest(r, c), 'aria-label': seerr.title(r) + (label ? ', ' + label : '') }, art);
  return c;
}

export function seerrRow(titleText, list) {
  const track = h('div.track', { 'data-row': '1' });
  list.forEach((r) => track.appendChild(seerrCard(r)));
  return h('section.row.row-poster', { 'data-anchor': 'row' }, h('h2.row-title', null, titleText), track);
}

// Available on the server already: open it there. Otherwise show the request sheet.
export function openRequest(r, cardEl) {
  const st = seerr.statusOf(r);
  const jfId = r.mediaInfo && r.mediaInfo.jellyfinMediaId;
  if (st === 5 && jfId) return openItem({ Id: jfId, Type: r.mediaType === 'tv' ? 'Series' : 'Movie' });

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    popScope(layer);
    layer.classList.add('out');
    setTimeout(() => layer.parentNode && layer.parentNode.removeChild(layer), 200);
  };
  const btns = h('div.sr-btns', { 'data-row': '1' });
  const note = h('div.sr-note');
  const bd = seerr.backdrop(r);
  const meta = [seerr.year(r), r.mediaType === 'tv' ? 'Series' : 'Movie', r.voteAverage ? '★ ' + Number(r.voteAverage).toFixed(1) : ''].filter(Boolean).join(' · ');
  const sheet = h(
    'div.sheet.sr-sheet',
    null,
    bd ? h('div.sr-bd', null, img(bd)) : null,
    h('div.sr-body', null, h('h3', null, seerr.title(r)), h('div.sr-meta', null, meta), r.overview ? h('p.sr-over', null, r.overview) : null, note, btns),
  );
  const layer = h('div.modal.sr-modal', { onclick: (e) => e.target === layer && close() }, sheet);
  layer._close = close;

  function done(msg) {
    toast(msg);
    if (r.mediaInfo) r.mediaInfo.status = 2;
    else r.mediaInfo = { status: 2 };
    if (cardEl) {
      const old = cardEl.querySelector('.sr-badge');
      if (old) old.parentNode.removeChild(old);
      cardEl.querySelector('.art').appendChild(h('div.sr-badge.st-2', null, 'Requested'));
    }
    close();
  }
  async function send(seasons, label) {
    btns.querySelectorAll('button').forEach((b) => (b.disabled = true));
    note.textContent = 'Requesting…';
    try {
      await seerr.request(r, seasons);
      done('Requested ' + seerr.title(r) + (label ? ' (' + label + ')' : ''));
    } catch (e) {
      btns.querySelectorAll('button').forEach((b) => (b.disabled = false));
      note.textContent = e.status === 409 ? 'Already requested.' : e.status === 403 ? 'Your Seerr account can’t request this.' : 'Request failed. Try again.';
    }
  }
  const btn = (txt, fn, cls) => h('button.f.btn.' + (cls || 'btn-glass'), { onclick: fn }, h('span', null, txt));

  if (st === 5) {
    note.textContent = 'Already on your server.';
    btns.appendChild(btn('OK', close, 'btn-play'));
  } else if (st === 2 || st === 3) {
    note.textContent = 'Already requested. It shows up on your server once it’s downloaded.';
    btns.appendChild(btn('OK', close, 'btn-play'));
  } else if (r.mediaType === 'movie') {
    btns.appendChild(h('button.f.btn.btn-play', { onclick: () => send() }, icon('plus'), h('span', null, 'Request')));
    btns.appendChild(btn('Cancel', close));
  } else {
    btns.appendChild(h('button.f.btn.btn-play', { onclick: () => send('all', 'all seasons') }, icon('plus'), h('span', null, st === 4 ? 'Request the rest' : 'Request all seasons')));
    const latest = btn('Latest season', () => send([latestSeason], 'season ' + latestSeason));
    let latestSeason = 0;
    latest.style.display = 'none';
    btns.appendChild(latest);
    btns.appendChild(btn('Cancel', close));
    seerr
      .details(r)
      .then((d) => {
        const seasons = ((d && d.seasons) || []).filter((s) => s.seasonNumber > 0);
        if (seasons.length > 1) {
          latestSeason = seasons[seasons.length - 1].seasonNumber;
          latest.querySelector('span').textContent = 'Season ' + latestSeason + ' only';
          latest.style.display = '';
        }
      })
      .catch(() => {});
  }
  document.body.appendChild(layer);
  pushScope(layer);
  focusFirst(layer);
}
