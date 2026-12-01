// Watch Party end-to-end: two headless browsers (separate devices) on a dev Jellyfin.
// Usage: BASE=http://localhost:3597 JF=http://host:8097 JF_USER=<test user> JF_PASS=<password> node tests/party.mjs [outdir]
// Use a dev/test account: this plays a movie.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'fs';

const BASE = process.env.BASE || 'http://localhost:3597';
const JF = process.env.JF || 'http://localhost:8096';
const OUT = process.argv[2] || 'tests/out/party';
const BRAVE = process.env.BRAVE || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
mkdirSync(OUT, { recursive: true });
let fails = 0;
const ok = (name, pass, extra) => {
  if (!pass) fails++;
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (extra ? '  — ' + extra : ''));
};

async function auth(dev) {
  const r = await fetch(JF + '/Users/AuthenticateByName', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `MediaBrowser Client="CarpFin", Device="Test", DeviceId="${dev}", Version="test"` },
    body: JSON.stringify({ Username: process.env.JF_USER || 'admin', Pw: process.env.JF_PASS || '' }),
  });
  const a = await r.json();
  return { server: JF, serverId: a.ServerId, token: a.AccessToken, userId: a.User.Id, userName: a.User.Name };
}

const browser = await chromium.launch({
  executablePath: BRAVE,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--disable-audio-output', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
async function client(name) {
  const dev = 'party-test-' + name;
  const s = await auth(dev);
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 0.5 });
  await ctx.addInitScript(([d, ss]) => {
    localStorage.setItem('bf.device', JSON.stringify(d));
    localStorage.setItem('bf.session', JSON.stringify(ss));
  }, [dev, s]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  return { page, s };
}
const pos = (p) => p.evaluate(() => {
  const v = document.querySelector('video.pv');
  return v ? { t: v.currentTime, paused: v.paused, hash: location.hash } : null;
});
const pick = async (p, text) => {
  await p.waitForSelector('.modal .pick', { timeout: 8000 });
  await p.click(`.modal .pick:has-text("${text}")`);
};

const A = await client('a');
const B = await client('b');
try {
  const items = await fetch(JF + `/Items?userId=${A.s.userId}&Recursive=true&IncludeItemTypes=Movie&Limit=1&SortBy=Random`, { headers: { Authorization: `MediaBrowser Token="${A.s.token}"` } }).then((r) => r.json());
  const movie = items.Items[0];
  console.log('movie:', movie.Name);

  await A.page.goto(BASE + '/#/item/' + movie.Id);
  await A.page.waitForSelector('[aria-label="Watch Party"]', { timeout: 20000 });
  await A.page.screenshot({ path: OUT + '/a-detail.png' });
  await A.page.click('[aria-label="Watch Party"]');
  await A.page.waitForTimeout(600);
  await A.page.screenshot({ path: OUT + '/a-sheet.png' });
  await pick(A.page, 'Start a watch party');
  await A.page.waitForFunction(() => /#\/play\/.*party=1/.test(location.hash), null, { timeout: 15000 });
  await A.page.waitForFunction(() => { const v = document.querySelector('video.pv'); return v && !v.paused && v.currentTime > 0.5; }, null, { timeout: 40000 });
  ok('A: starts a party and the movie plays', true, JSON.stringify(await pos(A.page)));

  await B.page.goto(BASE + '/#/settings');
  await B.page.waitForSelector('.set-row:has-text("Join a watch party")', { timeout: 20000 });
  await B.page.click('.set-row:has-text("Join a watch party")');
  await B.page.waitForTimeout(800);
  await B.page.screenshot({ path: OUT + '/b-sheet.png' });
  await pick(B.page, 'Join');
  await B.page.waitForFunction(() => /#\/play\//.test(location.hash), null, { timeout: 15000 });
  await B.page.waitForFunction(() => { const v = document.querySelector('video.pv'); return v && !v.paused && v.currentTime > 0.5; }, null, { timeout: 40000 });
  await B.page.waitForTimeout(6000); // let drift correction settle
  let a = await pos(A.page), b = await pos(B.page);
  ok('B: joins and plays the same movie', a.hash.split('?')[0] === b.hash.split('?')[0], a.hash + ' / ' + b.hash);
  ok('in sync while playing', Math.abs(a.t - b.t) < 0.6, `A ${a.t.toFixed(2)}  B ${b.t.toFixed(2)}`);
  await A.page.screenshot({ path: OUT + '/a-playing.png' });
  await B.page.screenshot({ path: OUT + '/b-playing.png' });

  // A pauses with the remote (OK while the controls are hidden)
  await A.page.evaluate(() => window.bassfinKey('playpause'));
  await A.page.waitForTimeout(2500);
  a = await pos(A.page); b = await pos(B.page);
  ok('A pauses → both paused', a.paused && b.paused, `A ${a.paused} ${a.t.toFixed(2)}  B ${b.paused} ${b.t.toFixed(2)}`);
  ok('paused at the same spot', Math.abs(a.t - b.t) < 0.4);

  // B jumps ahead (fast-forward key = +30 s)
  const before = b.t;
  await B.page.evaluate(() => window.bassfinKey('ff'));
  await B.page.waitForTimeout(5000);
  a = await pos(A.page); b = await pos(B.page);
  ok('B seeks +30s → both move there', Math.abs(a.t - (before + 30)) < 2 && Math.abs(a.t - b.t) < 0.5, `A ${a.t.toFixed(2)}  B ${b.t.toFixed(2)} (from ${before.toFixed(2)})`);

  // B resumes
  await B.page.evaluate(() => window.bassfinKey('play'));
  await B.page.waitForTimeout(5000);
  a = await pos(A.page); b = await pos(B.page);
  ok('B plays → both play, in sync', !a.paused && !b.paused && Math.abs(a.t - b.t) < 0.6, `A ${a.t.toFixed(2)}  B ${b.t.toFixed(2)}`);
  await B.page.screenshot({ path: OUT + '/b-after.png' });

  // party pill shows 2 people
  const pill = await A.page.evaluate(() => { const b = document.querySelector('[data-k="party"] em'); return b && b.textContent; });
  ok('A: Party pill shows 2 people', pill === '2', pill);

  // B leaves via Back
  await B.page.evaluate(() => window.bassfinBack());
  await B.page.waitForTimeout(400);
  await B.page.evaluate(() => window.bassfinBack());
  await B.page.waitForTimeout(2500);
  const pill2 = await A.page.evaluate(() => { const b = document.querySelector('[data-k="party"] em'); return b && b.textContent; });
  ok('B exits the player → leaves, A sees 1', pill2 === '1', pill2);
  a = await pos(A.page);
  ok('A keeps playing after B leaves', a && !a.paused);
  await A.page.evaluate(() => window.bassfinBack());
  await A.page.waitForTimeout(300);
  await A.page.evaluate(() => window.bassfinBack());
  await A.page.waitForTimeout(1500);
  ok('no page errors', !A.page.errors.length && !B.page.errors.length, A.page.errors.concat(B.page.errors).join(' | '));
} catch (e) {
  ok('run', false, e.message);
  await A.page.screenshot({ path: OUT + '/a-fail.png' });
  await B.page.screenshot({ path: OUT + '/b-fail.png' });
}
await browser.close();
process.exit(fails ? 1 : 0);
