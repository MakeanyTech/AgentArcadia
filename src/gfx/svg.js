// Draws the town as an SVG document, with the same calls as raster.js. It is
// for places that show no pictures but do show drawings, such as the pane of a
// cloud session. The document has a size limit there, so on a big island the
// smallest details are left out until it fits.
const FINE = 2; // units per pixel, so coordinates can be short whole numbers
export const MAX_SVG = 120_000; // characters; a pane takes at most 131072

const hex = c => {
  const s = c.toString(16).padStart(6, '0');
  return s[0] === s[1] && s[2] === s[3] && s[4] === s[5] ? `#${s[0]}${s[2]}${s[4]}` : `#${s}`;
};
const pair = (x, y) => `${x}${y < 0 ? '' : ' '}${y}`;

export class SvgRaster {
  constructor(w, h) { this.w = Math.max(1, w | 0); this.h = Math.max(1, h | 0); this.shapes = []; this.sky = ''; this.setTransform(1, 0, 0); }
  setTransform(s, tx, ty) { this.s = s; this.tx = tx; this.ty = ty; }
  map(x, y) { return [x * this.s + this.tx, y * this.s + this.ty]; }
  x(v) { return Math.round((v * this.s + this.tx) * FINE); }
  y(v) { return Math.round((v * this.s + this.ty) * FINE); }

  gradient(top, bottom) {
    this.shapes = [];
    this.sky = `<defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${hex(top)}"/><stop offset="1" stop-color="${hex(bottom)}"/></linearGradient></defs><path fill="url(#s)" d="M0 0h${this.w * FINE}v${this.h * FINE}h${-this.w * FINE}z"/>`;
  }

  // `area` is in pixels, and says how much the shape would be missed.
  add(d, x0, y0, x1, y1, area, c, a) {
    if (a <= 0 || x1 < 0 || y1 < 0 || x0 > this.w * FINE || y0 > this.h * FINE) return;
    this.shapes.push({ d, area: area * Math.min(1, a), c: c & 0xffffff, a: Math.round(Math.min(1, a) * 100) / 100 });
  }

  poly(pts, c, a = 1) {
    const at = [];
    for (const [px, py] of pts) { const x = this.x(px), y = this.y(py), l = at.at(-1); if (!l || l[0] !== x || l[1] !== y) at.push([x, y]); }
    if (at.length > 1 && at[0][0] === at.at(-1)[0] && at[0][1] === at.at(-1)[1]) at.pop();
    if (at.length < 3) return;
    let area = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0, j = at.length - 1; i < at.length; j = i++) {
      const [x, y] = at[i];
      area += at[j][0] * y - x * at[j][1];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    if (!area) return;
    // All go the same way round, or two in one path could cut a hole in each other.
    if (area < 0) at.reverse();
    let d = `M${pair(...at[0])}l`;
    for (let i = 1; i < at.length; i++) { const p = pair(at[i][0] - at[i - 1][0], at[i][1] - at[i - 1][1]); d += i > 1 && p[0] !== '-' ? ` ${p}` : p; }
    this.add(`${d}z`, x0, y0, x1, y1, Math.abs(area) / 2 / FINE ** 2, c, a);
  }

  rect(x, y, w, h, c, a = 1) { this.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], c, a); }

  ellipse(cx, cy, rx, ry, c, a = 1) {
    const x = this.x(cx), y = this.y(cy), w = Math.round(rx * this.s * FINE), h = Math.round(ry * this.s * FINE);
    if (w < 1 || h < 1) return;
    this.add(`M${pair(x - w, y)}a${w} ${h} 0 0 1 ${2 * w} 0a${w} ${h} 0 0 1${-2 * w} 0z`, x - w, y - h, x + w, y + h, Math.PI * w * h / FINE ** 2, c, a);
  }
  circle(cx, cy, r, c, a = 1) { if (r > 0) this.ellipse(cx, cy, r, r, c, a); }

  dome(cx, cy, r, c, a = 1) {
    const x = this.x(cx), y = this.y(cy), w = Math.round(r * this.s * FINE);
    if (w >= 1) this.add(`M${pair(x - w, y)}a${w} ${w} 0 0 1 ${2 * w} 0z`, x - w, y - w, x + w, y, Math.PI * w * w / 2 / FINE ** 2, c, a);
  }

  rrect(x, y, w, h, r, c, a = 1) {
    const X = this.x(x), Y = this.y(y), W = this.x(x + w) - X, H = this.y(y + h) - Y, k = Math.round(Math.min(r, w / 2, h / 2) * this.s * FINE);
    if (k < 1) return this.rect(x, y, w, h, c, a);
    const arc = (dx, dy) => `a${k} ${k} 0 0 1 ${pair(dx, dy)}`;
    this.add(`M${pair(X + k, Y)}h${W - 2 * k}${arc(k, k)}v${H - 2 * k}${arc(-k, k)}h${2 * k - W}${arc(-k, -k)}v${2 * k - H}${arc(k, -k)}z`, X, Y, X + W, Y + H, W * H / FINE ** 2, c, a);
  }

  line(xa, ya, xb, yb, width, c, a = 1) {
    const dx = xb - xa, dy = yb - ya, len = Math.hypot(dx, dy) || 1, nx = (-dy / len) * width / 2, ny = (dx / len) * width / 2;
    this.poly([[xa + nx, ya + ny], [xb + nx, yb + ny], [xb - nx, yb - ny], [xa - nx, ya - ny]], c, a);
  }

  flame(x, y, size, c, a = 1) {
    const X = v => this.x(x + v * size), Y = v => this.y(y + v * size);
    this.add(`M${pair(X(0), Y(-1))}Q${pair(X(0.8), Y(-0.1))} ${pair(X(0), Y(0.5))}Q${pair(X(-0.8), Y(-0.1))} ${pair(X(0), Y(-1))}z`, X(-0.8), Y(-1), X(0.8), Y(0.5), size * size * this.s ** 2, c, a);
  }

  write(least) {
    let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w * FINE} ${this.h * FINE}">${this.sky}`;
    let last = null;
    for (const { d, area, c, a } of this.shapes) {
      if (area < least) continue;
      // Neighbours of one color share a path. See-through ones show where they overlap.
      if (last === c && a === 1) { out += d; continue; }
      if (last !== null) out += '"/>';
      out += `<path fill="${hex(c)}"${a < 1 ? ` opacity="${String(a).slice(1)}"` : ''} d="${d}`;
      last = a === 1 ? c : -1;
    }
    return `${out}${last === null ? '' : '"/>'}</svg>`;
  }

  // `least` is the area in pixels of the smallest shapes that are still in it.
  fit(max = MAX_SVG) {
    let least = 0, text = this.write(least);
    while (text.length > max && least < 1e6) text = this.write(least = least ? least * 1.5 : 0.3);
    return { text, least };
  }
}
