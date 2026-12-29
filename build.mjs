// Build web/ → dist/ (bundled, old-TV-safe JS) for the server, the Android shell and webOS/Tizen packages.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'fs';

const out = process.argv[2] || 'dist';
const stamp = Date.now().toString(36);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ['web/src/main.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['chrome53'],
  outfile: out + '/app.js',
  legalComments: 'none',
  define: { __BUILD__: JSON.stringify(stamp), __VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version) },
  logLevel: 'warning',
});
await build({ entryPoints: ['web/src/splash.js'], bundle: true, minify: true, format: 'iife', target: ['chrome53'], outfile: out + '/splash.js', logLevel: 'warning' });
writeFileSync(out + '/index.html', readFileSync('web/index.html', 'utf8').replace(/__BUILD__/g, stamp));
cpSync('web/styles.css', out + '/styles.css');
cpSync('web/assets', out + '/assets', { recursive: true });
// config.json: server list for this install (empty = ask the user). BASSFIN_CONFIG or a private home/config.json overrides it.
const cfg = process.env.BASSFIN_CONFIG || (!process.env.CARPFIN_PUBLIC && existsSync('home/config.json') ? 'home/config.json' : 'web/config.json');
writeFileSync(out + '/config.json', existsSync(cfg) ? readFileSync(cfg) : '{}');
// TV app (APK) releases: scripts/release-apk.sh puts the signed APK + release/apk.json in the repo,
// the app offers it when its versionCode is newer than the installed shell
let apk;
if (!process.env.BASSFIN_NO_APK && existsSync('release/apk.json') && existsSync('release/bassfin.apk')) {
  apk = JSON.parse(readFileSync('release/apk.json', 'utf8'));
  mkdirSync(out + '/apk', { recursive: true });
  cpSync('release/bassfin.apk', out + '/apk/bassfin-' + apk.code + '.apk');
  apk.url = 'apk/bassfin-' + apk.code + '.apk';
}
writeFileSync(out + '/version.json', JSON.stringify({ build: stamp, version: JSON.parse(readFileSync('package.json', 'utf8')).version, apk }));
console.log('built ' + out + ' (' + stamp + ')');
