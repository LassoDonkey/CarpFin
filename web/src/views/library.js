// A Movies / Shows library. Two ways in:
//  Browse     — streaming-app rows: Continue Watching, Recently Added, New Releases, Haven't Seen Yet,
//               Top Rated, then one row per big genre.
//  All Titles — the whole library as a grid, with sort chips, filters (Unwatched / Favorites) and a genre pick.

import { h, clear } from '../dom.js';
import * as api from '../api.js';
import { store } from '../store.js';
import { topNav, card, row, picker, skeletonCells, skeletonRows, libraries } from '../ui.js';
import { focus, currentFocus } from '../nav.js';

const SORTS = [
  { label: 'Recently Added', value: 'DateCreated,SortName', order: 'Descending' },
  { label: 'A – Z', value: 'SortName', order: 'Ascending' },
  { label: 'Year', value: 'PremiereDate,ProductionYear,SortName', order: 'Descending' },
  { label: 'Rating', value: 'CommunityRating,SortName', order: 'Descending' },
];
const FILTERS = [
  { label: 'All', q: {} },
  { label: 'Unwatched', q: { Filters: 'IsUnplayed' } },
  { label: 'Favorites', q: { Filters: 'IsFavorite' } },
];


// ---------- spawn-in: rows rise in one after another, posters ripple in left to right ----------
// Only opacity + transform (cheap on TVs). Cards past the first screenful skip the stagger.
function spawnRow(sec, i) {
  const d = Math.min(i, 6) * 90;
  sec.classList.add('spawn');
  sec.style.animationDelay = d + 'ms';
  const cards = sec.querySelectorAll('.card');
  for (let j = 0; j < cards.length && j < 9; j++) {
    cards[j].classList.add('spawn-card');
    cards[j].style.animationDelay = d + 60 + j * 45 + 'ms';
  }
  return sec;
}
function spawnGrid(cards) {
  // diagonal wave from the top-left; row/column read from layout, so it fits any TV size
  const top0 = cards.length ? cards[0].offsetTop : 0;
  let perRow = 0;
  while (perRow < cards.length && cards[perRow].offsetTop === top0) perRow++;
  perRow = perRow || 1;
  cards.forEach((c, i) => {
    c.classList.add('spawn-card');
    c.style.animationDelay = Math.min((i % perRow) + Math.floor(i / perRow) * 2, 16) * 40 + 'ms';
  });
}

export function libraryView(params) {
  const id = params.id;
  const key = 'lib.' + id;
  const st = Object.assign({ mode: 'browse', sort: 0, filter: 0, genre: '' }, store.get(key, {}));
  const save = () => store.set(key, st);

  const head = h('div.grid-head.lib-head');
  const body = h('div.lib-body');
  const scroll = h('div.vscroll.grid-scroll', null, topNav(id), head, body, h('div.rows-end'));
  const el = h('div.gridview.libview', null, scroll);
  let alive = true;
  let lib = null;
  let type = 'Movie';
  let total = null;
  let genres = null;

  // ---------- header: title, Browse / All Titles, and (in All Titles) the sort + filter chips ----------

  function chip(label, on, onclick) {
    return h('button.f.chip-btn' + (on ? '.on' : ''), { onclick }, label);
  }

  function header() {
    clear(head);
    head.appendChild(h('h1.grid-title', null, lib ? lib.Name : 'Library', total != null ? h('small', null, total + ' titles') : null));
    const tabs = h(
      'div.lib-tabs',
      { 'data-row': '1' },
      chip('Browse', st.mode === 'browse', () => setMode('browse')),
      chip('All Titles', st.mode === 'all', () => setMode('all')),
    );
    head.appendChild(tabs);
    if (st.mode !== 'all') return;
    const tools = h('div.lib-tools', { 'data-row': '1' });
    SORTS.forEach((s, i) =>
      tools.appendChild(
        chip(s.label, i === st.sort, () => {
          if (st.sort === i) return;
          st.sort = i;
          save();
          refreshAll();
        }),
      ),
    );
    tools.appendChild(h('span.lib-sep'));
    FILTERS.forEach((f, i) =>
      tools.appendChild(
        chip(f.label, i === st.filter, () => {
          if (st.filter === i) return;
          st.filter = i;
          save();
          refreshAll();
        }),
      ),
    );
    tools.appendChild(h('span.lib-sep'));
    tools.appendChild(chip(st.genre ? 'Genre: ' + st.genre : 'All Genres', !!st.genre, pickGenre));
    head.appendChild(tools);
  }

  async function pickGenre() {
    const list = await loadGenres();
    const o = await picker(
      'Genre',
      [{ label: 'All Genres', value: '', selected: !st.genre }].concat(list.map((g) => ({ label: g.Name, value: g.Name, selected: g.Name === st.genre }))),
    );
    if (!o || o.value === st.genre) return;
    st.genre = o.value;
    save();
    refreshAll();
  }

  function setMode(m) {
    if (st.mode === m) return;
    st.mode = m;
    save();
    keepFocus(header);
    render(true);
  }

  // keep focus on the chip that was pressed after the header re-renders
  function keepFocus(fn) {
    const f = currentFocus();
    const label = f && head.contains(f) ? f.textContent : '';
    fn();
    if (!label) return;
    const isGenre = (t) => t.indexOf('Genre') >= 0;
    const again = Array.prototype.find.call(head.querySelectorAll('.chip-btn'), (b) => b.textContent === label || (isGenre(label) && isGenre(b.textContent)));
    if (again) focus(again, { instant: true, noScroll: true });
  }
  function refreshAll() {
    keepFocus(header);
    render(true);
  }

  // ---------- data ----------

  const base = () => ({ ParentId: id, Recursive: true, IncludeItemTypes: type });

  function loadGenres() {
    if (genres) return Promise.resolve(genres);
    return api
      .req('/Genres', { query: { UserId: api.session.userId, ParentId: id, IncludeItemTypes: type, SortBy: 'SortName' } })
      .then((r) => (genres = r.Items || []))
      .catch(() => (genres = []));
  }

  const list = (q) => api.items(Object.assign(base(), q)).then((r) => r.Items || [], () => []);

  // ---------- Browse ----------

  async function browse(seq) {
    clear(body).appendChild(skeletonRows(3));
    const tv = type === 'Series';
    const [resumeL, recent, fresh, unseen, top] = await Promise.all([
      api
        .items({ ParentId: id, Recursive: true, IncludeItemTypes: tv ? 'Episode' : 'Movie', Filters: 'IsResumable', SortBy: 'DatePlayed', SortOrder: 'Descending', Limit: 16 })
        .then((r) => r.Items || [], () => []),
      list({ SortBy: 'DateCreated,SortName', SortOrder: 'Descending', Limit: 20 }),
      list({ SortBy: 'PremiereDate,ProductionYear', SortOrder: 'Descending', Limit: 20 }),
      list({ Filters: 'IsUnplayed', SortBy: 'Random', Limit: 20 }),
      list({ SortBy: 'CommunityRating,SortName', SortOrder: 'Descending', Limit: 20, MinCommunityRating: 6 }),
    ]);
    if (!alive || seq !== renderSeq) return;
    clear(body);
    let n = 0;
    const put = (sec) => body.appendChild(spawnRow(sec, n++));
    const add = (title, items, kind) => items.length >= 3 && put(row(title, items, kind || 'poster'));
    if (resumeL.length) put(row('Continue Watching', resumeL, 'thumb'));
    add('Recently Added', recent);
    add('New Releases', fresh);
    add(tv ? 'Shows You Haven’t Started' : 'Haven’t Seen Yet', unseen);
    add('Top Rated', top);
    if (!body.children.length) body.appendChild(h('div.empty', null, 'Nothing here yet.'));
    focusContent();

    // genre rows: the library's biggest genres, each with its best-rated titles
    const gs = await loadGenres();
    if (!alive || seq !== renderSeq || !gs.length) return;
    const rows = await Promise.all(
      gs.slice(0, 24).map((g) =>
        api
          .items(Object.assign(base(), { Genres: g.Name, SortBy: 'CommunityRating,SortName', SortOrder: 'Descending', Limit: 20 }))
          .then((r) => ({ name: g.Name, items: r.Items || [], n: r.TotalRecordCount || 0 }), () => ({ name: g.Name, items: [], n: 0 })),
      ),
    );
    if (!alive || seq !== renderSeq) return;
    rows
      .filter((r) => r.items.length >= 4)
      .sort((a, b) => b.n - a.n)
      .slice(0, 10)
      .forEach((r, i) => body.appendChild(spawnRow(row(r.name, r.items, 'poster'), Math.min(i, 2))));
  }

  // ---------- All Titles (paged grid) ----------

  let grid = null;
  let start = 0;
  let more = true;
  let busy = false;

  function allQuery() {
    const s = SORTS[st.sort] || SORTS[0];
    const q = Object.assign(base(), { SortBy: s.value, SortOrder: s.order }, (FILTERS[st.filter] || FILTERS[0]).q);
    if (st.genre) q.Genres = st.genre;
    return q;
  }

  async function page(seq) {
    if (busy || !more || !alive) return;
    busy = true;
    try {
      const r = await api.items(Object.assign(allQuery(), { StartIndex: start, Limit: 60 }));
      if (!alive || seq !== renderSeq) return;
      const its = r.Items || [];
      const sk = grid.querySelector('.sk-wrap');
      sk && grid.removeChild(sk);
      const first = !grid.querySelector('.card');
      const made = its.map((it) => grid.appendChild(card(it, 'poster')));
      if (first) spawnGrid(made);
      start += its.length;
      more = its.length === 60;
      if (start === 0) grid.appendChild(h('div.empty', null, 'No titles match.'));
    } catch (e) {
      if (start === 0) clear(grid).appendChild(h('div.empty', null, 'Could not load this library.'));
    }
    busy = false;
  }

  async function all(seq) {
    grid = h('div.grid', { 'data-row': 'grid' }, skeletonCells(14));
    clear(body).appendChild(grid);
    start = 0;
    more = true;
    busy = false;
    await page(seq);
    if (seq === renderSeq) focusContent();
  }

  el.addEventListener('bf-focus', (e) => {
    if (st.mode !== 'all' || !grid || !grid.contains(e.target)) return;
    const idx = Array.prototype.indexOf.call(grid.children, e.target);
    if (idx > grid.children.length - 20) page(renderSeq);
  });
  scroll.addEventListener('scroll', () => {
    if (st.mode === 'all' && scroll.scrollTop + scroll.clientHeight > scroll.scrollHeight - 600) page(renderSeq);
  });

  // ---------- render ----------

  let renderSeq = 0;
  let wantFocus = false;
  function render(fromTabs) {
    renderSeq++;
    wantFocus = !fromTabs;
    return st.mode === 'all' ? all(renderSeq) : browse(renderSeq);
  }

  // first load lands on the content, unless the user is moving along the top bar or the chips
  function focusContent() {
    const cf = currentFocus();
    if (cf && el.contains(cf) && (cf.classList.contains('nav-link') || head.contains(cf))) return;
    if (!wantFocus && cf && el.contains(cf)) return;
    const first = body.querySelector('.card');
    if (first) focus(first, { instant: true });
  }

  (async () => {
    lib = libraries().find((l) => l.Id === id) || (await api.item(id).catch(() => null));
    if (!alive) return;
    type = lib && lib.CollectionType === 'tvshows' ? 'Series' : 'Movie';
    header();
    render(false);
    api
      .items(Object.assign(base(), { Limit: 0 }))
      .then((r) => {
        total = r.TotalRecordCount;
        if (alive) {
          const t = head.querySelector('.grid-title');
          if (t && total != null) clear(t).appendChild(document.createTextNode(lib ? lib.Name : 'Library')) && t.appendChild(h('small', null, total + ' titles'));
        }
      })
      .catch(() => {});
  })();

  return {
    el,
    manualFocus: true,
    destroy() {
      alive = false;
    },
  };
}
