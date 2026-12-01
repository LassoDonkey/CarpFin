/* global __BUILD__ */
// Sign-in: find the server (auto from config.json, or typed), then pick a user / password or Quick Connect.

import { h, clear, icon, img } from '../dom.js';
import * as api from '../api.js';
import { store } from '../store.js';
import { focus, focusFirst } from '../nav.js';
import { spinner, brand } from '../ui.js';

export function loginView(params, ctx) {
  const panel = h('div.login-panel');
  const el = h(
    'div.login',
    null,
    h('div.login-art', null, img('assets/keyart.jpg?v=' + __BUILD__, 'login-img')),
    h('div.login-scrim'),
    h('div.login-col', null, brand(true), panel),
  );
  let alive = true;
  let server = '';
  let serverInfo = null;
  let qcTimer = null;

  function step(...kids) {
    clearInterval(qcTimer);
    clear(panel);
    kids.forEach((k) => k && panel.appendChild(k));
    panel.classList.remove('in');
    void panel.offsetWidth;
    panel.classList.add('in');
    setTimeout(() => focusFirst(panel), 0);
  }

  function err(msg) {
    return h('div.login-err', null, msg);
  }

  // ---------- server ----------

  function serverStep(msg) {
    const input = h('input.f.field.autofocus', {
      type: 'url',
      placeholder: 'Server address, e.g. 192.168.1.20:8096',
      value: store.get('lastServer', ''),
      autocomplete: 'off',
    });
    const go = h('button.f.btn.btn-play', { onclick: () => connect(input.value) }, h('span', null, 'Connect'));
    input.addEventListener('keydown', (e) => {
      if (e.keyCode === 13) {
        e.preventDefault();
        connect(input.value);
      }
    });
    step(h('h1', null, 'Connect to your server'), h('p.sub', null, 'Enter the address of your Jellyfin server.'), msg ? err(msg) : null, input, h('div.login-btns', { 'data-row': '1' }, go));
  }

  async function connect(addr) {
    const s = api.normalizeServer(addr);
    if (!s) return serverStep('Type an address first.');
    step(h('h1', null, 'Connecting…'), spinner());
    try {
      serverInfo = await api.probe(s, 6000);
      server = s;
      store.set('lastServer', s);
      store.set('servers', [s]);
      userStep();
    } catch (e) {
      serverStep('Could not reach a Jellyfin server at ' + s);
    }
  }

  // ---------- users ----------

  async function userStep(msg) {
    step(h('h1', null, 'Who’s watching?'), spinner());
    const [users, qc] = await Promise.all([api.publicUsers(server).catch(() => []), api.quickConnectEnabled(server)]);
    if (!alive) return;
    const list = h('div.users', { 'data-row': '1' });
    (users || []).forEach((u) => {
      const face = api.session.server ? null : null;
      void face;
      const pic = u.PrimaryImageTag ? server + '/Users/' + u.Id + '/Images/Primary?fillHeight=200&quality=90&tag=' + u.PrimaryImageTag : '';
      list.appendChild(
        h(
          'button.f.user',
          { onclick: () => (u.HasPassword ? passwordStep(u.Name) : signIn(u.Name, '')) },
          h('div.avatar', null, pic ? img(pic) : h('span', null, (u.Name || '?').charAt(0).toUpperCase())),
          h('b', null, u.Name),
        ),
      );
    });
    const other = h('div.login-btns', { 'data-row': '1' });
    other.appendChild(h('button.f.btn.btn-glass', { onclick: () => passwordStep('') }, h('span', null, 'Sign in manually')));
    if (qc) other.appendChild(h('button.f.btn.btn-glass', { onclick: quickConnect }, h('span', null, 'Use Quick Connect')));
    other.appendChild(h('button.f.btn.btn-glass', { onclick: () => serverStep() }, h('span', null, 'Change server')));
    step(
      h('h1', null, 'Who’s watching?'),
      h('p.sub', null, (serverInfo && serverInfo.ServerName) || server),
      msg ? err(msg) : null,
      users && users.length ? list : null,
      other,
    );
  }

  function passwordStep(name) {
    const user = h('input.f.field' + (name ? '' : '.autofocus'), { type: 'text', placeholder: 'Username', value: name, autocomplete: 'username' });
    const pw = h('input.f.field' + (name ? '.autofocus' : ''), { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
    const submit = () => signIn(user.value, pw.value);
    [user, pw].forEach((i) =>
      i.addEventListener('keydown', (e) => {
        if (e.keyCode === 13) {
          e.preventDefault();
          if (i === user) focus(pw);
          else submit();
        }
      }),
    );
    step(
      h('h1', null, name ? 'Hi, ' + name : 'Sign in'),
      name ? null : user,
      pw,
      h('div.login-btns', { 'data-row': '1' }, h('button.f.btn.btn-play', { onclick: submit }, h('span', null, 'Sign In')), h('button.f.btn.btn-glass', { onclick: () => userStep() }, h('span', null, 'Back'))),
    );
    if (name) panel.appendChild(h('input', { type: 'hidden', value: name }));
  }

  async function signIn(name, pw) {
    if (!name) return userStep('Enter a username.');
    step(h('h1', null, 'Signing in…'), spinner());
    try {
      const r = await api.loginByName(server, name, pw);
      done(r);
    } catch (e) {
      passwordStep(name);
      panel.insertBefore(err(e.status === 401 ? 'Wrong username or password.' : 'Sign-in failed. Try again.'), panel.children[1]);
    }
  }

  async function quickConnect() {
    step(h('h1', null, 'Quick Connect'), spinner());
    let r;
    try {
      r = await api.quickConnectInitiate(server);
    } catch (e) {
      return userStep('Quick Connect is not available on this server.');
    }
    step(
      h('h1', null, 'Quick Connect'),
      h('p.sub', null, 'On your phone or computer, open Jellyfin → Settings → Quick Connect, and enter this code:'),
      h('div.qc-code', null, r.Code),
      h('div.login-btns', { 'data-row': '1' }, h('button.f.btn.btn-glass', { onclick: () => userStep() }, h('span', null, 'Cancel'))),
    );
    qcTimer = setInterval(async () => {
      try {
        const st = await api.quickConnectState(server, r.Secret);
        if (st && st.Authenticated) {
          clearInterval(qcTimer);
          done(await api.quickConnectAuth(server, r.Secret));
        }
      } catch (e) {}
    }, 3000);
  }

  function done(auth) {
    const servers = store.get('servers', [server]);
    ctx.onLogin({
      server,
      servers: servers.indexOf(server) >= 0 ? servers : [server].concat(servers),
      serverId: (serverInfo && serverInfo.Id) || auth.ServerId,
      token: auth.AccessToken,
      userId: auth.User.Id,
      userName: auth.User.Name,
    });
  }

  // ---------- start ----------

  (async () => {
    const cfg = ctx.config || {};
    const candidates = (cfg.servers || []).map(api.normalizeServer).filter(Boolean);
    if (params.reason) return candidates.length ? autoConnect(candidates, params.reason) : serverStep(params.reason);
    if (candidates.length) return autoConnect(candidates);
    serverStep();
  })();

  async function autoConnect(candidates, msg) {
    step(h('h1', null, 'Finding your server…'), spinner());
    const hit = await api.pickFastest(candidates, 3500);
    if (!alive) return;
    if (hit) {
      server = hit.server;
      serverInfo = hit.info;
      store.set('servers', candidates);
      userStep(msg);
    } else serverStep(msg || 'Your server didn’t answer. Enter its address.');
  }

  return {
    el,
    manualFocus: true,
    destroy() {
      alive = false;
      clearInterval(qcTimer);
    },
  };
}
