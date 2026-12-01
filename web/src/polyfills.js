// Small polyfills for older TV browsers (webOS 4 / Tizen 4 ≈ Chromium 53-56).
if (!String.prototype.padStart) {
  String.prototype.padStart = function (n, s) {
    let str = String(this);
    s = s == null ? ' ' : String(s);
    while (str.length < n) str = s + str;
    return str.slice(-n) === str ? str : str.slice(str.length - n);
  };
}
if (!Array.prototype.find) {
  Array.prototype.find = function (fn) {
    for (let i = 0; i < this.length; i++) if (fn(this[i], i, this)) return this[i];
  };
}
if (!Array.prototype.findIndex) {
  Array.prototype.findIndex = function (fn) {
    for (let i = 0; i < this.length; i++) if (fn(this[i], i, this)) return i;
    return -1;
  };
}
if (window.Element && !Element.prototype.closest) {
  Element.prototype.closest = function (sel) {
    let el = this;
    while (el && el.nodeType === 1) {
      if (el.matches ? el.matches(sel) : el.webkitMatchesSelector(sel)) return el;
      el = el.parentElement;
    }
    return null;
  };
}
if (window.Element && !Element.prototype.replaceWith) {
  Element.prototype.replaceWith = function (n) {
    this.parentNode && this.parentNode.replaceChild(n, this);
  };
}
