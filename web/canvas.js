// Draws on a browser canvas with the same calls as src/gfx/raster.js, so
// src/gfx/iso.js can draw the town in either place.
const css = new Map();
const color = c => { if (!css.has(c)) css.set(c, `#${c.toString(16).padStart(6, '0')}`); return css.get(c); };

export class CanvasRaster {
  constructor(ctx) { this.x = ctx; this.w = 1; this.h = 1; this.dpr = 1; this.setTransform(1, 0, 0); }
  resize(w, h, dpr) { this.w = w; this.h = h; this.dpr = dpr; }
  setTransform(s, tx, ty) { this.s = s; this.tx = tx; this.ty = ty; const d = this.dpr; this.x.setTransform(d * s, 0, 0, d * s, d * tx, d * ty); }
  map(x, y) { return [x * this.s + this.tx, y * this.s + this.ty]; }
  gradient(top, bottom) {
    const g = this.x.createLinearGradient(0, 0, 0, this.h);
    g.addColorStop(0, color(top)); g.addColorStop(1, color(bottom));
    this.x.fillStyle = g; this.x.fillRect(0, 0, this.w, this.h);
  }
  fill(c, a) { const { x } = this; x.fillStyle = color(c); x.globalAlpha = Math.max(0, Math.min(1, a)); x.fill(); x.globalAlpha = 1; }
  poly(pts, c, a = 1) {
    const { x } = this;
    x.beginPath(); x.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]);
    x.closePath(); this.fill(c, a);
  }
  rect(X, Y, w, h, c, a = 1) { const { x } = this; x.beginPath(); x.rect(X, Y, w, h); this.fill(c, a); }
  ellipse(cx, cy, rx, ry, c, a = 1) { const { x } = this; x.beginPath(); x.ellipse(cx, cy, Math.max(0, rx), Math.max(0, ry), 0, 0, Math.PI * 2); this.fill(c, a); }
  circle(cx, cy, r, c, a = 1) { if (r > 0) this.ellipse(cx, cy, r, r, c, a); }
  dome(cx, cy, r, c, a = 1) { const { x } = this; x.beginPath(); x.arc(cx, cy, r, Math.PI, 0); x.closePath(); this.fill(c, a); }
  rrect(X, Y, w, h, r, c, a = 1) { const { x } = this; x.beginPath(); x.roundRect(X, Y, w, h, Math.min(r, w / 2, h / 2)); this.fill(c, a); }
  line(xa, ya, xb, yb, width, c, a = 1) {
    const { x } = this;
    x.beginPath(); x.moveTo(xa, ya); x.lineTo(xb, yb);
    x.strokeStyle = color(c); x.lineWidth = width; x.globalAlpha = Math.max(0, Math.min(1, a)); x.stroke(); x.globalAlpha = 1;
  }
  flame(X, Y, s, c, a = 1) {
    const { x } = this;
    x.beginPath(); x.moveTo(X, Y - s);
    x.quadraticCurveTo(X + s * 0.8, Y - s * 0.1, X, Y + s * 0.5);
    x.quadraticCurveTo(X - s * 0.8, Y - s * 0.1, X, Y - s);
    this.fill(c, a);
  }
}
