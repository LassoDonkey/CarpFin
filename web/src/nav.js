// D-pad focus engine. Anything with class "f" is focusable. Works with remote, keyboard and mouse.
//
// - Rows: an element with [data-row] keeps left/right inside itself and remembers its last focused child,
//   so moving down into a row lands where you left it (like every streaming app).
// - Scopes: the top layer (modal / player / page) limits where focus can go.
// - el._nav = { up, down, left, right }: functions that return an element (go there), true (handled),
//   or undefined (fall back to spatial search).

let current = null;
const scopes = [];
let mouseMode = false;

export function currentFocus() {
  return current;
}

export function pushScope(el) {
  scopes.push({ el, prev: current });
}

export function popScope(el) {
  const i = scopes.map((s) => s.el).lastIndexOf(el);
  if (i < 0) return;
  const s = scopes.splice(i, 1)[0];
  if (s.prev && document.body.contains(s.prev) && visible(s.prev)) focus(s.prev);
}

export function scopeRoot() {
  return scopes.length ? scopes[scopes.length - 1].el : document.getElementById('app');
}

function visible(el) {
  if (!el || el.classList.contains('off')) return false;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  return !el.closest('.hidden,[hidden],.view.back');
}

function candidates() {
  const root = scopeRoot();
  return Array.prototype.filter.call(root.querySelectorAll('.f'), visible);
}

// Up/down candidates in groups, nearest first, so spatial() can stop early instead of measuring every
// card on the page (hundreds on Home / a library). Each row is measured once; a row that lies wholly
// behind the current element is skipped; `lb` is the smallest distance any element in the group can
// have, so once it reaches the best score so far nothing in that group (or later ones) can win.
function verticalGroups(dir, cur) {
  const root = scopeRoot();
  const cy = cur.top + cur.height / 2;
  const groups = [];
  const byRow = new Map();
  const loose = { lb: 0, els: [] };
  const all = root.querySelectorAll('.f');
  for (let i = 0; i < all.length; i++) {
    const c = all[i];
    const row = c.closest('[data-row]');
    if (!row || row.dataset.row === 'grid') {
      loose.els.push(c);
      continue;
    }
    let g = byRow.get(row);
    if (g === undefined) {
      const r = row.getBoundingClientRect();
      if ((r.width === 0 && r.height === 0) || (dir === 'down' ? r.bottom <= cy + 2 : r.top >= cy - 2)) g = null;
      else {
        g = { lb: Math.max(0, dir === 'down' ? r.top - cur.bottom : cur.top - r.bottom), els: [] };
        groups.push(g);
      }
      byRow.set(row, g);
    }
    if (g) g.els.push(c);
  }
  groups.sort((x, y) => x.lb - y.lb);
  groups.unshift(loose);
  return groups;
}

export function focus(el, opts) {
  if (!el) return;
  opts = opts || {};
  if (current && current !== el) current.classList.remove('focused');
  current = el;
  el.classList.add('focused');
  const ae = document.activeElement;
  if (el.tagName === 'INPUT') {
    if (!opts.mouse) el.focus();
  } else if (ae && ae.tagName === 'INPUT' && ae !== el) ae.blur();
  const row = el.closest('[data-row]');
  if (row) row._last = el;
  if (!opts.noScroll) bringIntoView(el, opts.instant);
  el.dispatchEvent(new CustomEvent('bf-focus', { bubbles: true }));
}

export function focusFirst(root) {
  root = root || scopeRoot();
  const pref = root.querySelector('.f.autofocus');
  if (pref && visible(pref)) return focus(pref, { instant: true });
  const c = Array.prototype.filter.call(root.querySelectorAll('.f'), visible);
  if (c.length) focus(c[0], { instant: true });
}

function rect(el) {
  return el.getBoundingClientRect();
}

function rowItems(row) {
  return Array.prototype.filter.call(row.querySelectorAll('.f'), (e) => e.closest('[data-row]') === row && !e.classList.contains('off'));
}

// when the remote last moved focus (so views can tell a real move from a programmatic focus)
export let lastMoveAt = 0;
export function move(dir) {
  lastMoveAt = Date.now();
  mouseMode = false;
  document.body.classList.remove('mouse');
  if (!current || !document.body.contains(current) || !visible(current) || !scopeRoot().contains(current)) {
    focusFirst();
    return true;
  }
  const custom = current._nav && current._nav[dir];
  if (custom) {
    const r = custom();
    if (r instanceof Element) {
      focus(r);
      return true;
    }
    if (r === true) return true;
  }
  const row = current.closest('[data-row]');
  if (row && (dir === 'left' || dir === 'right') && row.dataset.row !== 'grid') {
    const list = rowItems(row);
    const i = list.indexOf(current);
    const n = list[i + (dir === 'right' ? 1 : -1)];
    if (n) {
      focus(n);
      return true;
    }
    if (row.dataset.edge === 'stop') return true;
  }
  const best = spatial(dir, row);
  if (best) {
    const r2 = best.closest('[data-row]');
    if (r2 && r2 !== row && r2.dataset.row !== 'grid' && (dir === 'up' || dir === 'down')) {
      if (r2._last && r2.contains(r2._last) && visible(r2._last)) return focus(r2._last), true;
      const first = rowItems(r2)[0];
      if (first && r2.dataset.enter === 'first') return focus(first), true;
    }
    focus(best);
    return true;
  }
  return false;
}

function spatial(dir, row) {
  const cur = rect(current);
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;
  let best = null;
  let bestScore = Infinity;
  const consider = (c) => {
    if (c === current) return;
    // In a row, left/right stays out of the same row's own items (handled above)
    if (row && (dir === 'left' || dir === 'right') && c.closest('[data-row]') === row && row.dataset.row !== 'grid') return;
    const r = rect(c);
    let primary, secondary;
    if (dir === 'down') {
      if (r.top < cur.bottom - 6 && r.top + r.height / 2 <= cy + 2) return;
      if (r.top + r.height / 2 <= cy + 2) return;
      primary = Math.max(0, r.top - cur.bottom);
      secondary = Math.max(0, r.left - cur.right, cur.left - r.right);
      if (row && row.dataset.row === 'grid') secondary = Math.abs(r.left + r.width / 2 - cx);
    } else if (dir === 'up') {
      if (r.top + r.height / 2 >= cy - 2) return;
      primary = Math.max(0, cur.top - r.bottom);
      secondary = Math.max(0, r.left - cur.right, cur.left - r.right);
      if (row && row.dataset.row === 'grid') secondary = Math.abs(r.left + r.width / 2 - cx);
    } else if (dir === 'right') {
      if (r.left + r.width / 2 <= cx + 2) return;
      primary = Math.max(0, r.left - cur.right);
      secondary = Math.max(0, r.top - cur.bottom, cur.top - r.bottom);
    } else {
      if (r.left + r.width / 2 >= cx - 2) return;
      primary = Math.max(0, cur.left - r.right);
      secondary = Math.max(0, r.top - cur.bottom, cur.top - r.bottom);
    }
    const score = primary + secondary * (dir === 'left' || dir === 'right' ? 4 : 2.2);
    // ties go to the earlier element in the page, whatever order the rows were visited in
    if (score < bestScore || (score === bestScore && best && c.compareDocumentPosition(best) & 4)) {
      bestScore = score;
      best = c;
    }
  };
  if (dir === 'up' || dir === 'down') {
    // nearest rows first; stop once no row can beat the best score (score >= primary >= lb)
    const groups = verticalGroups(dir, cur);
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      if (gi > 0 && g.lb > bestScore) break;
      for (let i = 0; i < g.els.length; i++) if (visible(g.els[i])) consider(g.els[i]);
    }
  } else candidates().forEach(consider);
  return best;
}

// ---- scrolling ----

const anims = new WeakMap();
const NATIVE_SMOOTH = 'scrollBehavior' in document.documentElement.style;

export function smoothScroll(el, prop, to, instant) {
  const from = el[prop];
  to = Math.round(to);
  if (Math.abs(from - to) < 1) return;
  const prev = anims.get(el);
  if (prev) cancelAnimationFrame(prev.id);
  if (instant || document.body.classList.contains('reduce-motion')) {
    el[prop] = to;
    return;
  }
  // let the browser animate it off the main thread (much smoother on TVs than a JS loop)
  if (NATIVE_SMOOTH && el.scrollTo) {
    el.scrollTo(prop === 'scrollLeft' ? { left: to, behavior: 'smooth' } : { top: to, behavior: 'smooth' });
    return;
  }
  const start = performance.now();
  const dur = 260;
  const a = { id: 0 };
  const step = (t) => {
    const p = Math.min(1, (t - start) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    el[prop] = from + (to - from) * e;
    if (p < 1) a.id = requestAnimationFrame(step);
    else anims.delete(el);
  };
  a.id = requestAnimationFrame(step);
  anims.set(el, a);
}

// computed-style reads force a style recalc right after the focus class changed: read them once
let remPx = 0;
let styleGen = 0;
const padCache = new WeakMap();
window.addEventListener('resize', () => {
  remPx = 0;
  styleGen++;
});
function rem() {
  if (!remPx) remPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return remPx;
}
function trackPad(track) {
  const c = padCache.get(track);
  if (c && c.gen === styleGen) return c.v;
  const v = parseFloat(getComputedStyle(track).paddingLeft) || 0;
  padCache.set(track, { v, gen: styleGen });
  return v;
}

export function bringIntoView(el, instant) {
  // horizontal track
  const track = el.closest('.track');
  if (track) {
    const pad = trackPad(track);
    const tr = track.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    let left = er.left - tr.left + track.scrollLeft;
    // a card slid aside by the home preview (home.js openPeek) is measured where it will settle
    const tx = /translate3d\((-?[\d.]+)px/.exec(el.style.transform || '');
    if (tx) left -= parseFloat(tx[1]);
    let target;
    if (track.dataset.snap === 'center') target = left - (tr.width - er.width) / 2;
    else target = left - pad;
    target = Math.max(0, Math.min(target, track.scrollWidth - tr.width));
    smoothScroll(track, 'scrollLeft', target, instant);
  }
  // vertical scroller
  const v = el.closest('.vscroll');
  if (v) {
    const anchor = el.closest('[data-anchor]') || el;
    const vr = v.getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    const top = ar.top - vr.top + v.scrollTop;
    const off = parseFloat(v.dataset.offset || '0') * rem();
    let target;
    if (anchor.dataset.anchor === 'top') target = 0;
    else if (v.dataset.mode === 'anchor' && anchor !== el) target = top - off;
    else {
      const er = el.getBoundingClientRect();
      const margin = vr.height * 0.18;
      const etop = er.top - vr.top;
      const ebot = er.bottom - vr.top;
      if (etop < margin) target = v.scrollTop + etop - margin;
      else if (ebot > vr.height - margin) target = v.scrollTop + ebot - vr.height + margin;
      else return;
    }
    target = Math.max(0, Math.min(target, v.scrollHeight - vr.height));
    smoothScroll(v, 'scrollTop', target, instant);
  }
}

// ---- mouse support (browser replica) ----

export function initMouse() {
  document.addEventListener(
    'mousemove',
    () => {
      if (!mouseMode) {
        mouseMode = true;
        document.body.classList.add('mouse');
      }
    },
    { passive: true },
  );
  document.addEventListener('mouseover', (e) => {
    if (!mouseMode) return;
    const f = e.target.closest && e.target.closest('.f');
    if (f && f !== current && scopeRoot().contains(f) && visible(f)) focus(f, { noScroll: true, mouse: true });
  });
}

export function isMouse() {
  return mouseMode;
}
