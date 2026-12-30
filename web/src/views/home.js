// Home: Paramount+-style spotlight on top, rows underneath.
//
// Hero mode (focus on nav / hero buttons): the spotlight cycles featured titles. Artwork shows first,
// then the trailer fades in after a few seconds; when it ends we move to the next title.
// Browse mode (focus in the rows): the spotlight follows the focused card (art first, then trailer),
// and the rows slide up under it.

import * as seerr from '../seerr.js';
import { seerrRow } from './request.js';
import { h, icon, img, clear, debounce, wait } from '../dom.js';
import * as api from '../api.js';
import * as fmt from '../format.js';
import { settings } from '../store.js';
import { topNav, row, infoBlock, openItem, toast, skeletonRows, skeletonInfo } from '../ui.js';
import { focus, currentFocus } from '../nav.js';
import { go } from '../router.js';
import { findTrailer, playTrailer } from '../trailer.js';
import { playItem } from './player.js';

// The first home after the opening comes in from top to bottom: top bar, title, buttons, then the rows. It is built
// hidden behind the logo; ready = the top title and its picture are there, play() = the logo is gone, come in.
let entrance = null;
export function armEntrance() {
  const e = { el: null };
  e.ready = new Promise((r) => (e.done = r));
  e.play = () => {
    if (!e.el) return;
    e.el.classList.remove('enter');
    e.el.classList.add('entering');
    setTimeout(() => e.el.classList.remove('entering'), 2200);
  };
  entrance = e;
  return e;
}

export function homeView() {
  const ent = entrance;
  entrance = null;
  const art = h('div.spot-art');
  const trailerHost = h('div.spot-trailer');
  const info = h('div.spot-info', null, skeletonInfo());
  const btns = h('div.hero-btns', { 'data-row': '1' });
  const dots = h('div.dots');
  const rows = h('div.rows.vscroll', { 'data-mode': 'anchor', 'data-offset': '0' }, skeletonRows(2));
  const el = h(
    'div.home.mode-hero',
    null,
    h('div.spot', null, art, trailerHost, h('div.scrim-l'), h('div.scrim-b')),
    topNav('home'),
    h('div.spot-col', null, info, btns, dots),
    rows,
  );

  if (ent) {
    ent.el = el;
    el.classList.add('enter');
  }

  let featured = [];
  let fIndex = 0;
  let shown = null; // item currently in the spotlight
  let trailer = null;
  let trailerTimer = null;
  let advanceTimer = null;
  let mode = 'hero';
  let alive = true;
  let visibleNow = true;
  let shownAt = 0;
  // each featured title stays up at least this long (art + maybe a trailer) before the next one
  const DWELL = 16000;

  // ---------- spotlight ----------

  function setArt(it) {
    const src = api.backdropUrl(it, 1920);
    const prev = art.lastChild;
    if (!src) {
      // no artwork for this title: fade the old one out rather than leave the wrong picture up
      Array.prototype.forEach.call(art.children, (c) => c.classList.remove('in'));
      setTimeout(() => shown === it && clear(art), 1500);
      return;
    }
    if (prev && prev._src === src) return;
    const im = img(src, 'spot-img');
    im._src = src;
    art.appendChild(im);
    // keep at most two layers for the crossfade
    while (art.children.length > 2) art.removeChild(art.firstChild);
    if (prev) setTimeout(() => prev.parentNode === art && art.children.length > 1 && art.removeChild(prev), 900);
  }

  function stopTrailer() {
    clearTimeout(trailerTimer);
    if (trailer) {
      trailer.stop();
      trailer = null;
    }
    el.classList.remove('trailer-on');
    muteBtn && muteBtn.classList.add('off');
  }

  function scheduleTrailer(it) {
    stopTrailer();
    clearTimeout(advanceTimer);
    if (!settings.get('trailers') || !visibleNow) return scheduleAdvance();
    const delay = (settings.get('trailerDelay') || 4) * 1000;
    trailerTimer = setTimeout(async () => {
      const t = await findTrailer(it).catch(() => null);
      if (!alive || !shown || shown.Id !== it.Id || !visibleNow) return;
      if (!t) return scheduleAdvance();
      trailer = playTrailer(trailerHost, t);
      trailer.onplay = () => {
        el.classList.add('trailer-on');
        if (muteBtn) {
          muteBtn.classList.remove('off');
          setMuteIcon();
        }
      };
      trailer.onend = (finished) => {
        el.classList.remove('trailer-on');
        muteBtn && muteBtn.classList.add('off');
        trailer = null;
        // a trailer that couldn't play (common on TVs) must not skip the title early
        if (mode === 'hero') finished && Date.now() - shownAt > DWELL ? nextFeatured(1) : scheduleAdvance();
      };
    }, delay);
  }

  function scheduleAdvance() {
    clearTimeout(advanceTimer);
    if (mode !== 'hero' || featured.length < 2) return;
    const wait = Math.max(4000, DWELL - (Date.now() - shownAt));
    advanceTimer = setTimeout(() => {
      if (mode === 'hero' && !trailer) nextFeatured(1);
    }, wait);
  }

  // resolve once the image is decoded (or failed / slow), so art and text change together
  function preload(src) {
    return new Promise((resolve) => {
      if (!src) return resolve();
      let done = false;
      const fin = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      const im = new Image();
      im.onload = fin;
      im.onerror = fin;
      im.src = src;
      setTimeout(fin, 2500);
    });
  }

  async function show(it, withButtons, keepInfo) {
    shown = it;
    const swapping = !keepInfo && info.children.length > 0 && !info.querySelector('.sk-info');
    if (swapping) info.classList.add('out');
    const res = await Promise.all([api.item(it.Id).catch(() => it), preload(api.backdropUrl(it, 1920)), swapping ? wait(280) : null]);
    const full = res[0];
    if (!alive || shown !== it) return;
    setArt(it);
    shownAt = Date.now();
    if (!keepInfo || quickId !== it.Id) {
      info.classList.remove('out');
      clear(info);
      const over = withButtons ? (featured.indexOf(it) >= 0 && it._top ? 'Top 10 This Week · #' + it._top : '') : '';
      info.appendChild(infoBlock(full, { overline: over }));
      info.classList.remove('in');
      void info.offsetWidth;
      info.classList.add('in');
    }
    if (withButtons) buildButtons(full);
    scheduleTrailer(full);
  }

  // ---------- hero buttons ----------

  let muteBtn = null;
  function setMuteIcon() {
    if (!muteBtn) return;
    clear(muteBtn).appendChild(icon(trailer && trailer.muted ? 'mute' : 'volume'));
  }

  function buildButtons(it) {
    const keep = currentFocus() && btns.contains(currentFocus()) ? Array.prototype.indexOf.call(btns.children, currentFocus()) : -1;
    clear(btns);
    const left = fmt.timeLeft(it);
    const play = h(
      'button.f.btn.btn-play',
      { onclick: () => playItem(it) },
      icon('play'),
      h('span', null, left ? 'Resume' : 'Play'),
    );
    const more = h('button.f.btn.btn-glass', { onclick: () => openItem(it) }, icon('info'), h('span', null, 'More Info'));
    const fav = h(
      'button.f.btn-round' + (it.UserData && it.UserData.IsFavorite ? '.on' : ''),
      {
        'aria-label': 'Favorite',
        onclick: async () => {
          const on = !(it.UserData && it.UserData.IsFavorite);
          try {
            await api.setFavorite(it.Id, on);
            it.UserData = Object.assign({}, it.UserData, { IsFavorite: on });
            api.forgetItem(it.Id);
            fav.classList.toggle('on', on);
            clear(fav).appendChild(icon(on ? 'heartOn' : 'heart'));
            toast(on ? 'Added to Favorites' : 'Removed from Favorites');
          } catch (e) {
            toast('Could not update favorite');
          }
        },
      },
      icon(it.UserData && it.UserData.IsFavorite ? 'heartOn' : 'heart'),
    );
    muteBtn = h(
      'button.f.btn-round.mute.off',
      {
        'aria-label': 'Trailer sound',
        onclick: () => {
          if (!trailer) return;
          trailer.mute(!trailer.muted);
          settings.set('trailerSound', !trailer.muted);
          setMuteIcon();
        },
      },
      icon('volume'),
    );
    btns.appendChild(play);
    btns.appendChild(more);
    btns.appendChild(fav);
    btns.appendChild(muteBtn);
    if (left) btns.appendChild(h('div.time-left', null, left));
    // remote: right past the last button / left past the first = next / previous title
    const visibleBtns = () => Array.prototype.filter.call(btns.querySelectorAll('.f'), (b) => !b.classList.contains('off'));
    const lastOf = () => visibleBtns().slice(-1)[0];
    play._nav = { left: () => (featured.length > 1 ? (nextFeatured(-1), true) : true) };
    [play, more, fav, muteBtn].forEach((b) => {
      const prevRight = b._nav && b._nav.right;
      b._nav = Object.assign({}, b._nav, {
        right: () => {
          if (b !== lastOf()) return prevRight ? prevRight() : undefined;
          if (featured.length > 1) nextFeatured(1);
          return true;
        },
      });
    });
    renderDots();
    if (keep >= 0) {
      const target = btns.children[Math.min(keep, 1)];
      if (target) focus(target, { noScroll: true });
    }
  }

  function renderDots() {
    clear(dots);
    if (featured.length < 2) return;
    featured.forEach((_, i) => dots.appendChild(h('i' + (i === fIndex ? '.on' : ''))));
  }

  function nextFeatured(step) {
    if (!featured.length) return;
    fIndex = (fIndex + step + featured.length) % featured.length;
    show(featured[fIndex], true);
  }

  // ---------- browse: instant details, then art; a landscape preview opens on the resting card ----------

  let quickId = null;
  // details change the moment focus lands (from the row's own data, no fetch); art + trailer follow
  function quickInfo(it) {
    quickId = it.Id;
    shown = it; // any slower spotlight load still in flight is now stale and stands down
    clear(info);
    info.classList.remove('out', 'in');
    info.appendChild(infoBlock(it, {}));
    info.classList.remove('quick');
    void info.offsetWidth;
    info.classList.add('quick');
  }

  let peekEl = null;
  let peekTimer = null;
  let pushed = []; // cards slid aside to make room for the preview
  function unpush() {
    pushed.forEach((c) => (c.style.transform = ''));
    pushed = [];
  }
  function closePeek() {
    clearTimeout(peekTimer);
    unpush();
    const p = peekEl;
    peekEl = null;
    if (!p) return;
    p.classList.remove('on');
    setTimeout(() => p.parentNode && p.parentNode.removeChild(p), 180);
  }
  const PEEK_SCALE = 1.06; // .peek.on scale in styles.css
  function openPeek(card) {
    const it = card._item;
    if (!it || !document.body.contains(card)) return;
    // backdrop first: Thumb art often has the title printed on it, which would double up with the logo
    const src = api.backdropUrl(it, 640) || api.thumbUrl(it, 560);
    if (!src) return;
    const r = card.querySelector('.art').getBoundingClientRect();
    const host = el.getBoundingClientRect();
    const hgt = r.height;
    const w = Math.round((hgt * 16) / 9);
    let left = r.left - host.left;
    const leftwards = left + w * PEEK_SCALE > host.width - 8;
    if (leftwards) left = r.right - host.left - w; // near the right edge: open leftwards
    // slide the neighbours out of the way instead of covering them: cards after it move right,
    // or (when it opens leftwards at the end of a row) cards before it move left
    const extra = Math.ceil(w * PEEK_SCALE - r.width + 6);
    const track = card.closest('.track');
    if (track && extra > 0) {
      const cards = Array.prototype.slice.call(track.children).filter((c) => c.classList.contains('card'));
      const i = cards.indexOf(card);
      const side = leftwards ? cards.slice(0, i) : cards.slice(i + 1);
      const tr = track.getBoundingClientRect();
      side.forEach((c) => {
        const cr = c.getBoundingClientRect();
        if (cr.right < tr.left - 200 || cr.left > tr.right + 200) return; // off screen: leave it
        c.style.transform = 'translate3d(' + (leftwards ? -extra : extra) + 'px,0,0)';
        pushed.push(c);
      });
    }
    const logo = api.logoUrl(it, 400);
    const facts = fmt.facts(it).slice(0, 3).join('  ·  ');
    const pct = fmt.progress(it);
    const p = h(
      leftwards ? 'div.peek.left' : 'div.peek',
      { style: { left: left + 'px', top: r.top - host.top + 'px', width: w + 'px', height: hgt + 'px' } },
      img(src, 'peek-img'),
      h('div.peek-scrim'),
      h(
        'div.peek-txt',
        null,
        logo ? img(logo, 'peek-logo', fmt.title(it)) : h('b.peek-title', null, it.Type === 'Episode' ? it.SeriesName : fmt.title(it)),
        it.Type === 'Episode' ? h('span.peek-ep', null, fmt.epLabel(it) + (it.Name ? ' · ' + it.Name : '')) : null,
        facts ? h('span.peek-facts', null, facts) : null,
        h('span.peek-hint', null, icon('play'), pct > 0 && pct < 100 ? 'Resume · ' + (fmt.timeLeft(it) || '') : 'OK for details'),
      ),
      pct > 0 && pct < 100 ? h('div.peek-bar', null, h('i', { style: { width: pct + '%' } })) : null,
    );
    el.appendChild(p);
    peekEl = p;
    void p.offsetWidth;
    p.classList.add('on');
  }

  // ---------- modes ----------

  const followCard = debounce((it) => {
    if (mode === 'browse' && alive) show(it, false, true);
  }, api.isTV() ? 450 : 320);

  function setMode(m) {
    if (mode === m) return;
    mode = m;
    el.classList.toggle('mode-hero', m === 'hero');
    el.classList.toggle('mode-browse', m === 'browse');
    if (m === 'hero') {
      rows.scrollTop = 0;
      const it = featured[fIndex];
      if (it) show(it, true);
    } else {
      clearTimeout(advanceTimer);
    }
  }

  el.addEventListener('bf-focus', (e) => {
    const t = e.target;
    closePeek();
    if (rows.contains(t)) {
      setMode('browse');
      if (t._item && t._item !== shown) {
        stopTrailer();
        quickInfo(t._item);
        followCard(t._item);
      }
      // landscape cards (Continue Watching / Next Up) already show the wide art: preview posters only
      if (t._item && !t.classList.contains('thumb')) peekTimer = setTimeout(() => currentFocus() === t && mode === 'browse' && openPeek(t), 900);
    } else {
      followCard.cancel();
      setMode('hero');
    }
  });

  // ---------- data ----------

  async function load() {
    let libs = [];
    try {
      libs = await api.views();
    } catch (e) {
      clear(rows).appendChild(h('div.empty', null, 'Could not reach your server.'));
      return;
    }
    const media = libs.filter((l) => l.CollectionType === 'movies' || l.CollectionType === 'tvshows');
    const [resumeL, nextL, topL] = await Promise.all([
      api.resume().catch(() => []),
      api.nextUp().catch(() => []),
      api.top10('All').catch(() => []),
    ]);
    const latestL = await Promise.all(media.map((l) => api.latest(l.Id, 20).catch(() => [])));
    if (!alive) return;

    // featured: Top 10 first, then the newest from each library; backdrop required
    const seen = {};
    const feat = [];
    const addF = (it, rank) => {
      const key = it.Type === 'Episode' ? it.SeriesId : it.Id;
      if (!key || seen[key]) return;
      if (!(it.BackdropImageTags && it.BackdropImageTags.length)) return;
      seen[key] = 1;
      if (rank) it._top = rank;
      feat.push(it);
    };
    topL.slice(0, 4).forEach((it, i) => addF(it, i + 1));
    for (let i = 0; i < 3; i++) latestL.forEach((l) => l[i] && addF(l[i]));
    featured = feat.slice(0, 8);

    clear(rows);
    const add = (sec) => sec && rows.appendChild(sec);
    if (resumeL.length) add(row('Continue Watching', resumeL, 'thumb'));
    if (nextL.length) add(row('Next Up', nextL, 'thumb'));
    if (topL.length >= 3) add(row('Top 10 This Week', topL, 'top'));
    media.forEach((l, i) => {
      if (latestL[i] && latestL[i].length) add(row('Recently Added in ' + l.Name, latestL[i], 'poster'));
    });
    if (!rows.children.length) rows.appendChild(h('div.empty', null, 'Nothing here yet. Add some movies or shows to your server.'));
    const end = h('div.rows-end');
    rows.appendChild(end);
    // Seerr: what's trending that you could request (added after the library rows, never blocks Home)
    if (settings.get('seerrHome'))
      seerr
        .available()
        .then((ok) => (ok ? seerr.trending() : []))
        .then((list) => {
          list = list.filter((r) => seerr.statusOf(r) !== 5);
          if (alive && list.length >= 4) rows.insertBefore(seerrRow('Trending · Request with Seerr', list.slice(0, 20)), end);
        })
        .catch(() => {});

    if (featured.length) {
      fIndex = 0;
      await show(featured[0], true);
    } else el.classList.add('no-hero');
    const first = btns.querySelector('.btn-play') || rows.querySelector('.card');
    const cf = currentFocus();
    // only grab focus if the user hasn't already moved somewhere real while we loaded
    if (first && (!cf || !el.contains(cf) || cf.classList.contains('nav-link'))) focus(first, { instant: true });
  }

  load().then(ent && ent.done, ent && ent.done);

  return {
    el,
    manualFocus: true,
    onShow(first) {
      visibleNow = true;
      if (!first && shown) {
        // coming back (e.g. from the player): refresh so Play/Resume and progress are current
        api.forgetItem(shown.Id);
        show(shown, mode === 'hero');
      }
    },
    onHide() {
      visibleNow = false;
      closePeek();
      stopTrailer();
      clearTimeout(advanceTimer);
    },
    destroy() {
      alive = false;
      stopTrailer();
      clearTimeout(advanceTimer);
    },
  };
}
