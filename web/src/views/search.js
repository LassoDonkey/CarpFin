// Search: on-screen keyboard for the remote (or just type on a real keyboard), results as posters.

import { h, clear, icon, debounce } from '../dom.js';
import * as api from '../api.js';
import { topNav, card, spinner } from '../ui.js';
import { focus } from '../nav.js';
import * as seerr from '../seerr.js';
import { seerrCard } from './request.js';

const KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');

export function searchView() {
  const input = h('input.f.search-input', { type: 'text', placeholder: 'Search movies and shows', autocomplete: 'off', spellcheck: 'false' });
  const kb = h('div.kb', { 'data-row': 'grid' });
  const results = h('div.grid.results', { 'data-row': 'grid' });
  const reqTitle = h('div.search-status.sr-title');
  const reqResults = h('div.grid.results.sr-results', { 'data-row': 'grid' });
  const status = h('div.search-status', null, 'Start typing to search your library');
  const el = h(
    'div.searchview',
    null,
    h('div.vscroll.search-scroll', null, topNav('search'), h('div.search-wrap', null, h('div.search-left', null, input, kb), h('div.search-right', null, status, results, reqTitle, reqResults)), h('div.rows-end')),
  );
  let alive = true;
  let seq = 0;

  const run = debounce(async () => {
    const term = input.value.trim();
    const my = ++seq;
    if (term.length < 2) {
      clear(results);
      clear(reqResults);
      reqTitle.textContent = '';
      status.textContent = term ? 'Keep typing…' : 'Start typing to search your library';
      return;
    }
    status.textContent = 'Searching…';
    const list = await api.search(term).catch(() => []);
    if (!alive || my !== seq) return;
    clear(results);
    status.textContent = list.length ? list.length + ' results for “' + term + '”' : 'No results for “' + term + '”';
    list.forEach((it) => results.appendChild(card(it, 'poster')));
    // not on the server yet? offer it from Seerr
    clear(reqResults);
    reqTitle.textContent = '';
    if (!(await seerr.available())) return;
    const more = await seerr.search(term).catch(() => []);
    if (!alive || my !== seq) return;
    const have = {};
    list.forEach((it) => (have[(it.Name || '').toLowerCase() + '|' + (it.ProductionYear || '')] = 1));
    const extra = more.filter((r) => !have[seerr.title(r).toLowerCase() + '|' + seerr.year(r)]).slice(0, 18);
    if (!extra.length) return;
    reqTitle.textContent = 'Request with Seerr';
    extra.forEach((r) => reqResults.appendChild(seerrCard(r)));
    if (!list.length) status.textContent = 'Not on your server yet. Request it:';
  }, 350);

  input.addEventListener('input', run);
  input.addEventListener('keydown', (e) => {
    if (e.keyCode === 13) {
      e.preventDefault();
      input.blur();
      const first = results.querySelector('.card') || reqResults.querySelector('.card');
      if (first) focus(first);
    }
  });
  const type = (ch) => {
    input.value += ch;
    run();
  };
  KEYS.forEach((k) => kb.appendChild(h('button.f.key', { onclick: () => type(k) }, k)));
  kb.appendChild(h('button.f.key.wide', { onclick: () => type(' '), 'aria-label': 'Space' }, icon('space')));
  kb.appendChild(
    h(
      'button.f.key.wide',
      {
        onclick: () => {
          input.value = input.value.slice(0, -1);
          run();
        },
        'aria-label': 'Delete',
      },
      icon('backspace'),
    ),
  );
  kb.appendChild(
    h(
      'button.f.key.wide',
      {
        onclick: () => {
          input.value = '';
          run();
        },
      },
      'Clear',
    ),
  );
  kb.firstChild.classList.add('autofocus');

  return {
    el,
    destroy() {
      alive = false;
    },
  };
}
