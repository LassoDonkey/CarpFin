// Native shell bridge. The Android/Fire TV wrapper injects window.BassFinNative; webOS/Tizen have
// their own platform APIs. In a normal browser every call is a no-op.

const N = window.BassFinNative;

export const bridge = {
  native: !!N,
  keepScreenOn(on) {
    try {
      N && N.keepScreenOn(!!on);
    } catch (e) {}
  },
  exit() {
    try {
      if (N) return N.exit();
      if (window.webOS && window.webOS.platformBack) return window.webOS.platformBack();
      if (window.tizen && tizen.application) return tizen.application.getCurrentApplication().exit();
    } catch (e) {}
    return false;
  },
  canExit() {
    return !!(N || window.webOS || window.tizen);
  },
  shellVersion() {
    try {
      return N ? N.version() : '';
    } catch (e) {
      return '';
    }
  },
};
