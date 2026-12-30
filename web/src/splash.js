// The opening (warp.js) as its own small bundle, so it starts before the app loads. window.carpSplash.landed resolves
// when the logo has landed; main.js builds the first screen only then, so heavy work never stutters the warp.
import { warp } from './warp.js';

const sp = document.getElementById('splash');
let landed;
window.carpSplash = { landed: new Promise((r) => (landed = r)) }; // resolves with the time it landed
function onLand() {
  sp.classList.add('landed');
  landed(Date.now());
}
// on a 4K TV the Android shell draws the opening itself, over this page (Opening.java): the web view is only 1080p
const shell = window.BassFinNative;
const native = shell && shell.opening ? shell.opening() : -2;
if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches && native === -2) onLand();
else if (native !== -2) {
  sp.classList.add('native');
  window.carpSplash.land = () => landed(Date.now());
  window.carpSplash.leave = () =>
    new Promise((r) => {
      window.carpSplash.gone = r;
      setTimeout(r, 2500);
      shell.leaveOpening();
    });
  if (native >= 0) landed(Date.now() - native);
} else {
  window.carpSplash.warp = warp({
    stars: document.getElementById('sp-stars'),
    koi: document.getElementById('sp-koi'),
    img: sp.querySelector('.sp-fish img'),
    onLand,
  });
  setTimeout(onLand, 7000); // a device too slow to play it gets the app anyway, never a hanging opening
}
