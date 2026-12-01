// Hash router with a view stack. Views behind the top stay mounted (hidden) so going back restores
// scroll + focus instantly, like a native TV app.

import { focus, focusFirst, currentFocus } from './nav.js';

const routes = [];
const stack = [];
let app;

export function route(pattern, factory) {
  routes.push({ re: new RegExp('^' + pattern.replace(/:(\w+)/g, '([^/?]+)') + '(?:\\?(.*))?$'), keys: (pattern.match(/:(\w+)/g) || []).map((k) => k.slice(1)), factory });
}

function parse(hash) {
  for (const r of routes) {
    const m = r.re.exec(hash);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      const q = m[r.keys.length + 1];
      if (q)
        q.split('&').forEach((p) => {
          const kv = p.split('=');
          params[kv[0]] = decodeURIComponent(kv[1] || '');
        });
      return { r, params };
    }
  }
  return null;
}

export function current() {
  return stack.length ? stack[stack.length - 1] : null;
}

export function depth() {
  return stack.length;
}

export function go(hash) {
  if (location.hash === '#' + hash) return;
  location.hash = hash;
}

export function replace(hash) {
  const top = stack.pop();
  if (top) destroy(top);
  history.replaceState(null, '', '#' + hash);
  open(hash);
}

export function reset(hash) {
  while (stack.length) destroy(stack.pop());
  history.replaceState(null, '', '#' + hash);
  open(hash);
}

// Top-bar tabs are siblings: switching keeps the stack at most [home, tab] so Back goes Home,
// and focus stays on the tab in the bar (the user is still moving along it).
const TAB = /^\/(home|library\/|favorites|settings)/;
export function switchTab(hash) {
  const top = current();
  if (!top || top.hash === hash) return;
  const atTab = TAB.test(top.hash);
  if (hash === '/home') {
    if (stack.length > 1 && stack[0].hash === '/home') {
      tabFocusPending = true; // onHash restores Home, then puts focus on its tab
      history.back();
      return;
    }
    reset('/home');
  } else if (atTab && stack.length > 1) replace(hash);
  else if (atTab) {
    history.pushState(null, '', '#' + hash);
    open(hash);
  } else go(hash);
  setTimeout(focusTab, 0);
}
let tabFocusPending = false;
function focusTab() {
  const v = current();
  const on = v && v.view.el.querySelector('.nav-link.on');
  if (on) focus(on, { instant: true });
}

export function back() {
  if (stack.length > 1) history.back();
  return stack.length > 1;
}

function destroy(entry) {
  try {
    entry.view.destroy && entry.view.destroy();
  } catch (e) {
    console.error(e);
  }
  if (entry.view.el && entry.view.el.parentNode) entry.view.el.parentNode.removeChild(entry.view.el);
}

function hideTop() {
  const top = current();
  if (!top) return;
  top.lastFocus = currentFocus();
  top.view.el.classList.add('back');
  top.view.onHide && top.view.onHide();
}

function open(hash) {
  const m = parse(hash) || parse('/home');
  hideTop();
  const view = m.r.factory(m.params);
  view.el.classList.add('view');
  app.appendChild(view.el);
  const entry = { hash, view };
  stack.push(entry);
  view.onShow && view.onShow(true);
  if (!view.manualFocus) setTimeout(() => focusFirst(view.el), 0);
}

function onHash() {
  const hash = location.hash.slice(1) || '/home';
  const top = current();
  if (top && top.hash === hash) return;
  const prev = stack[stack.length - 2];
  if (prev && prev.hash === hash) {
    destroy(stack.pop());
    prev.view.el.classList.remove('back');
    prev.view.onShow && prev.view.onShow(false);
    if (tabFocusPending) {
      tabFocusPending = false;
      focusTab();
    } else if (prev.lastFocus && prev.view.el.contains(prev.lastFocus)) focus(prev.lastFocus, { instant: true, noScroll: true });
    else focusFirst(prev.view.el);
    return;
  }
  open(hash);
}

export function start(root, initial) {
  app = root;
  window.addEventListener('hashchange', onHash);
  reset(initial);
}
