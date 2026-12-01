// Renders the Android TV banner (640x360) and launcher icons from HTML using headless Brave.
import { chromium } from 'playwright-core';
import { readFileSync } from 'fs';
const mark = 'data:image/svg+xml;base64,' + readFileSync('web/assets/mark.svg').toString('base64');
const art = 'data:image/jpeg;base64,' + readFileSync('web/assets/keyart.jpg').toString('base64');
const font = 'data:font/woff2;base64,' + readFileSync('web/assets/fonts/inter.woff2').toString('base64');
const css = `@font-face{font-family:I;src:url(${font})}*{margin:0}body{font-family:I;background:#0b0908}`;
const banner = `<style>${css}
.b{position:relative;width:640px;height:360px;overflow:hidden;background:#0b0908}
.b img.art{position:absolute;right:-120px;top:-20px;height:400px}
.b .s{position:absolute;inset:0;background:linear-gradient(90deg,#0b0908 34%,rgba(11,9,8,.7) 62%,rgba(11,9,8,.15))}
.w{position:absolute;left:48px;top:0;bottom:0;display:flex;align-items:center}
.w img{width:118px;margin-right:22px}</style><style>.w span{color:#f7f1ea;font-size:84px;font-weight:700;letter-spacing:-3px}.w em{font-style:normal;color:#ec4a2e}</style>
<div class="b"><img class="art" src="${art}"><div class="s"></div><div class="w"><img src="${mark}"><span>Carp<em>Fin</em></span></div></div>`;
const iconHtml = (n) => `<style>${css}.i{width:${n}px;height:${n}px;border-radius:${n * 0.22}px;background:radial-gradient(circle at 70% 25%,#3a1a12,#0b0908 70%);display:flex;align-items:center;justify-content:center}.i img{width:${n * 0.78}px}</style><div class="i"><img src="${mark}"></div>`;
const b = await chromium.launch({ executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', headless: true });
const p = await b.newPage({ viewport: { width: 700, height: 400 } });
await p.setContent(banner); await p.waitForTimeout(300);
await (await p.$('.b')).screenshot({ path: 'android/res/drawable-xhdpi/banner.png' });
for (const [n, dir] of [[96, 'mipmap-xhdpi'], [192, 'mipmap-xxxhdpi']]) {
  await p.setContent(iconHtml(n)); await p.waitForTimeout(200);
  await (await p.$('.i')).screenshot({ path: `android/res/${dir}/ic_launcher.png`, omitBackground: true });
}
await b.close();
console.log('icons rendered');
