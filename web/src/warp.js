// The hyperspace opening, shared by the TV app, the iPhone / iPad app and carpfin.com.
// We follow the koi from behind, it winds up, jumps, drops out and turns into the logo.
// Cheap for Fire TV: stars are batched lines on a canvas capped at 1280 wide, the fish is one small canvas.
//
// warp({ stars, koi, img, bg, from, big, y, still, onFrame, onJump, onLand })
//   stars, koi  canvases; stars fills its box, koi is position:absolute at the page's top left
//   img         the logo's fish: the koi lands exactly on it
//   bg          page colour
//   from        { x, y, size }: start as the mark lying there (a launch screen) instead of swimming in from below
//   big         size while we follow it, in logo sizes;  y: how far down the screen it flies (0..1)
//   still       only the drifting stars, no fish
// returns { land(), stop(), resume(), resize() }

// seconds from the start
const CHARGE = 0.65;
const JUMP = 1.05;
const EXIT = 2.2;
const LAND = 2.75;
const DEG = Math.PI / 180;

const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const at = (t, a, b) => clamp((t - a) / (b - a));
const mix = (a, b, k) => a + (b - a) * k;
const out3 = (k) => 1 - Math.pow(1 - k, 3);
const inOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(2 - 2 * k, 3) / 2);

export function warp(o) {
  const { stars, koi, img } = o;
  const bg = o.bg || '#0b0b0c';
  const mid = o.y || 0.67;
  const dpr = window.devicePixelRatio || 1;
  let alive = true;
  let isDown = !!o.still;
  let W, H;
  let lite = false; // a slow device draws half the stars
  let slow = 0;
  let frames = 0;
  function land() {
    if (isDown) return;
    isDown = true;
    if (o.onLand) o.onLand();
  }

  /* ---- stars ---- */
  const sc = stars.getContext('2d');
  let sw, sh, cx, cy, F;
  function resize() {
    W = stars.offsetWidth || window.innerWidth;
    H = stars.offsetHeight || window.innerHeight;
    const k = Math.min(dpr, 1280 / Math.max(W, H));
    sw = stars.width = Math.round(W * k);
    sh = stars.height = Math.round(H * k);
    cx = sw / 2;
    cy = sh * 0.42; // where everything flies out of
    F = Math.max(sw, sh) * 0.34;
  }
  resize();
  const COLORS = ['#ffffff', '#f4e6d4', '#ff6a4d'];
  const field = [];
  for (let i = 0; i < 420; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 0.1 + Math.sqrt(Math.random()) * 1.15;
    field.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, z: 0.08 + Math.random(), c: i % 9 === 0 ? 2 : i % 3 === 0 ? 1 : 0 });
  }
  // soft light at the far end of the tunnel, drawn once
  const core = document.createElement('canvas');
  core.width = core.height = 256;
  const cc = core.getContext('2d');
  const g = cc.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (let i = 0; i <= 12; i++) g.addColorStop(i / 12, 'rgba(255,248,240,' + Math.pow(1 - i / 12, 3.2).toFixed(4) + ')');
  cc.fillStyle = g;
  cc.fillRect(0, 0, 256, 256);

  function speedAt(t) {
    if (t < JUMP) return mix(0.16, 0.02, inOut(at(t, CHARGE - 0.2, JUMP)));
    if (t < EXIT) return mix(0.02, 3, Math.pow(at(t, JUMP, JUMP + 0.3), 2));
    return mix(3, 0.03, out3(at(t, EXIT, EXIT + 0.32)));
  }
  function drawStars(t, dt) {
    const v = speedAt(t);
    const len = v * v * 0.045 + v * 0.05;
    sc.clearRect(0, 0, sw, sh);
    sc.lineCap = 'round';
    const show = at(t, 0, 0.5);
    // one path per colour and depth band: 9 strokes a frame, not 420
    for (let c = 0; c < 3; c++) {
      for (let b = 0; b < 3; b++) {
        sc.beginPath();
        for (let i = 0; i < field.length; i += lite ? 2 : 1) {
          const s = field[i];
          if (s.c !== c || (s.z > 0.7 ? 0 : s.z > 0.35 ? 1 : 2) !== b) continue;
          const z2 = s.z + len;
          const x1 = cx + (s.x / s.z) * F;
          const y1 = cy + (s.y / s.z) * F;
          let x2 = cx + (s.x / z2) * F;
          const y2 = cy + (s.y / z2) * F;
          if (Math.abs(x1 - x2) + Math.abs(y1 - y2) < 0.5) x2 = x1 + 0.5; // a still star is a dot
          sc.moveTo(x1, y1);
          sc.lineTo(x2, y2);
        }
        sc.strokeStyle = COLORS[c];
        sc.globalAlpha = show * [0.35, 0.65, 0.95][b];
        sc.lineWidth = (Math.max(sw, sh) / 1280) * [1.2, 1.9, 2.9][b];
        sc.stroke();
      }
    }
    for (let i = 0; i < field.length; i++) {
      field[i].z -= v * dt;
      if (field[i].z < 0.07) field[i].z += 1;
    }
    // the light opens at the jump and again, briefly, on the way out
    const tunnel = at(t, JUMP, JUMP + 0.25) * (1 - at(t, EXIT, EXIT + 0.3));
    const flash = at(t, EXIT - 0.1, EXIT) * (1 - at(t, EXIT, EXIT + 0.4));
    const size = Math.min(sh, sw * 1.2) * (tunnel * 0.6 + flash * 1.6);
    if (size > 1) {
      sc.globalAlpha = Math.min(1, tunnel * 0.8 + flash * 0.3);
      sc.drawImage(core, cx - size / 2, cy - size / 2, size, size);
    }
    sc.globalAlpha = 1;
  }

  /* ---- fish: the mark, nose up, cut into strips that bend (swimming) and recede (perspective) ---- */
  const small = o.still ? 0 : img.getBoundingClientRect().width; // logo size
  const big = small * (o.big || 3.4); // size while we follow it
  const C = Math.round(big * dpr);
  if (!o.still) koi.width = koi.height = C;
  if (!o.still) koi.style.width = koi.style.height = big + 'px';
  const kc = koi && koi.getContext('2d');
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = C;
  const U = C / 100;
  const STRIPS = 150;
  let phase = 0;

  function drawKoi(tilt, amp) {
    const D = 130;
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);
    const px = (s) => D / (D + s * st);
    const wave = (s) => amp * Math.pow((50 - s) / 100, 1.5) * Math.sin(phase + s * 0.055) * px(s) * U;
    kc.setTransform(1, 0, 0, 1, 0, 0);
    kc.clearRect(0, 0, C, C);
    for (let i = 0; i < STRIPS; i++) {
      const r1 = Math.round((i * C) / STRIPS);
      const r2 = Math.round(((i + 1) * C) / STRIPS);
      const s1 = 50 - r1 / U;
      const s2 = 50 - r2 / U;
      const y1 = Math.round(C / 2 - s1 * ct * px(s1) * U);
      const y2 = Math.round(C / 2 - s2 * ct * px(s2) * U);
      if (y2 <= y1) continue;
      const x1 = wave(s1);
      const shear = (wave(s2) - x1) / (y2 - y1);
      kc.setTransform(px((s1 + s2) / 2), 0, shear, 1, C / 2 + x1 - shear * y1, 0);
      kc.drawImage(sprite, 0, r1, C, r2 - r1, -C / 2, y1, C, y2 - y1);
    }
  }

  function moveKoi(t, dt, home) {
    const warp = at(t, JUMP, JUMP + 0.2) * (1 - at(t, EXIT, EXIT + 0.3));
    phase += dt * Math.PI * 2 * (1.4 - 0.6 * warp);
    const enter = out3(at(t, 0, CHARGE));
    const charge = inOut(at(t, CHARGE, JUMP));
    const surge = out3(at(t, JUMP, JUMP + 0.6));
    const settle = inOut(at(t, JUMP + 0.4, EXIT));
    let y = mix(o.from ? mid + 0.01 : 1.35, mid + 0.01, enter) + 0.05 * charge - 0.09 * surge + 0.02 * settle;
    let scale = 0.92 + 0.12 * charge - 0.2 * surge + 0.06 * settle;
    let x = 0.5 + 0.006 * Math.sin(t * 2) * warp; // it glides; the stars carry the speed
    let turn = 2 * Math.sin(t * 2 + 1) * warp;
    const stretch = 1 + 0.18 * inOut(at(t, JUMP, JUMP + 0.25)) * (1 - inOut(at(t, JUMP + 0.25, JUMP + 0.8)));
    // out of hyperspace: bank round, flatten to face us, settle where the logo is
    const e = inOut(at(t, EXIT, LAND));
    x = mix(x * W, home.x, e);
    y = mix(y * H, home.y, e) - Math.sin(e * Math.PI) * H * 0.05;
    turn = mix(turn, 62, e);
    scale = mix(scale, small / big, e);
    let flat = e;
    if (o.from) {
      // from the launch screen: lying there as the mark, it turns away from us and swims off
      const f = 1 - inOut(at(t, 0.1, CHARGE + 0.2));
      x = mix(x, o.from.x, f);
      y = mix(y, o.from.y, f);
      turn = mix(turn, 62, f);
      scale = mix(scale, o.from.size / big, f);
      flat = Math.max(e, f);
    }
    drawKoi(mix(56 * DEG, 0, flat), mix(11 - 4 * warp, 0, flat));
    koi.style.opacity = o.from ? 1 : at(t, 0, 0.25);
    koi.style.transform =
      'translate3d(' + (x - big / 2) + 'px,' + (y - big / 2) + 'px,0) rotate(' + turn + 'deg) scale(' + scale + ',' + scale * stretch + ')';
  }

  function drawSprite() {
    const s = sprite.getContext('2d');
    s.translate(C / 2, C / 2);
    s.rotate(-62 * DEG); // the mark points 28° above right; stand it nose up
    // the fins are slightly see-through: back them with the page colour so streaks don't show through the fish
    for (let i = 0; i < 3; i++) s.drawImage(img, -C / 2, -C / 2, C, C);
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = bg;
    s.fillRect(-C, -C, 2 * C, 2 * C);
    s.globalCompositeOperation = 'source-over';
    s.drawImage(img, -C / 2, -C / 2, C, C);
  }
  let t = 0;
  let last = 0;
  let home = null;
  let jumped = false;
  function frame(now) {
    if (!alive) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; // a hitch slows the story, never skips the jump
    last = now;
    t += dt;
    if (dt) {
      frames++;
      if (dt > 0.036) slow++; // under 28 frames a second
      if (frames > 12 && slow > frames * 0.4) lite = true;
    }
    drawStars(o.still ? LAND + t : t, dt);
    if (!isDown) {
      // measured late: fonts and layout may still move the logo while we fly
      if (!home || t < EXIT) {
        const r = img.getBoundingClientRect();
        home = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      if (t >= JUMP && !jumped) {
        jumped = true;
        if (o.onJump) o.onJump();
      }
      moveKoi(Math.min(t, LAND), dt, home);
      if (t >= LAND) land();
    }
    if (o.onFrame) {
      const f = o.onFrame;
      o.onFrame = null;
      requestAnimationFrame(f); // the first picture is up
    }
    requestAnimationFrame(frame);
  }
  function run() {
    if (!o.still) drawSprite();
    requestAnimationFrame(frame);
  }
  if (o.still || (img.complete && img.naturalWidth)) run();
  else {
    img.addEventListener('load', run);
    img.addEventListener('error', land);
  }
  if (!o.still) setTimeout(land, 6000); // never hold the page back (hidden page, no frames)

  return { land, resize, stop: () => (alive = false), resume() { if (!alive) { alive = true; last = 0; requestAnimationFrame(frame); } } };
}
