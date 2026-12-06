// Settings, tvOS style: a fixed panel on the left explains the focused row (big icon tile + help),
// grouped lists on the right. Toggles are switches, choices open a picker (›), info rows just show a value.

import { h, clear, icon } from '../dom.js';
import * as api from '../api.js';
import { settings } from '../store.js';
import { topNav, picker, toast } from '../ui.js';
import { bridge } from '../bridge.js';
import { setPerf } from '../perf.js';
import { caps } from '../profile.js';
import * as sp from '../syncplay.js';
import { openParty } from './party.js';
import * as seerr from '../seerr.js';
import { seerrSetup } from './seerr-setup.js';
import { checkNow } from '../update.js';

const QUALITY = [
  { label: 'Best (up to 120 Mbps)', short: 'Best', value: 120000000 },
  { label: '4K friendly (60 Mbps)', short: '60 Mbps', value: 60000000 },
  { label: '1080p high (20 Mbps)', short: '20 Mbps', value: 20000000 },
  { label: '1080p (10 Mbps)', short: '10 Mbps', value: 10000000 },
  { label: '720p (4 Mbps)', short: '4 Mbps', value: 4000000 },
];
const SKIP = { button: 'Show a button', auto: 'Automatic', off: 'Off' };
const DELAYS = [2, 4, 6, 10];

export function settingsView(params, ctx) {
  const list = h('div.set-list', { 'data-row': 'grid' });
  const tile = h('div.set-tile');
  const pTitle = h('h2.set-ptitle');
  const pHelp = h('p.set-phelp');
  const panel = h('div.set-panel', null, tile, pTitle, pHelp);
  const el = h(
    'div.settingsview',
    null,
    h('div.vscroll.set-scroll', null, topNav('settings'), h('div.set-wrap', null, h('h1.grid-title', null, 'Settings'), list), h('div.rows-end')),
    panel,
  );

  function showPanel(r) {
    const m = (r && r._meta) || { icon: 'gear', title: 'Settings', help: 'Playback, the home spotlight and this TV.' };
    clear(tile).appendChild(m.icon === 'koi' ? h('img.set-koi', { src: 'assets/mark.svg', alt: '' }) : icon(m.icon));
    tile.className = 'set-tile t-' + (m.tone || 'n');
    pTitle.textContent = m.title;
    pHelp.textContent = m.help || '';
  }
  list.addEventListener('bf-focus', (e) => showPanel(e.target.closest('.set-row')));

  // kind: 'pick' (›), 'toggle' (switch), 'info' (value only), 'action'
  function rowEl(meta, value, kind, onclick) {
    const right =
      kind === 'toggle'
        ? h('span.set-switch' + (value ? '.on' : ''), null, h('i'))
        : h('span.set-val', null, value || '', kind === 'pick' ? h('span.set-chev', null, '›') : null);
    const r = h('button.f.set-row.k-' + kind, { onclick: onclick || (() => {}) }, h('span.set-ic', null, icon(meta.icon)), h('span.set-label', null, meta.label), right);
    r._meta = meta;
    return r;
  }
  function group(name, rows) {
    return h('section.set-group', null, name ? h('h3.set-sec', null, name) : null, h('div.set-card', null, rows));
  }
  const toggle = (key, after) => () => {
    settings.set(key, !settings.get(key));
    after && after();
    render();
  };
  const choose = (title, opts, key) => () =>
    picker(title, opts).then((o) => {
      if (o) settings.set(key, o.value), render();
    });

  let seerrState = null;
  function checkSeerr() {
    seerr.available().then((ok) => {
      seerrState = ok;
      if (document.body.contains(list)) render();
    });
  }

  function render() {
    const keep = document.querySelector('.set-row.focused');
    const all0 = list.querySelectorAll('.set-row');
    const keepIdx = keep ? Array.prototype.indexOf.call(all0, keep) : -1;
    clear(list);

    // account card
    const name = api.session.userName || 'Guest';
    const server = api.session.server.replace(/^https?:\/\//, '');
    const acct = h(
      'button.f.set-row.set-acct',
      { onclick: () => ctx.signOut() },
      h('span.set-avatar', null, name.charAt(0).toUpperCase()),
      h('span.set-acct-txt', null, h('b', null, name), h('small', null, server)),
      h('span.set-val', null, 'Switch user', h('span.set-chev', null, '›')),
    );
    acct._meta = { icon: 'user', tone: 'koi', title: name, help: 'Signed in to ' + server + '. Select to switch user or sign out.' };
    list.appendChild(h('section.set-group', null, acct));

    const q = QUALITY.find((x) => x.value === settings.get('maxBitrate')) || QUALITY[0];
    list.appendChild(
      group('Playback', [
        rowEl(
          { icon: 'layers', tone: 'blue', label: 'Streaming quality', title: 'Streaming quality', help: 'The most data a stream may use. Lower it if playback stutters on slow Wi-Fi; files above it get converted by the server.' },
          q.short,
          'pick',
          choose('Streaming quality', QUALITY.map((x) => ({ label: x.label, value: x.value, selected: x.value === q.value })), 'maxBitrate'),
        ),
        rowEl(
          { icon: 'next', tone: 'blue', label: 'Skip intro', title: 'Skip intro', help: 'When a show has a marked intro, show a Skip button or jump past it on its own.' },
          SKIP[settings.get('skipIntro')],
          'pick',
          choose('Skip intro', Object.keys(SKIP).map((k) => ({ label: SKIP[k], value: k, selected: k === settings.get('skipIntro') })), 'skipIntro'),
        ),
        rowEl(
          { icon: 'play', tone: 'blue', label: 'Autoplay next episode', title: 'Autoplay next episode', help: 'Start the next episode when one ends.' },
          settings.get('autoplayNext'),
          'toggle',
          toggle('autoplayNext'),
        ),
      ]),
    );

    const pg = sp.party.group;
    list.appendChild(
      group('Watch Party', [
        rowEl(
          { icon: 'party', tone: 'koi', label: pg ? pg.GroupName || 'Watch party' : 'Join a watch party', title: 'Watch Party', help: 'Watch together with friends on this server, in sync: play, pause and seek reach everyone. Start one from any title’s page (Watch Party button), or join one here. Works with the Jellyfin web app too.' },
          pg ? (pg.Participants || []).length + ' watching' : '',
          'pick',
          () => openParty(null).then(() => setTimeout(render, 600)),
        ),
      ]),
    );

    const sOk = seerrState === true;
    const seerrRows = [
      rowEl(
        { icon: 'plus', tone: 'green', label: 'Seerr', title: 'Requests with Seerr', help: seerr.managed() ? 'Search shows titles that aren’t on your server yet, and you can request them. Set up by your server, nothing to sign in to.' : 'Connect your Seerr (Jellyseerr / Overseerr) to request movies and shows that aren’t on your server yet, right from Search.' },
        seerrState === null ? 'Checking…' : sOk ? 'Connected' : seerr.managed() ? 'No account' : 'Set up',
        seerr.managed() ? 'info' : 'pick',
        seerr.managed()
          ? null
          : () =>
              (sOk ? picker('Seerr', [{ label: 'Sign out of Seerr', value: 'out' }]).then((o) => o && seerr.signOut()) : seerrSetup()).then(() => {
                seerrState = null;
                render();
                checkSeerr();
              }),
      ),
    ];
    if (sOk)
      seerrRows.push(
        rowEl(
          { icon: 'star', tone: 'green', label: 'Trending on Home', title: 'Trending on Home', help: 'A row on Home with what’s trending, ready to request.' },
          settings.get('seerrHome'),
          'toggle',
          toggle('seerrHome'),
        ),
      );
    list.appendChild(group('Requests', seerrRows));

    list.appendChild(
      group('Home spotlight', [
        rowEl(
          { icon: 'film', tone: 'koi', label: 'Play trailers', title: 'Play trailers', help: 'The spotlight on Home fades from artwork into the title’s trailer.' },
          settings.get('trailers'),
          'toggle',
          toggle('trailers'),
        ),
        rowEl(
          { icon: 'volume', tone: 'koi', label: 'Trailer sound', title: 'Trailer sound', help: 'Play spotlight trailers with sound. Off keeps Home quiet.' },
          settings.get('trailerSound'),
          'toggle',
          toggle('trailerSound'),
        ),
        rowEl(
          { icon: 'star', tone: 'koi', label: 'Artwork first', title: 'Artwork first', help: 'How long the artwork stays up before the trailer starts.' },
          settings.get('trailerDelay') + ' sec',
          'pick',
          choose('Artwork before the trailer', DELAYS.map((d) => ({ label: d + ' seconds', value: d, selected: d === settings.get('trailerDelay') })), 'trailerDelay'),
        ),
      ]),
    );

    const c = caps();
    const sup = ['H.264'].concat(c.hevc ? [c.hevc10 ? 'HEVC 10-bit' : 'HEVC'] : [], c.av1 ? ['AV1'] : [], c.hdr ? ['HDR10'] : [], c.eac3 ? ['Dolby Digital+'] : c.ac3 ? ['Dolby Digital'] : []);
    const ver = 'v' + api.APP_VERSION + (bridge.shellVersion() ? ' · app ' + bridge.shellVersion() : '');
    list.appendChild(
      group('About', [
        rowEl({ icon: 'koi', tone: 'n', label: 'CarpFin', title: 'CarpFin', help: 'Version ' + ver.slice(1) + '. Updates arrive on their own: you’ll get a popup when there’s a new one.' }, ver, 'info', () => toast('🐟')),
        rowEl({ icon: 'next', tone: 'n', label: 'Check for updates', title: 'Check for updates', help: 'CarpFin checks by itself every 15 minutes. Select to check now.' }, '', 'action', () => checkNow()),
        rowEl({ icon: 'info', tone: 'n', label: 'Device', title: 'This TV', help: api.platform() + '. Formats it plays without the server converting them: ' + sup.join(', ') + '.' }, api.platform(), 'info'),
        rowEl({ icon: 'cc', tone: 'n', label: 'Plays directly', title: 'Plays directly', help: 'Anything else is converted by the server on the fly, which can cost picture quality.' }, sup.join(' · '), 'info'),
        rowEl(
          { icon: 'gear', tone: 'n', label: 'Performance overlay', title: 'Performance overlay', help: 'Shows frame rate and key lag in a corner. For troubleshooting.' },
          settings.get('perf'),
          'toggle',
          toggle('perf', () => setPerf(!!settings.get('perf'))),
        ),
      ]),
    );

    // the About rows' first icon is the koi mark, not a glyph
    const koiIc = list.querySelector('.set-group:last-child .set-row .set-ic');
    if (koiIc) clear(koiIc).appendChild(h('img.set-koi', { src: 'assets/mark.svg', alt: '' }));

    const rows = list.querySelectorAll('.set-row');
    if (keepIdx >= 0 && rows[keepIdx]) ctx.focus(rows[keepIdx], { noScroll: true });
    showPanel(document.querySelector('.set-row.focused'));
  }
  render();
  checkSeerr();
  return { el };
}
