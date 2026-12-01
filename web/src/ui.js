/* global __BUILD__ */
// Shared UI: top nav, cards, rows, info block, picker modal, toast.

import { h, icon, img, clear } from './dom.js';
import * as api from './api.js';
import * as fmt from './format.js';
import { go, switchTab } from './router.js';
import { focus, pushScope, popScope, focusFirst, currentFocus, lastMoveAt } from './nav.js';

// ---------- top nav (Versionarr/Jeva pill) ----------

let libs = [];
export function setLibraries(list) {
  libs = list;
}
export function libraries() {
  return libs;
}

export function topNav(active) {
  const pill = h('nav.pill', { 'data-row': '1', 'data-edge': 'stop' });
  // moving along the bar with the remote opens each tab after a short pause (no click needed);
  // Search stays click-only since it brings up the keyboard
  let pend;
  pill.addEventListener('bf-focus', (e) => {
    clearTimeout(pend);
    const b = e.target;
    if (!b._tab || b.classList.contains('on') || Date.now() - lastMoveAt > 400) return;
    pend = setTimeout(() => {
      if (currentFocus() === b && document.body.contains(b)) switchTab(b._tab);
    }, 450);
  });
  const add = (label, hash, key, ic) => {
    const b = h('button.f.nav-link' + (key === active ? '.on' : ''), { onclick: () => go(hash), 'aria-label': label }, ic ? icon(ic) : null, ic ? null : label);
    if (key !== 'search') b._tab = hash;
    pill.appendChild(b);
    return b;
  };
  add('Search', '/search', 'search', 'search');
  add('Home', '/home', 'home');
  libs
    .filter((l) => l.CollectionType === 'movies' || l.CollectionType === 'tvshows')
    .forEach((l) => add(l.Name, '/library/' + l.Id, l.Id));
  add('Favorites', '/favorites', 'favorites');
  add('Settings', '/settings', 'settings', 'gear');
  const bar = h(
    'header.topbar',
    { 'data-anchor': 'top' },
    brand(),
    pill,
    h('div.clock', { 'data-clock': '1' }, clockText()),
  );
  return bar;
}

function clockText() {
  const d = new Date();
  let hh = d.getHours();
  const ap = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return hh + ':' + String(d.getMinutes()).padStart(2, '0') + ' ' + ap;
}
setInterval(() => {
  const els = document.querySelectorAll('[data-clock]');
  for (let i = 0; i < els.length; i++) els[i].textContent = clockText();
}, 15000);

export function brand(big) {
  return h('div.brand' + (big ? '.big' : ''), null, h('img.brand-mark', { src: 'assets/mark.svg?v=' + __BUILD__, alt: '' }), h('span.brand-word', null, 'Carp', h('em', null, 'Fin')));
}

// ---------- cards ----------

export function openItem(it) {
  if (it.Type === 'Episode') go('/item/' + it.Id);
  else if (it.Type === 'Season') go('/item/' + (it.SeriesId || it.ParentId) + '?season=' + it.Id);
  else if (it.Type === 'CollectionFolder' || it.Type === 'UserView') go('/library/' + it.Id);
  else go('/item/' + it.Id);
}

// kind: 'poster' (2:3) | 'thumb' (16:9) | 'top' (2:3 with big outlined number)
export function card(it, kind, extra) {
  extra = extra || {};
  const isThumb = kind === 'thumb';
  const src = isThumb ? api.thumbUrl(it, 560) : api.posterUrl(it, 450);
  const art = h('div.art', null, img(src, null, it.Name));
  if (!src) {
    art.classList.add('loaded');
    art.appendChild(h('div.art-name', null, fmt.title(it)));
  }
  const pct = fmt.progress(it);
  if (pct > 0 && pct < 100) art.appendChild(h('div.bar', null, h('i', { style: { width: pct + '%' } })));
  if (it.UserData && it.UserData.Played && !isThumb) art.appendChild(h('div.played', null, icon('check')));
  const c = h(
    'button.f.card.' + kind,
    { onclick: () => (extra.onclick ? extra.onclick(it) : openItem(it)), 'aria-label': fmt.title(it) },
    kind === 'top' ? h('span.rank', null, String(extra.rank)) : null,
    art,
  );
  if (isThumb) {
    const sub = it.Type === 'Episode' ? fmt.epLabel(it) + (it.Name ? ' · ' + it.Name : '') : fmt.timeLeft(it) || it.ProductionYear || '';
    // on a show's own page the show name is noise: lead with the episode
    if (extra.episodeOnly && it.Type === 'Episode')
      c.appendChild(h('div.cap', null, h('b', null, (it.IndexNumber != null ? it.IndexNumber + '. ' : '') + (it.Name || '')), h('span', null, fmt.runtime(it.RunTimeTicks) + (fmt.timeLeft(it) ? ' · ' + fmt.timeLeft(it) : ''))));
    else c.appendChild(h('div.cap', null, h('b', null, fmt.title(it)), h('span', null, sub)));
  }
  c._item = it;
  return c;
}

export function row(titleText, list, kind, opts) {
  opts = opts || {};
  const track = h('div.track', { 'data-row': '1' });
  list.forEach((it, i) => track.appendChild(card(it, kind, { rank: i + 1, onclick: opts.onclick })));
  const sec = h(
    'section.row.row-' + kind,
    { 'data-anchor': 'row' },
    h('h2.row-title', null, titleText, opts.more ? h('span.more', null, 'See All ›') : null),
    track,
  );
  return sec;
}

// ---------- info block (logo, facts, chips, overview) ----------

export function infoBlock(it, opts) {
  opts = opts || {};
  const logo = api.logoUrl(it, 800);
  const box = h('div.info');
  if (opts.overline) box.appendChild(h('div.overline', null, opts.overline));
  if (logo) {
    const l = img(logo, 'logo', it.Type === 'Episode' ? it.SeriesName : it.Name);
    l.onerror = () => l.replaceWith(h('h1.title-text', null, fmt.title(it)));
    box.appendChild(l);
  } else box.appendChild(h('h1.title-text', null, fmt.title(it)));
  if (it.Type === 'Episode') box.appendChild(h('div.ep-name', null, fmt.epLabel(it) + (it.Name ? '  ' + it.Name : '')));
  const f = fmt.facts(it);
  const g = fmt.genres(it, 3);
  if (f.length || g)
    box.appendChild(
      h(
        'div.facts',
        null,
        f.map((x, i) => [i ? h('i.dot', null, '·') : null, h('span', null, x)]),
        g ? [f.length ? h('i.dot', null, '·') : null, h('span', null, g)] : null,
      ),
    );
  const ch = fmt.chips(it);
  if (ch.length) box.appendChild(h('div.chips', null, ch.map((c) => h('span.chip', null, c))));
  if (opts.tagline && fmt.tagline(it)) box.appendChild(h('div.tagline', null, fmt.tagline(it)));
  if (it.Overview) box.appendChild(h('p.overview' + (opts.long ? '.long' : ''), null, it.Overview));
  return box;
}

// ---------- picker modal (versions, audio, subtitles) ----------

export function picker(titleText, options, onPick) {
  return new Promise((resolve) => {
    const list = h('div.pick-list', { 'data-row': 'grid' });
    let closed = false;
    const close = (val) => {
      if (closed) return;
      closed = true;
      popScope(layer);
      layer.classList.add('out');
      setTimeout(() => layer.parentNode && layer.parentNode.removeChild(layer), 200);
      resolve(val);
    };
    options.forEach((o) => {
      const b = h(
        'button.f.pick' + (o.selected ? '.sel.autofocus' : ''),
        {
          onclick: () => {
            onPick && onPick(o);
            close(o);
          },
        },
        h('span.pick-check', null, o.selected ? icon('check') : null),
        h('span.pick-text', null, h('b', null, o.label), o.sub ? h('small', null, o.sub) : null),
      );
      list.appendChild(b);
    });
    const layer = h('div.modal', { onclick: (e) => e.target === layer && close(null) }, h('div.sheet', null, h('h3', null, titleText), list));
    layer._close = () => close(null);
    document.body.appendChild(layer);
    pushScope(layer);
    focusFirst(layer);
  });
}

export function topModal() {
  const m = document.querySelectorAll('.modal:not(.out)');
  return m.length ? m[m.length - 1] : null;
}

// ---------- toast ----------

let toastEl;
let toastT;
export function toast(msg) {
  if (!toastEl) {
    toastEl = h('div.toast');
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

export function spinner() {
  return h('div.loader', null, h('i'));
}

// ---------- skeletons: grey shapes where content is coming, with a soft sheen ----------

export function skeletonRows(n, kind) {
  const wrap = h('div.sk-wrap');
  for (let r = 0; r < (n || 2); r++) {
    const track = h('div.sk-track');
    for (let i = 0; i < 8; i++) track.appendChild(h('div.sk.sk-' + (kind || 'poster')));
    wrap.appendChild(h('div.sk-row', null, h('div.sk.sk-title'), track));
  }
  return wrap;
}

export function skeletonCells(n) {
  const wrap = h('div.sk-wrap.sk-cells');
  for (let i = 0; i < (n || 14); i++) wrap.appendChild(h('div.sk.sk-poster'));
  return wrap;
}

export function skeletonInfo() {
  return h('div.sk-wrap.sk-info', null, h('div.sk.sk-over'), h('div.sk.sk-logo'), h('div.sk.sk-line.w60'), h('div.sk.sk-line'), h('div.sk.sk-line.w80'), h('div.sk-btns', null, h('div.sk.sk-btn'), h('div.sk.sk-btn.w2')));
}

export { clear, focus };
