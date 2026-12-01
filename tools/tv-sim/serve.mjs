// CarpFin TV simulator: builds web/ to .sim-dist, serves it + a TV frame with a remote,
// rebuilds and reloads the TV on every change in web/. Run: node tools/tv-sim/serve.mjs  → http://localhost:3598
import { createServer } from 'http';
import { readFileSync, existsSync, statSync, watch } from 'fs';
import { execFileSync } from 'child_process';
import { join, extname, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const out = join(root, 'tools/tv-sim/.sim-dist');
const PORT = +process.env.PORT || 3598;
const clients = new Set();

function rebuild() {
  try {
    execFileSync('node', ['build.mjs', out], { cwd: root, env: { ...process.env, BASSFIN_NO_APK: '1' }, stdio: 'pipe' });
    console.log(new Date().toLocaleTimeString(), 'rebuilt');
    for (const c of clients) c.write('data: reload\n\n');
  } catch (e) { console.error(String(e.stderr || e)); }
}
rebuild();
let t;
watch(join(root, 'web'), { recursive: true }, () => { clearTimeout(t); t = setTimeout(rebuild, 150); });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp4': 'video/mp4' };
createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('retry: 1000\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
  }
  let f = url === '/' ? join(here, 'sim.html') : join(out, url.replace(/^\/app\/?/, '/') || '/');
  if (url === '/app' || url === '/app/') f = join(out, 'index.html');
  if (!f.startsWith(here) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': types[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(f));
}).listen(PORT, () => console.log('CarpFin TV sim → http://localhost:' + PORT));
