// The opening (warp.js) as its own small bundle, so it starts before the app loads. window.carpSplash.landed resolves
// when the ending is over; main.js builds the first screen only then, so heavy work never stutters it.
import { warp } from './warp.js';

const sp = document.getElementById('splash');
let landed;
window.carpSplash = { landed: new Promise((r) => (landed = r)) };
const onLand = () => sp.classList.add('landed');
function onDone() {
  sp.classList.add('done');
  landed();
}
if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) {
  onLand();
  onDone();
} else {
  window.carpSplash.warp = warp({
    stars: document.getElementById('sp-stars'),
    koi: document.getElementById('sp-koi'),
    img: sp.querySelector('.sp-fish img'),
    onLand,
    onDone,
  });
  // a device too slow to play it gets the app anyway, never a hanging opening
  setTimeout(() => {
    onLand();
    onDone();
  }, 7000);
}
