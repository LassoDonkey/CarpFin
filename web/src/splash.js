// The opening (warp.js) as its own small bundle, so it starts before the app loads. window.carpSplash.landed resolves
// when the logo has landed; main.js builds the first screen only then, so heavy work never stutters the warp.
import { warp } from './warp.js';

const sp = document.getElementById('splash');
let landed;
window.carpSplash = { landed: new Promise((r) => (landed = r)) };
function onLand() {
  sp.classList.add('landed');
  landed();
}
if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) onLand();
else {
  window.carpSplash.warp = warp({
    stars: document.getElementById('sp-stars'),
    koi: document.getElementById('sp-koi'),
    img: sp.querySelector('.sp-fish img'),
    onLand,
  });
  setTimeout(onLand, 7000); // a device too slow to play it gets the app anyway, never a hanging opening
}
