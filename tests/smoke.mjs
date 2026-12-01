// End-to-end smoke test in headless Brave, driven only by remote keys (arrows / Enter / Escape).
// Usage: BASE=http://localhost:3599 JF_USER=<test user> JF_PASS=<password> node tests/smoke.mjs [outdir]

import { chromium } from 'playwright-core';
import { mkdirSync } from 'fs';

const BASE = process.env.BASE || 'http://localhost:3599';
const OUT = process.argv[2] || 'tests/out/shots';
const BRAVE = process.env.BRAVE || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
mkdirSync(OUT, { recursive: true });

const errors = [];
const results = [];
const ok = (name, pass, extra) => {
  results.push({ name, pass, extra });
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (extra ? '  — ' + extra : ''));
};

const browser = await chromium.launch({
  executablePath: BRAVE,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--disable-audio-output', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 0.5 });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));

const key = async (k, n = 1, gap = 180) => {
  for (let i = 0; i < n; i++) {
    await page.keyboard.press(k);
    await page.waitForTimeout(gap);
  }
};
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const focused = () => page.evaluate(() => {
  const f = document.querySelector('.focused');
  return f ? (f.getAttribute('aria-label') || f.textContent || f.className).trim().slice(0, 60) : null;
});

try {
  await page.goto(BASE + '/?tv=1', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.login-panel h1', { timeout: 15000 });
  await page.waitForFunction(() => /Who/.test(document.querySelector('.login-panel h1')?.textContent || ''), null, { timeout: 15000 });
  await page.waitForTimeout(600);
  await shot('01-login-users');
  ok('login: server auto-found, user list shown', true);

  // manual sign-in via remote
  await page.waitForSelector('text=Sign in manually');
  await page.click('text=Sign in manually');
  await page.waitForSelector('input[type=password]');
  await page.focus('input[type=text]');
  await page.fill('input[type=text]', process.env.JF_USER || 'admin');
  await page.focus('input[type=password]');
  await page.fill('input[type=password]', process.env.JF_PASS || '');
  await key('Enter');
  await page.waitForSelector('.home', { timeout: 20000 });
  await page.waitForSelector('.hero-btns .btn-play', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot('02-home-hero-art');
  ok('home: spotlight + play button', !!(await page.$('.hero-btns .btn-play')), await focused());

  // trailer after the art
  const trailerOn = await page.waitForSelector('.home.trailer-on', { timeout: 16000 }).then(() => true, () => false);
  await page.waitForTimeout(1500);
  await shot('03-home-hero-trailer');
  ok('home: trailer fades in after artwork', trailerOn, trailerOn ? '' : '(no trailer for featured title, or YouTube blocked headless)');

  // next featured with right past the last button
  const t1 = await page.evaluate(() => document.querySelector('.spot-info')?.textContent);
  await key('ArrowRight', 5);
  await page.waitForTimeout(1200);
  const t2 = await page.evaluate(() => document.querySelector('.spot-info')?.textContent);
  ok('home: right at the end of buttons = next featured', t1 !== t2);

  // into the rows
  await key('ArrowDown');
  await page.waitForTimeout(1500);
  await shot('04-home-browse');
  const inRows = await page.evaluate(() => !!document.querySelector('.rows .focused'));
  ok('home: down goes into rows (browse mode)', inRows && !!(await page.$('.home.mode-browse')), await focused());
  await key('ArrowRight', 3);
  await key('ArrowDown');
  await page.waitForTimeout(1200);
  await shot('05-home-row2');
  await key('ArrowDown', 2);
  await page.waitForTimeout(1500);
  await shot('06-home-row4');

  // open a title
  await key('Enter');
  await page.waitForSelector('.detail.ready', { timeout: 15000 });
  await page.waitForTimeout(1500);
  await shot('07-detail');
  ok('detail: opens with Play focused', /Play|Resume/.test((await focused()) || ''), await focused());
  await key('ArrowDown');
  await page.waitForTimeout(900);
  await shot('08-detail-rows');
  await key('Escape');
  await page.waitForTimeout(900);
  ok('back returns to home with focus kept', !!(await page.$('.home:not(.back)')) && (await page.evaluate(() => !!document.querySelector('.rows .focused'))));

  // nav to a library: up to the nav bar, then walk right until we're on Movies
  await key('ArrowUp', 6);
  for (let i = 0; i < 8 && !/^Movies$/.test((await focused()) || ''); i++) await key((await page.evaluate(() => { const l=[...document.querySelectorAll('.home .nav-link')]; return l.indexOf(document.querySelector('.home .nav-link.focused')) > l.findIndex((x) => x.textContent === 'Movies'); })) ? 'ArrowLeft' : 'ArrowRight');
  const lib = await focused();
  await key('Enter');
  await page.waitForSelector('.gridview .card', { timeout: 15000 });
  await page.waitForTimeout(1200);
  await shot('09-library');
  ok('library grid loads', true, lib);
  await key('ArrowDown', 3);
  await page.waitForTimeout(800);
  await shot('10-library-scrolled');
  await key('Escape');
  await page.waitForTimeout(600);

  // search
  await page.evaluate(() => (location.hash = '/search'));
  await page.waitForSelector('.kb .key');
  await page.waitForTimeout(400);
  for (const ch of 'big') {
    const idx = 'abcdefghijklmnopqrstuvwxyz'.indexOf(ch);
    await page.evaluate((i) => document.querySelectorAll('.kb .key')[i].click(), idx);
  }
  await page.waitForTimeout(1600);
  await shot('11-search');
  const nres = await page.$$eval('.results .card', (c) => c.length);
  ok('search returns results', nres > 0, nres + ' results');

  // settings
  await page.evaluate(() => (location.hash = '/settings'));
  await page.waitForSelector('.set-row');
  await page.waitForTimeout(500);
  await shot('12-settings');

  // play the multi-version test movie (direct play)
  const id = await page.evaluate(async () => {
    const s = JSON.parse(localStorage.getItem('bf.session'));
    const r = await fetch(s.server + '/Items?userId=' + s.userId + '&Recursive=true&IncludeItemTypes=Movie&searchTerm=Big%20Test', {
      headers: { Authorization: 'MediaBrowser Client="t", Device="t", DeviceId="t", Version="1", Token="' + s.token + '"' },
    }).then((r) => r.json());
    return r.Items[0] && r.Items[0].Id;
  });
  if (id) {
    await page.evaluate((i) => (location.hash = '/item/' + i), id);
    await page.waitForSelector('.detail.ready');
    await page.waitForTimeout(1500);
    await shot('13-detail-versions');
    ok('detail: Versions button for multi-version movie', !!(await page.$('[aria-label=Versions]')));
    await key('Enter');
    await page.waitForSelector('.player', { timeout: 10000 });
    const playing = await page
      .waitForFunction(() => {
        const v = document.querySelector('.player video');
        return v && v.currentTime > 1.5 && !v.paused;
      }, null, { timeout: 25000 })
      .then(() => true, () => false);
    await page.waitForTimeout(800);
    await key('ArrowUp');
    await page.waitForTimeout(500);
    await shot('14-player-osd');
    const method = await page.evaluate(() => document.querySelector('.player video').currentSrc.slice(0, 160));
    ok('player: video plays', playing, method);
    await key('ArrowRight'); // seek +30 when osd focused on pp? (osd on → moves focus)
    // Back: cancel the pending seek → hide controls → leave
    await key('Escape');
    await key('Escape');
    await key('Escape');
    await page.waitForTimeout(800);
    ok('player: back exits to the title page', !!(await page.$('.detail:not(.back)')));
  } else ok('find Big Test Movie on dev', false);
} catch (e) {
  ok('run', false, e.message);
  await shot('zz-error').catch(() => {});
}

console.log('\nerrors:\n' + (errors.length ? errors.join('\n') : '(none)'));
await browser.close();
process.exit(results.every((r) => r.pass) ? 0 : 1);
