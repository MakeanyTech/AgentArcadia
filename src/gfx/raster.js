// A small anti-aliased 2D rasterizer: filled polygons, circles, lines.
// Enough to draw the town as a real image without any dependencies.

const SS = 4; // sub-scanlines per pixel row, for vertical anti-aliasing

export class Raster {
  constructor(w, h) {
    this.w = Math.max(1, w | 0);
    this.h = Math.max(1, h | 0);
    this.px = new Uint8Array(this.w * this.h * 3);
    this.cov = new Float32Array(this.w + 2);
    this.s = 1; this.tx = 0; this.ty = 0;
  }
  setTransform(s, tx, ty) { this.s = s; this.tx = tx; this.ty = ty; }
  // Screen position of a world point.
  map(x, y) { return [x * this.s + this.tx, y * this.s + this.ty]; }

  gradient(top, bottom) {
    const { w, h, px } = this;
    for (let y = 0; y < h; y++) {
      const k = h > 1 ? y / (h - 1) : 0;
      const r = Math.round((top >> 16 & 255) * (1 - k) + (bottom >> 16 & 255) * k);
      const g = Math.round((top >> 8 & 255) * (1 - k) + (bottom >> 8 & 255) * k);
      const b = Math.round((top & 255) * (1 - k) + (bottom & 255) * k);
      const row = y * w * 3;
      px[row] = r; px[row + 1] = g; px[row + 2] = b;
      let filled = 3;
      while (filled < w * 3) { const n = Math.min(filled, w * 3 - filled); px.copyWithin(row + filled, row, row + n); filled += n; }
    }
  }

  // Fills a polygon given in world coordinates.
  poly(pts, c, a = 1) {
    if (pts.length < 3 || a <= 0) return;
    const { s, tx, ty, w, h, cov, px } = this;
    const n = pts.length, xs = new Float64Array(n), ys = new Float64Array(n);
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
    for (let i = 0; i < n; i++) {
      xs[i] = pts[i][0] * s + tx; ys[i] = pts[i][1] * s + ty;
      if (ys[i] < y0) y0 = ys[i]; if (ys[i] > y1) y1 = ys[i];
      if (xs[i] < x0) x0 = xs[i]; if (xs[i] > x1) x1 = xs[i];
    }
    if (x1 < 0 || y1 < 0 || x0 >= w || y0 >= h) return;
    const r = c >> 16 & 255, g = c >> 8 & 255, b = c & 255;
    const cross = [];
    const yStart = Math.max(0, Math.floor(y0)), yEnd = Math.min(h - 1, Math.ceil(y1));
    for (let y = yStart; y <= yEnd; y++) {
      let lo = w, hi = -1;
      for (let k = 0; k < SS; k++) {
        const sy = y + (k + 0.5) / SS;
        cross.length = 0;
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const ya = ys[j], yb = ys[i];
          if ((ya <= sy && yb > sy) || (yb <= sy && ya > sy)) cross.push(xs[j] + (sy - ya) * (xs[i] - xs[j]) / (yb - ya));
        }
        if (cross.length < 2) continue;
        cross.sort((p, q) => p - q);
        for (let m = 0; m + 1 < cross.length; m += 2) {
          let xa = Math.max(0, cross[m]), xb = Math.min(w, cross[m + 1]);
          if (xb <= xa) continue;
          const ia = Math.floor(xa), ib = Math.floor(xb);
          if (ia < lo) lo = ia; if (Math.min(ib, w - 1) > hi) hi = Math.min(ib, w - 1);
          if (ia === ib) { cov[ia] += (xb - xa) / SS; continue; }
          cov[ia] += (ia + 1 - xa) / SS;
          for (let x = ia + 1; x < ib; x++) cov[x] += 1 / SS;
          if (ib < w) cov[ib] += (xb - ib) / SS;
        }
      }
      for (let x = lo; x <= hi; x++) {
        const v = cov[x] > 1 ? 1 : cov[x];
        cov[x] = 0;
        if (v <= 0) continue;
        const k = v * a, o = (y * w + x) * 3;
        if (k >= 0.999) { px[o] = r; px[o + 1] = g; px[o + 2] = b; }
        else { px[o] += (r - px[o]) * k; px[o + 1] += (g - px[o + 1]) * k; px[o + 2] += (b - px[o + 2]) * k; }
      }
    }
  }

  rect(x, y, w, h, c, a = 1) { this.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], c, a); }

  ellipse(cx, cy, rx, ry, c, a = 1) {
    const seg = Math.max(12, Math.min(72, Math.round(Math.max(rx, ry) * this.s * 1.2)));
    const pts = [];
    for (let i = 0; i < seg; i++) { const t = (i / seg) * Math.PI * 2; pts.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]); }
    this.poly(pts, c, a);
  }

  circle(cx, cy, r, c, a = 1) { if (r > 0) this.ellipse(cx, cy, r, r, c, a); }

  // Half disc above the center line (a hat, a dome).
  dome(cx, cy, r, c, a = 1) {
    const pts = [];
    for (let i = 0; i <= 16; i++) { const t = Math.PI + (i / 16) * Math.PI; pts.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]); }
    this.poly(pts, c, a);
  }

  rrect(x, y, w, h, r, c, a = 1) {
    r = Math.min(r, w / 2, h / 2);
    const pts = [], arc = (cx, cy, t0) => { for (let i = 0; i <= 6; i++) { const t = t0 + (i / 6) * Math.PI / 2; pts.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]); } };
    arc(x + w - r, y + r, -Math.PI / 2); arc(x + w - r, y + h - r, 0); arc(x + r, y + h - r, Math.PI / 2); arc(x + r, y + r, Math.PI);
    this.poly(pts, c, a);
  }

  line(xa, ya, xb, yb, width, c, a = 1) {
    const dx = xb - xa, dy = yb - ya, len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * width / 2, ny = (dx / len) * width / 2;
    this.poly([[xa + nx, ya + ny], [xb + nx, yb + ny], [xb - nx, yb - ny], [xa - nx, ya - ny]], c, a);
  }

  // A flame-shaped teardrop pointing up.
  flame(x, y, size, c, a = 1) {
    const pts = [], q = (p0, p1, p2) => { for (let i = 1; i <= 8; i++) { const t = i / 8, u = 1 - t; pts.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]); } };
    const top = [x, y - size], bottom = [x, y + size * 0.5];
    pts.push(top);
    q(top, [x + size * 0.8, y - size * 0.1], bottom);
    q(bottom, [x - size * 0.8, y - size * 0.1], top);
    this.poly(pts, c, a);
  }
}
