// The hyperspace opening, shared by the TV app, the iPhone / iPad app and carpfin.com.
// We follow the koi from behind, it winds up, jumps, drops out with a shockwave, trails stardust round to the logo
// and lands there like on water: ripples, droplets, a streak of light behind the name, one last wriggle.
// Cheap for Fire TV: stars are batched lines on a canvas capped at 1280 wide, the fish is one small canvas.
//
// warp({ stars, koi, img, bg, from, big, y, still, onFrame, onJump, onLand, onDone })
//   stars, koi  canvases; stars fills its box, koi is position:absolute at the page's top left
//   img         the logo's fish: the koi lands exactly on it
//   bg          page colour
//   from        { x, y, size }: start as the mark lying there (a launch screen) instead of swimming in from below
//   big         size while we follow it, in logo sizes;  y: how far down the screen it flies (0..1)
//   still       only the drifting stars, no fish
//   onLand      touchdown: bring in the name. The koi canvas is still the fish, it wriggles for a moment
//   onDone      the ending is over: show img, hide koi; heavy work can start
// returns { land() skip to the end, leave() one more jump, through the logo, while the page fades it out,
//           stop(), resume(), resize() }

// seconds from the start
const CHARGE = 0.65;
const JUMP = 1.05;
const EXIT = 2.2;
const LAND = 2.85;
const FINALE = 0.95; // from touchdown to onDone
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
  let isDone = isDown;
  let downAt = 0; // when it touched down
  let leftAt = 0; // when leave() was called
  let W, H, K; // K: canvas pixels per page pixel
  let lite = false; // a slow device: half the stars, less light. Decided from the frames before the ending
  let slow = 0;
  let frames = 0;
  function touchdown() {
    if (isDown) return;
    isDown = true;
    downAt = t;
    if (o.onLand) o.onLand();
  }
  function finish() {
    if (isDone) return;
    isDone = true;
    if (o.onDone) o.onDone();
  }
  function land() {
    if (!isDown) t = Math.max(t, LAND + 0.1); // skipped: straight to the splash, no stars rushing on behind it
    touchdown();
    finish();
  }

  /* ---- stars ---- */
  const sc = stars.getContext('2d');
  let sw, sh, cx, cy, F;
  function resize() {
    W = stars.offsetWidth || window.innerWidth;
    H = stars.offsetHeight || window.innerHeight;
    K = Math.min(dpr, 1280 / Math.max(W, H));
    sw = stars.width = Math.round(W * K);
    sh = stars.height = Math.round(H * K);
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
  function glow(rgb) {
    const el = document.createElement('canvas');
    el.width = el.height = 256;
    const c = el.getContext('2d');
    const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (let i = 0; i <= 12; i++) g.addColorStop(i / 12, 'rgba(' + rgb + ',' + Math.pow(1 - i / 12, 3.2).toFixed(4) + ')');
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
    return el;
  }
  const core = glow('255,248,240');
  const ember = glow('255,106,77');

  // a soft ring of light, drawn once per colour and stretched: the shockwave and the ripples on the water
  function halo(rgb) {
    const el = document.createElement('canvas');
    el.width = el.height = 320;
    const c = el.getContext('2d');
    const h = c.createRadialGradient(160, 160, 0, 160, 160, 160);
    [[0, 0], [0.45, 0], [0.72, 0.1], [0.86, 0.38], [0.925, 1], [0.95, 0.5], [1, 0]].forEach((p) => h.addColorStop(p[0], 'rgba(' + rgb + ',' + p[1] + ')'));
    c.fillStyle = h;
    c.fillRect(0, 0, 320, 320);
    return el;
  }
  const halos = o.still ? [] : [halo('255,246,234'), halo('255,106,77')];

  function speedAt(t) {
    if (t < JUMP) return mix(0.16, 0.02, inOut(at(t, CHARGE - 0.2, JUMP)));
    if (t < EXIT) return mix(0.02, 3, Math.pow(at(t, JUMP, JUMP + 0.3), 2));
    if (leftAt) return mix(0.03, 2.6, Math.pow(at(t, leftAt, leftAt + 0.5), 2));
    return mix(3, 0.03, out3(at(t, EXIT, EXIT + 0.5)));
  }
  function drawStars(t, dt) {
    const v = speedAt(t);
    const len = v * v * 0.045 + v * 0.05;
    sc.clearRect(0, 0, sw, sh);
    sc.lineCap = 'round';
    // once it has landed the stars step back behind the logo, until we leave
    const dim = o.still ? 0 : isDown ? at(t, downAt, downAt + 0.8) * (leftAt ? 1 - at(t, leftAt, leftAt + 0.15) : 1) : 0;
    const show = at(t, 0, 0.5) * (1 - 0.55 * dim);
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

  /* ---- the ending: on the stars' canvas, soft rings and light are pictures drawn once, the rest is a few lines ---- */
  const dust = []; // what the koi sheds on its way round
  const trail = []; // where it has been, for the comet tail
  const drops = [];
  for (let i = 0; i < 36; i++) {
    const a = (i / 36 + Math.random() * 0.03) * Math.PI * 2;
    drops.push({ x: Math.cos(a), y: Math.sin(a) * 0.45, far: 0.6 + Math.random() * 1.5, up: 0.3 + Math.random() * 0.9, c: i % 3 });
  }
  function ring(i, x, y, rx, ry, alpha) {
    if (alpha <= 0.01 || rx <= 1) return;
    sc.globalAlpha = Math.min(1, alpha);
    sc.drawImage(halos[i], x - rx, y - ry, rx * 2, ry * 2);
  }
  function drawEnding(t, dt, home) {
    const unit = Math.max(sw, sh) / 1280;
    // dropping out: a shockwave from the light, past the edges of the screen
    const wave = at(t, EXIT, EXIT + 0.7);
    if (wave > 0 && wave < 1) {
      const far = Math.sqrt(sw * sw + sh * sh) * 0.75 * out3(wave);
      ring(0, cx, cy, far, far, 0.75 * (1 - wave));
      if (!lite) ring(1, cx, cy, far * 0.78, far * 0.78, 0.55 * (1 - wave));
    }
    // the comet tail: soft light where it has been, thinning out
    for (let i = 0; i < trail.length; i += lite ? 2 : 1) {
      const p = trail[i];
      const age = (t - p.t) / 0.5;
      if (age >= 1) continue;
      const d = p.w * (1 - 0.75 * age);
      sc.globalAlpha = 0.3 * Math.pow(1 - age, 1.6);
      sc.drawImage(age < 0.35 ? core : ember, p.x - d / 2, p.y - d / 2, d, d);
    }
    // stardust: drifts on and goes out, three brightnesses in each colour
    for (let c = 0; c < 3 && dust.length; c++) {
      for (let b = 0; b < 3; b++) {
        sc.beginPath();
        for (let i = 0; i < dust.length; i++) {
          const d = dust[i];
          if (d.c !== c || Math.min(2, (d.life * 3) | 0) !== b) continue;
          sc.moveTo(d.x, d.y);
          sc.lineTo(d.x + d.vx * 0.02 + 0.5, d.y + d.vy * 0.02);
        }
        sc.strokeStyle = COLORS[c];
        sc.globalAlpha = [0.25, 0.6, 1][b];
        sc.lineWidth = [1.3, 2, 2.8][b] * unit;
        sc.stroke();
      }
    }
    for (let i = dust.length - 1; i >= 0; i--) {
      const d = dust[i];
      d.life -= dt / d.span;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vx *= 1 - 2.2 * dt;
      d.vy *= 1 - 2.2 * dt;
      if (d.life <= 0) dust.splice(i, 1);
    }
    if (!isDown || !home) return;
    // touchdown
    const f = t - downAt;
    const x = home.x * K;
    const y = home.y * K;
    const s = small * K;
    // ripples, wide and flat like on a pond, one after the other
    for (let i = 0; i < (lite ? 2 : 3); i++) {
      const k = at(f, i * 0.17, i * 0.17 + 1.1);
      if (k <= 0 || k >= 1) continue;
      const rx = s * (0.4 + (5.2 - i * 1.1) * out3(k));
      ring(i === 1 ? 1 : 0, x, y + s * 0.14, rx, rx * 0.3, (0.8 - i * 0.15) * Math.pow(1 - k, 1.3));
    }
    // a streak of light runs out behind the name, and a bloom where it hit
    const st = at(f, 0, 0.85);
    if (st > 0 && st < 1) {
      const w = Math.max(sw * 1.1, s * 14) * out3(st);
      const a = Math.pow(1 - st, 1.4);
      sc.globalAlpha = a;
      sc.drawImage(core, x - w / 2, y - s * 0.14, w, s * 0.28);
      sc.globalAlpha = 0.45 * a;
      sc.drawImage(core, x - w * 0.3, y - s * 0.45, w * 0.6, s * 0.9);
      const m = s * (2.4 + 1.6 * out3(st));
      sc.globalAlpha = 0.75 * a * a;
      sc.drawImage(core, x - m / 2, y - m / 2, m, m);
    }
    // droplets thrown up and falling back
    const dr = at(f, 0, 0.8);
    if (dr > 0 && dr < 1) {
      const place = (d, k) => {
        const e = 1 - Math.pow(1 - k, 2);
        return [x + s * d.x * d.far * 1.5 * e, y + s * (d.y * d.far * e - d.up * 4 * k * (1 - k) * 0.95)];
      };
      for (let c = 0; c < 3; c++) {
        sc.beginPath();
        for (let i = 0; i < drops.length; i++) {
          const d = drops[i];
          if (d.c !== c) continue;
          const p = place(d, Math.max(0, dr - 0.025));
          const q = place(d, dr);
          sc.moveTo(p[0], p[1]);
          sc.lineTo(q[0] + 0.5, q[1]);
        }
        sc.strokeStyle = COLORS[c];
        sc.globalAlpha = 1 - dr * dr * dr;
        sc.lineWidth = (3.4 - c * 0.6) * (1 - 0.5 * dr) * unit;
        sc.stroke();
      }
    }
    sc.globalAlpha = 1;
  }
  function shed(x, y, t, size) {
    trail.push({ x: x * K, y: y * K, t, w: size * 0.95 * K });
    const speed = Math.max(sw, sh) * 0.035;
    for (let i = 0; i < (lite ? 1 : 4); i++) {
      const a = Math.random() * Math.PI * 2;
      const j = Math.random() * size * 0.3 * K;
      dust.push({
        x: x * K + Math.cos(a) * j,
        y: y * K + Math.sin(a) * j,
        vx: Math.cos(a) * speed * Math.random(),
        vy: Math.sin(a) * speed * Math.random(),
        life: 1,
        span: 0.45 + Math.random() * 0.75,
        c: dust.length % 3,
      });
    }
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
    if (e > 0.02 && e < 0.985) shed(x, y, t, big * scale);
    koi.style.opacity = o.from ? 1 : at(t, 0, 0.25);
    koi.style.transform =
      'translate3d(' + (x - big / 2) + 'px,' + (y - big / 2) + 'px,0) rotate(' + turn + 'deg) scale(' + scale + ',' + scale * stretch + ')';
  }

  // landed: it lies there as the logo, bobs on the water and wriggles once more
  function restKoi(f, dt, home) {
    const k = clamp(f / FINALE);
    phase += dt * Math.PI * 2 * 2.1;
    drawKoi(0, 8 * Math.sin(Math.PI * Math.min(1, k * 1.05)) * (1 - k));
    const bob = Math.sin(Math.PI * 2 * Math.min(1, k * 1.2)) * (1 - k);
    const size = (small / big) * (1 + 0.09 * bob);
    koi.style.opacity = 1;
    koi.style.transform =
      'translate3d(' + (home.x - big / 2) + 'px,' + (home.y - big / 2 + small * 0.05 * bob) + 'px,0) rotate(' + (62 + 5 * bob) + 'deg) scale(' + size + ')';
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
    if (dt && t < EXIT && !isDown) {
      frames++;
      if (dt > 0.036) slow++; // under 28 frames a second
      if (frames > 12 && slow > frames * 0.4) lite = true;
    }
    drawStars(o.still ? LAND + t : t, dt);
    if (!o.still && (!isDown || t < downAt + 1.6)) {
      // measured late: fonts and layout may still move the logo while we fly
      if (!home || t < EXIT || isDown) {
        const r = img.getBoundingClientRect();
        home = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      if (t >= JUMP && !jumped && !isDown) {
        jumped = true;
        if (o.onJump) o.onJump();
      }
      if (!isDown) {
        moveKoi(Math.min(t, LAND), dt, home);
        if (t >= LAND) touchdown();
      } else if (!isDone) {
        restKoi(t - downAt, dt, home);
        if (t >= downAt + FINALE) finish();
      }
      drawEnding(t, dt, home);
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

  return { land, leave: () => (leftAt = leftAt || t), resize, stop: () => (alive = false), resume() { if (!alive) { alive = true; last = 0; requestAnimationFrame(frame); } } };
}
