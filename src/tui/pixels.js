// A tiny pixel canvas. Each terminal cell shows two pixels stacked
// (using the upper-half-block character), so pixels come out square.

export const rgb = hex => parseInt(hex.slice(1), 16);

export function shade(c, k) {
  const f = v => Math.max(0, Math.min(255, Math.round(v * k)));
  return (f(c >> 16 & 255) << 16) | (f(c >> 8 & 255) << 8) | f(c & 255);
}

export function mix(a, b, k) {
  const ch = s => Math.round((a >> s & 255) * (1 - k) + (b >> s & 255) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

export function hash(a, b = 0, c = 0) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export function strHash(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export class Canvas {
  constructor(w, h, fill = 0) {
    this.w = Math.max(1, w | 0);
    this.h = Math.max(2, h | 0);
    this.buf = new Int32Array(this.w * this.h).fill(fill);
    this.glow = new Uint8Array(this.w * this.h);
  }
  set(x, y, c, glow = 0) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = y * this.w + x;
    this.buf[i] = c;
    this.glow[i] = glow;
  }
  get(x, y) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return -1;
    return this.buf[y * this.w + x];
  }
  rect(x, y, w, h, c, glow = 0) {
    x = Math.floor(x); y = Math.floor(y);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c, glow);
  }
  darken(x, y, k) {
    const c = this.get(x, y);
    if (c >= 0) this.set(x, y, shade(c, k));
  }
  // Dims everything except glowing pixels (lit windows, fire), for night.
  night(k) {
    for (let i = 0; i < this.buf.length; i++) if (!this.glow[i]) this.buf[i] = shade(mix(this.buf[i], 0x1a2a52, .25), k);
  }
}
