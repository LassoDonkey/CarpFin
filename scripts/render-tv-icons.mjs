// webOS + Tizen icons and the webOS splash, from the koi mark (headless Brave). Output goes in platforms/.
import { chromium } from 'playwright-core';
import { readFileSync } from 'fs';
const mark = 'data:image/svg+xml;base64,' + readFileSync('web/assets/mark.svg').toString('base64');
const font = 'data:font/woff2;base64,' + readFileSync('web/assets/fonts/inter.woff2').toString('base64');
const css = `@font-face{font-family:I;src:url(${font})}*{margin:0}body{font-family:I;background:transparent}`;
const icon = (n) => `<style>${css}.i{width:${n}px;height:${n}px;border-radius:${n * 0.22}px;background:radial-gradient(circle at 70% 25%,#3a1a12,#0b0908 70%);display:flex;align-items:center;justify-content:center}.i img{width:${n * 0.78}px}</style><div class="i"><img src="${mark}"></div>`;
const splash = `<style>${css}.s{width:1920px;height:1080px;background:#0b0b0c;display:flex;align-items:center;justify-content:center}.s img{width:150px;margin-right:30px}.s span{color:#f5f5f7;font-size:110px;font-weight:700;letter-spacing:-4px}.s em{font-style:normal;color:#ec4a2e}</style><div class="s"><img src="${mark}"><span>Carp<em>Fin</em></span></div>`;
const b = await chromium.launch({ executablePath: process.env.BRAVE || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', headless: true });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
for (const [n, out] of [[80, 'platforms/webos/icon-80.png'], [130, 'platforms/webos/icon-130.png'], [512, 'platforms/tizen/icon-512.png']]) {
  await p.setContent(icon(n)); await p.waitForTimeout(200);
  await (await p.$('.i')).screenshot({ path: out, omitBackground: true });
}
await p.setContent(splash); await p.waitForTimeout(300);
await (await p.$('.s')).screenshot({ path: 'platforms/webos/splash.png' });
await b.close();
console.log('tv icons rendered');
