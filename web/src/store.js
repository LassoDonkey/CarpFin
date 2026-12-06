// localStorage wrapper that never throws (private windows, TV sandboxes).

const P = 'bf.';
const mem = {};

export const store = {
  get(k, def) {
    let v;
    try {
      v = localStorage.getItem(P + k);
    } catch (e) {
      v = mem[k];
    }
    if (v == null) return def;
    try {
      return JSON.parse(v);
    } catch (e) {
      return v;
    }
  },
  set(k, v) {
    const s = JSON.stringify(v);
    mem[k] = s;
    try {
      localStorage.setItem(P + k, s);
    } catch (e) {}
  },
  del(k) {
    delete mem[k];
    try {
      localStorage.removeItem(P + k);
    } catch (e) {}
  },
};

export const settings = {
  get(k) {
    const all = store.get('settings', {});
    return k in all ? all[k] : DEFAULTS[k];
  },
  set(k, v) {
    const all = store.get('settings', {});
    all[k] = v;
    store.set('settings', all);
  },
};

const DEFAULTS = {
  trailers: true, // play trailers in the home spotlight
  trailerSound: true,
  seerrHome: true,
  trailerDelay: 4, // seconds of artwork before the trailer starts
  maxBitrate: 120000000,
  autoplayNext: true,
  skipIntro: 'button', // 'button' | 'auto' | 'off'
};
