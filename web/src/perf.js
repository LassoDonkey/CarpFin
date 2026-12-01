// Optional on-screen frame meter (Settings → Performance overlay). rAF gaps include raster/compositor
// backpressure, so this shows the lag you feel on a TV, not just JavaScript time.
import { settings } from './store.js';

let el = null;
let frames = [];
let last = 0;
let on = false;
let keys = []; // press → next painted frame, ms

// call at the start of a key handler with the event's timeStamp
export function keyMark(ts) {
  if (!on || !ts) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    keys.push(performance.now() - ts);
    if (keys.length > 40) keys.shift();
  }));
}

function tick(t) {
  if (!on) return;
  if (last) frames.push({ t, d: t - last });
  last = t;
  const cut = t - 10000;
  while (frames.length && frames[0].t < cut) frames.shift();
  requestAnimationFrame(tick);
}

function render() {
  if (!on || !el) return;
  const ds = frames.map((f) => f.d).sort((a, b) => a - b);
  if (!ds.length) return;
  const p = (q) => Math.round(ds[Math.min(ds.length - 1, Math.floor(q * ds.length))]);
  const jank = ds.filter((d) => d > 34).length;
  const fps = Math.round((1000 * ds.length) / ds.reduce((a, b) => a + b, 0));
  const ks = keys.slice().sort((a, b) => a - b);
  const kp = (q) => (ks.length ? Math.round(ks[Math.min(ks.length - 1, Math.floor(q * ks.length))]) : 0);
  el.textContent = 'key p50 ' + kp(0.5) + 'ms p90 ' + kp(0.9) + 'ms · fps ' + fps + ' · jank ' + Math.round((100 * jank) / ds.length) + '% · p90 ' + p(0.9) + 'ms · worst ' + p(1) + 'ms (10s)';
}

export function setPerf(v) {
  on = !!v;
  if (on && !el) {
    el = document.createElement('div');
    el.className = 'perf';
    document.body.appendChild(el);
    setInterval(render, 500);
  }
  if (el) el.style.display = on ? 'block' : 'none';
  frames = [];
  last = 0;
  if (on) requestAnimationFrame(tick);
}

export function initPerf() {
  if (settings.get('perf')) setPerf(true);
}
