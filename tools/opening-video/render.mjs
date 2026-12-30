// Renders the hyperspace opening to 3840x2160, 60 frames a second, for 4K TVs (android/assets/opening.mp4).
// TVs draw apps at 1080p and stretch them; video is the one thing they all show in real 4K.
// It films the real splash (web/index.html + styles.css + src/warp.js) frame by frame with a fake clock, so run it
// again whenever the opening changes. The last second slows the stars to a stop: the TV holds the last frame.
// Usage: FFMPEG=/path/to/ffmpeg node tools/opening-video/render.mjs <frames dir> [out.mp4]
import { chromium } from 'playwright-core';
import { build } from 'esbuild';
import { mkdirSync, readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { join } from 'path';

const dir = process.argv[2];
const out = process.argv[3] || 'android/assets/opening.mp4';
const BRAVE = process.env.BRAVE || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const FPS = 60;
const SECONDS = 6;
const LAND = 2.75; // warp.js
const N = FPS * SECONDS;
const WORKERS = 6;
mkdirSync(dir, { recursive: true });

// warp.js is tuned for a TV's browser: undo its savings for the film
const swap = (s, a, b) => {
  if (!s.includes(a)) throw new Error('warp.js changed, not found: ' + a);
  return s.replace(a, b);
};
let src = readFileSync('web/src/warp.js', 'utf8');
src = swap(src, '1280 / Math.max(W, H)', '3840 / Math.max(W, H)');
src = swap(src, 'const STRIPS = 150', 'const STRIPS = 1250');
src = swap(src, 'const C = Math.round(big * dpr)', 'const C = Math.round(big * dpr * 2)');
src = swap(src, 'lite = true', 'lite = false');
src = swap(src, 'const v = speedAt(t);', `const v = speedAt(t) * (1 - inOut(at(t, ${SECONDS - 1.2}, ${SECONDS - 0.1})));`);
src += `
const sp = document.getElementById('splash');
warp({ stars: document.getElementById('sp-stars'), koi: document.getElementById('sp-koi'), img: sp.querySelector('.sp-fish img'), onLand: () => sp.classList.add('landed') });`;
const js = (await build({ stdin: { contents: src, resolveDir: 'web/src' }, bundle: true, write: false, format: 'iife' })).outputFiles[0].text;
const mark = 'data:image/svg+xml;base64,' + readFileSync('web/assets/mark.svg').toString('base64');
const font = 'data:font/woff2;base64,' + readFileSync('web/assets/fonts/inter.woff2').toString('base64');
const css = readFileSync('web/styles.css', 'utf8').replace(/url\('assets\/fonts\/inter\.woff2'\)/, `url('${font}')`);
const body = readFileSync('web/index.html', 'utf8').match(/<div id="splash">[\s\S]*?<canvas id="sp-koi"><\/canvas>\s*<\/div>/)[0].replace(/src="assets\/mark\.svg[^"]*"/, `src="${mark}"`);

async function worker(from, to) {
  const browser = await chromium.launch({ executablePath: BRAVE, headless: true, args: ['--use-angle=metal', '--disable-audio-output', '--force-color-profile=srgb'] });
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 })).newPage();
  page.on('pageerror', (e) => { console.error(e); process.exit(1); });
  await page.setContent(`<!doctype html><html class="tv"><head><style>${css}</style></head><body>${body}</body></html>`);
  await page.evaluate(async () => {
    await document.fonts.load('800 100px InterV');
    await document.fonts.ready;
    await document.querySelector('.sp-fish img').decode();
    let seed = 7; // every worker flies through the same stars
    Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    window.q = [];
    window.realRaf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => window.q.push(f);
    window.setTimeout = () => 0;
  });
  await page.addScriptTag({ content: js });
  const step = (a, b) =>
    page.evaluate(async ([a, b, fps, land]) => {
      for (let i = a; i <= b; i++) window.q.splice(0).forEach((f) => f(1000 + (i * 1000) / fps));
      const ms = (b / fps - land) * 1000;
      document.getAnimations().forEach((x) => { x.pause(); x.currentTime = Math.max(0, ms); });
      await new Promise((r) => window.realRaf(() => window.realRaf(r)));
    }, [a, b, FPS, LAND]);
  if (from) await step(0, from - 1);
  for (let i = from; i < to; i++) {
    await step(i, i);
    await page.screenshot({ path: join(dir, String(i).padStart(4, '0') + '.png'), animations: 'allow' });
  }
  await browser.close();
}
const per = Math.ceil(N / WORKERS);
await Promise.all(Array.from({ length: WORKERS }, (_, w) => worker(w * per, Math.min(N, (w + 1) * per))));
console.log('frames done');
execFileSync(process.env.FFMPEG || 'ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', join(dir, '%04d.png'),
  '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p',
  '-c:v', 'libx265', '-preset', 'medium', '-crf', '17', '-tag:v', 'hvc1',
  '-x265-params', 'log-level=error:level-idc=5.1:high-tier=0:vbv-maxrate=38000:vbv-bufsize=38000:keyint=60:colorprim=bt709:transfer=bt709:colormatrix=bt709:range=limited',
  '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', '-an', out], { stdio: 'inherit' });
console.log('wrote ' + out);
