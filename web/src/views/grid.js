// Poster grids: a library (with sort), Favorites, and a person's titles. Loads in pages as you scroll.

import { h, clear, icon } from '../dom.js';
import * as api from '../api.js';
import { store } from '../store.js';
import { topNav, card, picker, skeletonCells, libraries } from '../ui.js';
import { focus, currentFocus } from '../nav.js';

const SORTS = [
  { label: 'Recently Added', value: 'DateCreated,SortName', order: 'Descending' },
  { label: 'A – Z', value: 'SortName', order: 'Ascending' },
  { label: 'Release Date', value: 'PremiereDate,ProductionYear,SortName', order: 'Descending' },
  { label: 'Rating', value: 'CommunityRating,SortName', order: 'Descending' },
  { label: 'Random', value: 'Random', order: 'Ascending' },
];

export function gridView(params, kind) {
  const grid = h('div.grid', { 'data-row': 'grid' });
  const head = h('div.grid-head');
  const scroll = h('div.vscroll.grid-scroll', null, topNav(kind === 'library' ? params.id : kind), head, grid, h('div.rows-end'));
  const el = h('div.gridview', null, scroll);
  let alive = true;
  let start = 0;
  let total = Infinity;
  let busy = false;
  let sortI = store.get('sort.' + (params.id || kind), 0);
  let lib = null;

  function query() {
    const s = SORTS[sortI] || SORTS[0];
    if (kind === 'favorites')
      return { Recursive: true, IsFavorite: true, IncludeItemTypes: 'Movie,Series,Episode', SortBy: 'SortName', SortOrder: 'Ascending' };
    if (kind === 'person') return { Recursive: true, PersonIds: params.id, IncludeItemTypes: 'Movie,Series', SortBy: 'PremiereDate,SortName', SortOrder: 'Descending' };
    const type = lib && lib.CollectionType === 'tvshows' ? 'Series' : 'Movie';
    return { ParentId: params.id, Recursive: true, IncludeItemTypes: type, SortBy: s.value, SortOrder: s.order };
  }

  function header() {
    clear(head);
    let titleText = kind === 'favorites' ? 'Favorites' : kind === 'person' ? params.name || 'Filmography' : lib ? lib.Name : 'Library';
    head.appendChild(h('h1.grid-title', null, titleText, total !== Infinity ? h('small', null, total + ' titles') : null));
    if (kind === 'library') {
      const sortBtn = h(
        'button.f.btn.btn-glass.sm',
        {
          onclick: () =>
            picker(
              'Sort by',
              SORTS.map((s, i) => ({ label: s.label, value: i, selected: i === sortI })),
            ).then((o) => {
              if (!o || o.value === sortI) return;
              sortI = o.value;
              store.set('sort.' + params.id, sortI);
              reload();
            }),
        },
        h('span', null, 'Sort: ' + SORTS[sortI].label),
      );
      head.appendChild(h('div.grid-tools', { 'data-row': '1' }, sortBtn));
    }
  }

  async function page() {
    if (busy || start >= total || !alive) return;
    busy = true;
    try {
      const r = await api.items(Object.assign(query(), { StartIndex: start, Limit: 60 }));
      if (!alive) return;
      total = r.TotalRecordCount != null ? r.TotalRecordCount : (r.Items || []).length;
      (r.Items || []).forEach((it) => grid.appendChild(card(it, 'poster')));
      start += (r.Items || []).length;
      if (!(r.Items || []).length) total = start;
      if (start === 0) grid.appendChild(h('div.empty', null, kind === 'favorites' ? 'No favorites yet. Press ♡ on any title to add it.' : 'Nothing here yet.'));
      header();
    } catch (e) {
      if (start === 0) clear(grid).appendChild(h('div.empty', null, 'Could not load this library.'));
    }
    busy = false;
  }

  async function reload() {
    start = 0;
    total = Infinity;
    clear(grid);
    grid.appendChild(skeletonCells(14));
    await page();
    const sp = grid.querySelector('.sk-wrap');
    sp && sp.parentNode.removeChild(sp);
    const first = grid.querySelector('.card');
    const cf = currentFocus();
    if (first && !(cf && cf.classList.contains('nav-link') && el.contains(cf))) focus(first, { instant: true });
  }

  // load more when focus nears the end
  el.addEventListener('bf-focus', (e) => {
    if (!grid.contains(e.target)) return;
    const idx = Array.prototype.indexOf.call(grid.children, e.target);
    if (idx > grid.children.length - 20) page();
  });
  scroll.addEventListener('scroll', () => {
    if (scroll.scrollTop + scroll.clientHeight > scroll.scrollHeight - 600) page();
  });

  (async () => {
    if (kind === 'library') lib = libraries().find((l) => l.Id === params.id) || (await api.item(params.id).catch(() => null));
    header();
    reload();
  })();

  return {
    el,
    manualFocus: true,
    destroy() {
      alive = false;
    },
  };
}
