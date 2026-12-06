// Settings → Requests → Set up: connect Seerr with your Jellyfin username and password.

import { h } from '../dom.js';
import { pushScope, popScope, focusFirst, focus } from '../nav.js';
import { toast } from '../ui.js';
import * as api from '../api.js';
import * as seerr from '../seerr.js';

export function seerrSetup() {
  return new Promise((resolve) => {
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      popScope(layer);
      layer.classList.add('out');
      setTimeout(() => layer.parentNode && layer.parentNode.removeChild(layer), 200);
      resolve();
    };
    const guess = (api.session.server || '').replace(/:\d+$/, '') + ':5055';
    const pre = seerr.configuredUrl() || (api.session.server ? guess : '');
    const url = h('input.f.field' + (pre ? '' : '.autofocus'), { type: 'url', placeholder: 'Seerr address, e.g. 192.168.1.20:5055', value: pre, autocomplete: 'off' });
    const user = h('input.f.field', { type: 'text', placeholder: 'Jellyfin username', value: api.session.userName || '', autocomplete: 'username' });
    const pw = h('input.f.field', { type: 'password', placeholder: 'Jellyfin password (blank if none)', autocomplete: 'current-password' });
    const note = h('div.sr-note');
    const go = async () => {
      note.textContent = 'Connecting…';
      try {
        const ok = await seerr.signIn(url.value, user.value, pw.value);
        if (!ok) throw new Error('no');
        toast('Seerr connected');
        close();
      } catch (e) {
        note.textContent =
          e.status === 401 || e.status === 403 ? 'Seerr didn’t accept that username or password.' : e.status === 0 ? (window.BassFinNative ? 'Couldn’t reach Seerr at that address.' : 'Couldn’t reach Seerr from this browser. Set SEERR_UPSTREAM on the CarpFin container, or use the TV app.') : 'Couldn’t connect. Check the address.';
      }
    };
    [url, user, pw].forEach((i, n, all) =>
      i.addEventListener('keydown', (e) => {
        if (e.keyCode !== 13) return;
        e.preventDefault();
        if (n < all.length - 1) focus(all[n + 1]);
        else go();
      }),
    );
    const sheet = h(
      'div.sheet.sr-setup',
      null,
      h('h3', null, 'Connect Seerr'),
      h('p.sr-over', null, 'Request movies and shows from Search. Sign in with the account you use for Jellyfin.'),
      url,
      user,
      pw,
      note,
      h('div.sr-btns', { 'data-row': '1' }, h('button.f.btn.btn-play' + (pre ? '.autofocus' : ''), { onclick: go }, h('span', null, 'Connect')), h('button.f.btn.btn-glass', { onclick: close }, h('span', null, 'Cancel'))),
    );
    const layer = h('div.modal', { onclick: (e) => e.target === layer && close() }, sheet);
    layer._close = close;
    document.body.appendChild(layer);
    pushScope(layer);
    focusFirst(layer);
  });
}
