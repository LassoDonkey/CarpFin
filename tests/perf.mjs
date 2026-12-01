// TV-lag benchmark: drives Home rows + a library page with remote keys and records frame times.
//   Headless (6x CPU throttle):  BASE=http://localhost:3599 node tests/perf.mjs
//   Real TV WebView over adb:     adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>
//                                 CDP=http://localhost:9333 BASE=http://localhost:3613 node tests/perf.mjs
// Prints, per scenario: frames, p50/p90/p99 frame time, % of frames over 1.5 vsync (dropped), and
// key→next-frame latency.
import { chromium } from 'playwright-core';
const BASE = process.env.BASE || 'http://localhost:3599';
const CDP = process.env.CDP;
const JF = process.env.JF || 'http://localhost:8096';

let b, p;
if (CDP) {
  b = await chromium.connectOverCDP(CDP);
  p = b.contexts()[0].pages()[0];
  await p.goto(BASE + '/?tv=1');
} else {
  b = await chromium.launch({ executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  p = await b.newPage({ viewport: { width: 960, height: 540 } });
  await p.goto(BASE + '/?tv=1');
}
await p.waitForTimeout(1500);
await p.evaluate(async (JF) => {
  const r = await fetch(JF + '/Users/AuthenticateByName', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'MediaBrowser Client="CarpFin", Device="Perf", DeviceId="perf", Version="0.3.0"' }, body: JSON.stringify({ Username: process.env.JF_USER || 'admin', Pw: process.env.JF_PASS || '' }) }).then((r) => r.json());
  localStorage.setItem('bf.session', JSON.stringify({ server: JF, servers: [JF], serverId: r.ServerId, token: r.AccessToken, userId: r.User.Id, userName: 'admin' }));
  localStorage.setItem('bf.settings', JSON.stringify({ trailers: false }));
}, JF);
await p.evaluate((u) => location.replace(u), BASE + '/?tv=1&r=' + Date.now() + '#/home');
await p.waitForSelector('.hero-btns .btn-play', { timeout: 30000 });
await p.waitForTimeout(4000);
if (!CDP) {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
}
await p.evaluate(() => {
  window.__f = [];
  window.__k = [];
  let last = performance.now();
  const tick = (t) => {
    window.__f.push(t - last);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  document.addEventListener('keydown', (e) => {
    const t0 = e.timeStamp;
    requestAnimationFrame(() => requestAnimationFrame((t) => window.__k.push(performance.now() - t0)));
  }, true);
});

async function scenario(name, seq, gap) {
  await p.evaluate(() => ((window.__f = []), (window.__k = [])));
  for (const k of seq) {
    await p.keyboard.press(k);
    await p.waitForTimeout(gap);
  }
  await p.waitForTimeout(1200);
  const { f, k } = await p.evaluate(() => ({ f: window.__f.slice(2), k: window.__k.slice() }));
  const vs = f.slice().sort((a, b) => a - b)[Math.floor(f.length / 2)] || 16.7;
  f.sort((a, b) => a - b);
  k.sort((a, b) => a - b);
  const pct = (a, q) => (a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))].toFixed(0) : '-');
  const drop = f.filter((x) => x > vs * 1.5).length;
  console.log(
    `${name.padEnd(14)} frames ${String(f.length).padStart(4)}  p50 ${pct(f, 0.5)}  p90 ${pct(f, 0.9)}  p99 ${pct(f, 0.99)}  worst ${f.length ? f[f.length - 1].toFixed(0) : '-'}ms  dropped ${((100 * drop) / f.length).toFixed(1)}%  key→frame p50 ${pct(k, 0.5)} p90 ${pct(k, 0.9)}ms`,
  );
}

const R = 'ArrowRight', L = 'ArrowLeft', D = 'ArrowDown', U = 'ArrowUp';
// slow presses (each move animates fully), then held-key speed (repeat ~ every 90ms)
await scenario('home rows', [D, R, R, R, R, D, R, R, D, R, R, U, U, U, D, R, R, R], 350);
await scenario('home fast', [D, R, R, R, R, R, R, R, R, L, L, L, L, L, L, D, D, D, U, U, U], 90);
await scenario('home down', [D, D, D, D, D, D, U, U, U, U, U, U], 300);
// a library page (Movies), Browse rows
const lib = await p.evaluate(() => {
  const a = Array.prototype.find.call(document.querySelectorAll('.topbar .f'), (e) => /^Movies$/.test(e.textContent.trim()));
  return a ? (a.click(), true) : false;
});
if (lib) {
  await p.waitForSelector('.libview .row .card', { timeout: 20000 });
  await p.waitForTimeout(2500);
  await scenario('library rows', [D, D, R, R, R, R, D, R, R, D, D, D, U, U, U, U], 300);
}
await b.close();
