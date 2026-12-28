// Draws the town as an SVG document, with the same calls as raster.js. It is
// for places that show no pictures but do show drawings, such as the pane of a
// cloud session. The document has a size limit there, so it leaves out what
// nobody can see and shares paths, and on a very big island the smallest
// details go too, until it fits.
const FINE = 2; // units per pixel, so coordinates can be short whole numbers
export const MAX_SVG = 120_000; // characters; a pane takes at most 131072

const hex = c => {
  const s = c.toString(16).padStart(6, '0');
  return s[0] === s[1] && s[2] === s[3] && s[4] === s[5] ? `#${s[0]}${s[2]}${s[4]}` : `#${s}`;
};
const pair = (x, y) => `${x}${y < 0 ? '' : ' '}${y}`;

const blend = (c, over, a) => [16, 8, 0].reduce((n, k) => n | Math.round((c >> k & 255) * (1 - a) + (over >> k & 255) * a) << k, 0);
const oval = (cx, cy, rx, ry, from = 0, to = 2) => Array.from({ length: 17 }, (_, i) => { const a = (from + (to - from) * i / 16) * Math.PI; return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]; });

// Calls `row(y, x0, x1)` for the pixels whose middle is in the outline, which is
// in units. With `grow` it takes in every pixel the outline touches, and a few more.
function scan(pts, w, h, grow, row) {
  const ys = pts.map(q => q[1] / FINE), m = grow ? 1 : 0;
  const top = Math.max(0, Math.ceil(Math.min(...ys) - 0.5) - m), end = Math.min(h - 1, Math.floor(Math.max(...ys) - 0.5) + m);
  for (let y = top; y <= end; y++) {
    const xs = [];
    // Grown, a row reaches as far as the outline does anywhere near it.
    const lo = grow ? y - 0.5 : y + 0.5, hi = grow ? y + 1.5 : lo;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const ax = pts[j][0] / FINE, ay = ys[j], bx = pts[i][0] / FINE, by = ys[i];
      if (grow) {
        if (Math.max(ay, by) < lo || Math.min(ay, by) > hi) continue;
        for (const v of [lo, hi]) { const k = ay === by ? 0 : Math.max(0, Math.min(1, (v - ay) / (by - ay))); xs.push(ax + (bx - ax) * k); }
        if (ay === by) xs.push(bx);
      } else if ((ay <= lo) !== (by <= lo)) xs.push(ax + (bx - ax) * (lo - ay) / (by - ay));
    }
    if (!xs.length) continue;
    if (grow) { row(y, Math.max(0, Math.floor(Math.min(...xs)) - 1), Math.min(w - 1, Math.ceil(Math.max(...xs)))); continue; }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.max(0, Math.ceil(xs[i] - 0.5)), x1 = Math.min(w - 1, Math.ceil(xs[i + 1] - 0.5) - 1);
      if (x0 <= x1) row(y, x0, x1);
    }
  }
}

export class SvgRaster {
  constructor(w, h) { this.w = Math.max(1, w | 0); this.h = Math.max(1, h | 0); this.shapes = []; this.sky = ''; this.setTransform(1, 0, 0); }
  setTransform(s, tx, ty) { this.s = s; this.tx = tx; this.ty = ty; }
  map(x, y) { return [x * this.s + this.tx, y * this.s + this.ty]; }
  x(v) { return Math.round((v * this.s + this.tx) * FINE); }
  y(v) { return Math.round((v * this.s + this.ty) * FINE); }

  gradient(top, bottom) {
    this.shapes = [];
    this.colors = [top, bottom];
    this.windows = null;
    this.sky = `<defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${hex(top)}"/><stop offset="1" stop-color="${hex(bottom)}"/></linearGradient></defs><path fill="url(#s)" d="M0 0h${this.w * FINE}v${this.h * FINE}h${-this.w * FINE}z"/>`;
  }

  // Lights a window that is already drawn, with a halo around it. Both stay
  // behind whatever was drawn after the window.
  light(pts, halo, c, a) {
    this.windows ??= new Map(this.shapes.map(s => [`${s.at}${s.d}`, s]));
    const n = this.shapes.length;
    this.poly(pts, c); this.poly(halo, c, a);
    const [pane, glow] = this.shapes.splice(n), at = pane && this.windows.get(`${pane.at}${pane.d}`);
    if (at) { at.c = pane.c; at.halo = glow; }
  }

  // The path is `d` from `at` on, and `pts` its outline. `area` is in pixels, and
  // says how much the shape would be missed.
  add(at, d, pts, x0, y0, x1, y1, area, c, a) {
    if (a <= 0 || x1 < 0 || y1 < 0 || x0 > this.w * FINE || y0 > this.h * FINE) return;
    this.shapes.push({ at, d, pts, area: area * Math.min(1, a), c: c & 0xffffff, a: Math.round(Math.min(1, a) * 100) / 100 });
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
    // More pairs after a small `m` are lines, each from the last point.
    let d = '';
    for (let i = 1; i < at.length; i++) { const p = pair(at[i][0] - at[i - 1][0], at[i][1] - at[i - 1][1]); d += p[0] !== '-' ? ` ${p}` : p; }
    this.add(at[0], `${d}z`, at, x0, y0, x1, y1, Math.abs(area) / 2 / FINE ** 2, c, a);
  }

  rect(x, y, w, h, c, a = 1) {
    // A veil over everything, for night, is the same as other colors under it.
    if (a < 1 && this.colors && this.x(x) <= 0 && this.y(y) <= 0 && this.x(x + w) >= this.w * FINE && this.y(y + h) >= this.h * FINE) {
      const under = this.shapes.map(s => ({ ...s, c: blend(s.c, c, a) }));
      this.gradient(...this.colors.map(s => blend(s, c, a)));
      this.shapes = under;
      return;
    }
    this.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], c, a); }

  ellipse(cx, cy, rx, ry, c, a = 1) {
    const x = this.x(cx), y = this.y(cy), w = Math.round(rx * this.s * FINE), h = Math.round(ry * this.s * FINE);
    if (w < 1 || h < 1) return;
    this.add([x - w, y], `a${w} ${h} 0 0 1 ${2 * w} 0a${w} ${h} 0 0 1${-2 * w} 0z`, oval(x, y, w, h), x - w, y - h, x + w, y + h, Math.PI * w * h / FINE ** 2, c, a);
  }
  circle(cx, cy, r, c, a = 1) { if (r > 0) this.ellipse(cx, cy, r, r, c, a); }

  dome(cx, cy, r, c, a = 1) {
    const x = this.x(cx), y = this.y(cy), w = Math.round(r * this.s * FINE);
    if (w >= 1) this.add([x - w, y], `a${w} ${w} 0 0 1 ${2 * w} 0z`, oval(x, y, w, w, 1), x - w, y - w, x + w, y, Math.PI * w * w / 2 / FINE ** 2, c, a);
  }

  rrect(x, y, w, h, r, c, a = 1) {
    const X = this.x(x), Y = this.y(y), W = this.x(x + w) - X, H = this.y(y + h) - Y, k = Math.round(Math.min(r, w / 2, h / 2) * this.s * FINE);
    if (k < 1) return this.rect(x, y, w, h, c, a);
    const arc = (dx, dy) => `a${k} ${k} 0 0 1 ${pair(dx, dy)}`;
    const pts = [[X + W - k, Y + k, 1.5], [X + W - k, Y + H - k, 0], [X + k, Y + H - k, 0.5], [X + k, Y + k, 1]].flatMap(([px, py, from]) => oval(px, py, k, k, from, from + 0.5));
    this.add([X + k, Y], `h${W - 2 * k}${arc(k, k)}v${H - 2 * k}${arc(-k, k)}h${2 * k - W}${arc(-k, -k)}v${2 * k - H}${arc(k, -k)}z`, pts, X, Y, X + W, Y + H, W * H / FINE ** 2, c, a);
  }

  line(xa, ya, xb, yb, width, c, a = 1) {
    const dx = xb - xa, dy = yb - ya, len = Math.hypot(dx, dy) || 1, nx = (-dy / len) * width / 2, ny = (dx / len) * width / 2;
    this.poly([[xa + nx, ya + ny], [xb + nx, yb + ny], [xb - nx, yb - ny], [xa - nx, ya - ny]], c, a);
  }

  flame(x, y, size, c, a = 1) {
    const X = v => this.x(x + v * size), Y = v => this.y(y + v * size), from = [X(0), Y(-1)];
    const back = Y(0.5) - Y(-1);
    this.add(from, `q${pair(X(0.8) - X(0), Y(-0.1) - Y(-1))} 0 ${back}q${pair(X(-0.8) - X(0), Y(-0.1) - Y(0.5))} 0 ${-back}z`, [from, [X(0.4), Y(-0.2)], [X(0), Y(0.5)], [X(-0.4), Y(-0.2)]], X(-0.8), Y(-1), X(0.8), Y(0.5), size * size * this.s ** 2, c, a);
  }

  // The shapes that show, each with the area of it that does: going from the
  // front to the back, what is in front covers what is behind.
  visible() {
    const covered = new Uint8Array(this.w * this.h), out = [], shapes = this.shapes.flatMap(s => (s.halo ? [s, s.halo] : [s]));
    for (const s of shapes.reverse()) {
      let all = 0, open = 0;
      scan(s.pts, this.w, this.h, false, (y, x0, x1) => {
        for (let k = y * this.w + x0, end = y * this.w + x1; k <= end; k++) { all++; if (!covered[k]) { open++; if (s.a === 1) covered[k] = 1; } }
      });
      // Too thin for the middle of any pixel: look at its corners.
      if (!all) for (const [x, y] of s.pts) {
        const px = Math.floor(x / FINE), py = Math.floor(y / FINE);
        if (px < 0 || py < 0 || px >= this.w || py >= this.h) continue;
        all++; if (!covered[py * this.w + px]) open++;
      }
      if (open) out.push({ ...s, area: s.area * open / all });
    }
    return out.reverse();
  }

  write(least, shapes = this.visible()) {
    // A shape goes into an earlier path of its color, unless something that has
    // to stay between them is in the way. `last` is the latest path at a pixel.
    const paths = [], byInk = new Map(), last = new Int32Array(this.w * this.h).fill(-1);
    for (const { at, d, pts, area, c, a } of shapes) {
      if (area < least) continue;
      const spans = [];
      let under = -1;
      scan(pts, this.w, this.h, true, (y, x0, x1) => { spans.push([y * this.w + x0, y * this.w + x1]); });
      for (const [k0, k1] of spans) for (let k = k0; k <= k1; k++) if (last[k] > under) under = last[k];
      const key = `${c}|${a}`;
      let n = byInk.get(key) ?? -1;
      // See-through shapes show where they overlap, so those stay apart.
      if (n < 0 || (a < 1 ? n <= under : n < under)) {
        byInk.set(key, n = paths.length);
        paths.push({ c, a, at, d: `m${pair(...at)}${d}` });
      } else {
        const p = paths[n];
        p.d += `m${pair(at[0] - p.at[0], at[1] - p.at[1])}${d}`;
        p.at = at;
      }
      for (const [k0, k1] of spans) last.fill(n, k0, k1 + 1);
    }
    const out = paths.map(({ c, a, d }) => `<path fill="${hex(c)}"${a < 1 ? ` opacity="${String(a).slice(1)}"` : ''} d="${d}"/>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w * FINE} ${this.h * FINE}">${this.sky}${out}</svg>`;
  }

  // `least` is the area in pixels of the smallest shapes that are still in it.
  fit(max = MAX_SVG) {
    const shapes = this.visible();
    let least = 0, text = this.write(least, shapes);
    if (text.length <= max) return { text, least };
    // Largest first, and as many as should fit going by how long the last try was.
    const bySize = shapes.slice().sort((a, b) => b.area - a.area), size = s => s.d.length + 8, bare = this.write(0, []).length;
    while (text.length > max && least < 1e6) {
      const rate = (text.length - bare) / bySize.reduce((n, s) => n + (s.area >= least ? size(s) : 0), 1);
      let room = (max - bare) * 0.97 / rate, k = 0;
      while (k < bySize.length && (room -= size(bySize[k])) > 0) k++;
      least = Math.max(least * 1.05, bySize[Math.max(0, k - 1)]?.area ?? 0, 0.1);
      text = this.write(least, shapes);
    }
    return { text, least };
  }
}
