// The isometric town. Drawn with a Raster for images (iTerm2, the desktop pane)
// and with web/canvas.js in the browser, so both show the same town.
import { isRoad, stagesOf } from '../town.js';
import { bounds as boundsOf, buildingLook, isCoast, landOf, plazaOf, sceneryOf, townStyle } from '../style.js';
import { rgb, shade, hash } from '../tui/pixels.js';

const C = Object.fromEntries(Object.entries({
  glint: '#d9f3f6',
  wall: '#f6eedf', wallR: '#dcc9a8', winOff: '#5d7480', winOffR: '#4a5d66', winOn: '#ffd76a', winOnR: '#f2c14e', door: '#7a5236',
  trunk: '#7a5236',
  skin: '#f3d2b3', shirt: '#2b4a6b', shadow: '#1e3c28', scaffold: '#8a5a3b', found: '#b9ad95',
  fire1: '#ff7a3d', fire2: '#ffd76a', smoke: '#7d7d7d', spark1: '#ffd76a', spark2: '#ff8a3d',
  stone: '#c9c2b0', stone2: '#a9a190', water: '#6cc3dd', white: '#ffffff', alert: '#d9822b', night: '#0a1634',
}).map(([k, v]) => [k, rgb(v)]));
// A theme's (or a tree's) colors as numbers, converted once.
const inks = new Map();
function ink(theme) {
  if (!inks.has(theme)) {
    const num = v => (typeof v === 'string' && v[0] === '#' ? rgb(v) : Array.isArray(v) ? v.map(num) : v);
    inks.set(theme, Array.isArray(theme) ? num(theme) : Object.fromEntries(Object.entries(theme).map(([k, v]) => [k, num(v)])));
  }
  return inks.get(theme);
}
const FIREWORK = ['#ffd76a', '#ff8a6b', '#ffffff', '#8fe3d6', '#c9a6ff'].map(rgb);

const iso = (gx, gy) => [(gx - gy) * 32, (gx + gy) * 16];
const ctr = (gx, gy) => iso(gx + 0.5, gy + 0.5);
const up = (p, h) => [p[0], p[1] - h];
const L = (a, b, k) => a + (b - a) * k;
const D = 22; // island cliff depth
const SHORE = 40; // sea shown around the land

export const bounds = p => boundsOf(p, 4, 2);

// Where a worker stands for a location, in tile coordinates.
export function isoSpot(p, at, idx = 0) {
  const off = [((idx % 3) - 1) * 0.28, (Math.floor(idx / 3) % 2) * 0.28];
  if (at && at.type === 'building' && p && p.buildings[at.file]) {
    const b = p.buildings[at.file];
    return [b.x + 1.08, b.y + 0.5 + off[0]];
  }
  const plaza = plazaOf(p), spot = (at && plaza[at.type]) || plaza.home;
  const d = at && at.type === 'library' ? [1.08, 0.5] : at && at.type === 'forge' ? [0.5, 1.08] : [0.3, 1.08];
  return [spot[0] + d[0] + off[0], spot[1] + d[1] + off[1]];
}

// What the island takes up when drawn: its own outline, as it rarely fills the
// rectangle it was cut from, with room for the tallest roofs, the cliff and some sea.
export function outline(p) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const key of landOf(p, bounds(p))) {
    const [gx, gy] = key.split(',').map(Number), [x, y] = iso(gx, gy); // the tile's top corner
    minX = Math.min(minX, x - 32); maxX = Math.max(maxX, x + 32);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y + 32);
  }
  minY -= 120;
  for (const b of Object.values((p && p.buildings) || {})) minY = Math.min(minY, iso(b.x, b.y)[1] - (b.floors || 0) * FLOOR - 70);
  return { minX: minX - SHORE, maxX: maxX + SHORE, minY, maxY: maxY + SHORE + D };
}

// The whole island, in the middle of the view. Only when it would be too small
// to make out (`least` is the smallest scale that is not) is it shown close up
// around `focus`. `fits` says which it was.
const LEAST = 0.2;
export function camera(p, W, H, focus, least = 0) {
  const { minX, maxX, minY, maxY } = outline(p);
  let s = Math.min(W / (maxX - minX), H / (maxY - minY), (W * 0.16) / 64);
  const close = least || Math.max(LEAST, W / (15 * 64)), fits = s >= (least || LEAST);
  let cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  if (!fits) {
    s = close;
    if (focus) { const f = iso(focus[0], focus[1]); cx = f[0]; cy = f[1] - 30; }
    // Keep the island filling the view rather than showing open sea.
    const halfW = W / 2 / s, halfH = H / 2 / s;
    if (maxX - minX > 2 * halfW) cx = Math.max(minX + halfW, Math.min(maxX - halfW, cx));
    if (maxY - minY > 2 * halfH) cy = Math.max(minY + halfH, Math.min(maxY - halfH, cy));
  }
  return { s, tx: W / 2 - cx * s, ty: H / 2 - cy * s, fits };
}

function sea(R, b, t, T) {
  R.setTransform(1, 0, 0);
  R.gradient(T.sea[0], T.sea[1]);
  const [s, tx, ty] = [R.s0, R.tx0, R.ty0];
  R.setTransform(s, tx, ty);
  // Drifting wave glints, laid out in world space so they pan with the camera.
  for (let gy = b.y0 - 14; gy < b.y1 + 14; gy++) for (let gx = b.x0 - 14; gx < b.x1 + 14; gx++) {
    const h = hash(gx, gy, 5);
    if (h % 5) continue;
    const [x, y] = ctr(gx, gy);
    const drift = ((t * 6 + (h % 40)) % 40) - 20;
    const a = 0.25 + 0.25 * Math.sin(t * 1.5 + (h % 17));
    R.line(x + drift - 6, y + (h % 7), x + drift + 6, y + (h % 7) - 1, 1.6, C.glint, a);
  }
}

function island(R, land, t, T) {
  const has = (x, y) => land.has(`${x},${y}`);
  const tiles = [...land].map(k => k.split(',').map(Number)).sort((p, q) => p[0] + p[1] - (q[0] + q[1]) || p[0] - q[0]);
  // Shallow water: soft rounds under the coast, swept down the cliff.
  const coastline = tiles.filter(([x, y]) => isCoast(land, x, y));
  const pulse = Math.sin(t * 0.8) * 0.05;
  for (const [m, col] of [[1.12 + pulse, T.shallow[0]], [0.86, T.shallow[1]]]) for (const [gx, gy] of coastline) {
    const [cx, cy] = ctr(gx, gy);
    for (const dy of has(gx + 1, gy) && has(gx, gy + 1) ? [0] : [0, D * 0.5, D + 2]) R.ellipse(cx, cy + dy, m * 45, m * 22.6, col);
  }
  for (const [gx, gy] of tiles) {
    const o = 0.02, N = iso(gx - o, gy - o), E = iso(gx + 1 + o, gy - o), S = iso(gx + 1 + o, gy + 1 + o), W = iso(gx - o, gy + 1 + o);
    const coast = isCoast(land, gx, gy);
    const plaza = Math.abs(gx) <= 1 && Math.abs(gy) <= 1;
    if (!has(gx + 1, gy)) { R.poly([S, E, up(E, -D), up(S, -D)], T.cliff[1]); R.poly([S, E, up(E, -5), up(S, -5)], T.sandFace); }
    if (!has(gx, gy + 1)) { R.poly([W, S, up(S, -D), up(W, -D)], T.cliff[0]); R.poly([W, S, up(S, -5), up(W, -5)], T.sandFace); }
    const top = coast ? T.sand : plaza ? T.plaza : isRoad(gx, gy) ? T.road : (gx + gy) % 2 ? T.grass[0] : T.grass[1];
    R.poly([N, E, S, W], top);
    if (plaza && !coast) { R.line(N[0], N[1], E[0], E[1], 0.8, T.plazaLine, 0.7); R.line(N[0], N[1], W[0], W[1], 0.8, T.plazaLine, 0.7); }
    else if (isRoad(gx, gy) && !coast) {
      const [cx, cy] = ctr(gx, gy);
      if (((gx % 6) + 6) % 6 === 0 && ((gy % 6) + 6) % 6 !== 0) R.line(cx - 4, cy - 8 + 4 * 0, cx + 4, cy + 0, 1.2, T.roadLine, 0.8);
      if (((gy % 6) + 6) % 6 === 0 && ((gx % 6) + 6) % 6 !== 0) R.line(cx - 4, cy + 2, cx + 4, cy - 2, 1.2, T.roadLine, 0.8);
    } else if (!coast) {
      const h = hash(gx, gy, 9), [cx, cy] = ctr(gx, gy);
      for (let i = 0; i < 3; i++) {
        const x = cx + ((h >> (i * 5)) % 30) - 15, y = cy + ((h >> (i * 5 + 3)) % 12) - 6;
        R.line(x - 1.5, y, x, y - 3, 1, T.tuft); R.line(x + 1.5, y, x, y - 3, 1, T.tuft);
      }
      if (h % 7 === 0) for (let i = 0; i < 3; i++) R.circle(cx + ((h >> (i * 4)) % 24) - 12, cy + ((h >> (i * 4 + 2)) % 10) - 5, 1.6, T.flowers[i]);
    }
  }
}

// Corners of a tile's footprint, inset by e: north, east, south, west.
const foot = (gx, gy, e) => [iso(gx + e, gy + e), iso(gx + 1 - e, gy + e), iso(gx + 1 - e, gy + 1 - e), iso(gx + e, gy + 1 - e)];
const FLOOR = 22;
// Window columns: [centers along the wall, half width].
const WINDOWS = [[[0.3, 0.7], 0.08], [[0.5], 0.3], [[0.22, 0.5, 0.78], 0.06]];

// Two visible walls from height z0 to z1, with a row of windows on each floor.
function walls(R, [, E, S, W], z0, z1, o) {
  const wl = o.wl ?? C.wall, wr = o.wr ?? C.wallR;
  R.poly([up(W, z0), up(S, z0), up(S, z1), up(W, z1)], wl);
  R.poly([up(S, z0), up(E, z0), up(E, z1), up(S, z1)], wr);
  R.line(S[0], S[1] - z0, S[0], S[1] - z1, 0.8, shade(wr, 0.85), 0.8);
  const pane = (A, B, u, w, v0, v1) => [[u - w, v0], [u + w, v0], [u + w, v1], [u - w, v1]].map(([k, v]) => [L(A[0], B[0], k), L(A[1], B[1], k) - v]);
  const [cols, w] = WINDOWS[o.windows || 0];
  const floors = Math.floor((z1 - z0 - (z0 ? 0 : 6)) / FLOOR);
  for (let f = 0; f < floors; f++) for (const u of cols) {
    const v0 = z0 + f * FLOOR + (z0 ? 6 : 12), v1 = v0 + 11;
    const lq = pane(W, S, u, w, v0, v1), rq = pane(S, E, u, w, v0, v1);
    R.poly(lq, o.lit ? C.winOn : C.winOff);
    R.poly(rq, o.lit ? C.winOnR : C.winOffR);
    if (o.lit && o.glow) o.glow.push(lq, rq);
  }
  if (!z0 && o.door !== false && z1 >= 18) R.poly(pane(W, S, 0.5, 0.08, 0, Math.min(10, z1 - 6)), o.door ?? C.door);
}

function flatRoof(R, [N, E, S, W], h, roof) {
  const top = [up(N, h), up(E, h), up(S, h), up(W, h)], c = [(N[0] + S[0]) / 2, (N[1] + S[1]) / 2 - h], k = 0.18;
  R.poly(top, shade(roof, 0.9));
  R.poly(top.map(([x, y]) => [L(x, c[0], k), L(y, c[1], k)]), shade(roof, 0.7));
  R.poly([up(W, h), up(S, h), up(S, h + 4), up(W, h + 4)], roof);
  R.poly([up(S, h), up(E, h), up(E, h + 4), up(S, h + 4)], shade(roof, 0.78));
  return c;
}

const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

// A building of height h on a tile. `kind` changes its shape, never its height.
// Returns the y of its highest point.
function box(R, gx, gy, h, roof, o = {}) {
  const kind = o.kind || 'cottage';
  const F = foot(gx, gy, kind === 'tower' ? 0.23 : kind === 'shop' ? 0.11 : 0.15), [N, E, S, W] = F;
  if (h <= 2) { R.poly(F, C.found); return S[1]; }
  R.poly([S, E, [E[0] + h * 0.55, E[1] + h * 0.12], [S[0] + h * 0.55, S[1] + h * 0.12]], C.shadow, 0.16);
  const c = mid(N, S), dark = shade(roof, 0.75);

  if (kind === 'terrace') {
    // Stepped back halfway up, once there are floors to step.
    const low = Math.ceil(Math.floor((h - 8) / FLOOR) / 2) * FLOOR + 8;
    if (low >= h - 4) { walls(R, F, 0, h, o); flatRoof(R, F, h, roof); return c[1] - h - 4; }
    walls(R, F, 0, low, o); flatRoof(R, F, low, roof);
    const G = foot(gx, gy, 0.29);
    walls(R, G, low, h, o); flatRoof(R, G, h, roof);
    return c[1] - h - 4;
  }

  walls(R, F, 0, h, o);
  if (kind === 'shop') {
    flatRoof(R, F, h, roof);
    // A striped awning over the front.
    for (let i = 0; i < 6; i++) {
      const a = [L(W[0], S[0], i / 6), L(W[1], S[1], i / 6)], b = [L(W[0], S[0], (i + 1) / 6), L(W[1], S[1], (i + 1) / 6)];
      R.poly([[a[0], a[1] - 14], [b[0], b[1] - 14], [b[0] - 6, b[1] - 6], [a[0] - 6, a[1] - 6]], i % 2 ? C.white : roof);
    }
    R.rect(c[0] - 5, c[1] - h - 7, 10, 6, C.stone2);
    return c[1] - h - 8;
  }
  if (kind === 'dome') {
    flatRoof(R, F, h, shade(roof, 0.85));
    const y = c[1] - h;
    R.ellipse(c[0], y, 17, 8, dark); R.dome(c[0], y, 17, roof); R.dome(c[0] - 5, y - 4, 8, C.white, 0.22);
    R.line(c[0], y - 16, c[0], y - 25, 1.4, C.stone2); R.circle(c[0], y - 25, 2, C.winOn);
    return y - 26;
  }
  if (kind === 'gable') {
    const a = 20, chimney = () => { if (o.chimney) R.rect(c[0] - 9, c[1] - h - 25, 5, 13, C.stone2); };
    chimney();
    if (o.flip) {
      const front = up(mid(W, S), h + a), back = up(mid(N, E), h + a);
      R.poly([up(W, h), up(S, h), front], o.wl ?? C.wall);
      R.poly([up(S, h), up(E, h), back, front], roof);
      R.line(...up(W, h), ...front, 2.4, dark);
      if (o.snow) R.line(...front, ...back, 4, C.white);
    } else {
      const front = up(mid(S, E), h + a), back = up(mid(W, N), h + a);
      R.poly([up(S, h), up(E, h), front], o.wr ?? C.wallR);
      R.poly([up(W, h), up(S, h), front, back], roof);
      R.line(...up(E, h), ...front, 2.4, dark);
      if (o.snow) R.line(...front, ...back, 4, C.white);
    }
    return c[1] - h - a;
  }
  if (kind === 'workshop') {
    // One slope, high at the back, and a tall stack.
    const a = 15, wr = o.wr ?? C.wallR;
    R.rect(c[0] + 5, c[1] - h - 32, 7, 26, C.stone2); R.rect(c[0] + 4, c[1] - h - 34, 9, 3, shade(C.stone2, 0.8));
    R.poly([up(S, h), up(E, h), up(E, h + a)], wr);
    R.poly([up(W, h), up(S, h), up(E, h + a), up(N, h + a)], roof);
    R.line(...up(S, h), ...up(E, h + a), 2, dark);
    if (o.snow) R.line(...up(N, h + a), ...up(E, h + a), 4, C.white);
    return c[1] - h - 34;
  }
  // Cottages have a low hipped roof, towers a tall spire.
  const rh = o.rh || (kind === 'tower' ? 38 : 20), ap = [c[0], c[1] - h - rh];
  if (kind === 'cottage' && o.chimney) R.rect(c[0] + 7, c[1] - h - 17, 5, 14, C.stone2);
  R.poly([up(W, h), up(S, h), ap], roof);
  R.poly([up(S, h), up(E, h), ap], dark);
  if (o.snow) {
    const k = 0.42, w = up(W, h), e = up(E, h), so = up(S, h);
    R.poly([[L(ap[0], w[0], k), L(ap[1], w[1], k)], [L(ap[0], so[0], k), L(ap[1], so[1], k)], [L(ap[0], e[0], k), L(ap[1], e[1], k)], ap], C.white);
  }
  if (kind === 'tower') { R.line(ap[0], ap[1], ap[0], ap[1] - 11, 1.4, C.stone2); R.poly([[ap[0], ap[1] - 11], [ap[0] + 10, ap[1] - 8], [ap[0], ap[1] - 5]], roof); }
  return ap[1];
}

function scaffold(R, gx, gy, h) {
  const e = 0.15, S = iso(gx + 1 - e, gy + 1 - e), E = iso(gx + 1 - e, gy + e), W = iso(gx + e, gy + 1 - e), N = iso(gx + e, gy + e);
  for (const p of [W, S, E, N]) R.line(p[0], p[1], p[0], p[1] - h - 12, 1.6, C.scaffold);
  for (const k of [6, Math.max(8, h * 0.5), h + 8]) {
    R.line(W[0], W[1] - k, S[0], S[1] - k, 1.4, C.scaffold);
    R.line(S[0], S[1] - k, E[0], E[1] - k, 1.4, C.scaffold);
  }
}

// kind: [shape, dark leaf, light leaf, snowy]
function tree(R, gx, gy, [shape, leaf, leaf2, snowy]) {
  const [cx, cy] = ctr(gx, gy);
  R.ellipse(cx + 8, cy + 2, 14, 6, C.shadow, 0.2);
  if (shape === 'pine') {
    R.rect(cx - 2, cy - 10, 4, 10, C.trunk);
    R.poly([[cx - 13, cy - 10], [cx + 13, cy - 10], [cx, cy - 32]], leaf);
    R.poly([[cx - 10, cy - 22], [cx + 10, cy - 22], [cx, cy - 42]], leaf2);
    if (snowy) { R.poly([[cx - 5, cy - 32], [cx + 5, cy - 32], [cx, cy - 42]], C.white); R.line(cx - 11, cy - 11.5, cx + 2, cy - 11.5, 2.4, C.white); }
    return;
  }
  if (shape === 'cactus') {
    R.rrect(cx - 4, cy - 32, 8, 33, 4, leaf); R.rrect(cx - 2.5, cy - 30, 2.4, 28, 1.2, leaf2);
    R.rrect(cx - 13, cy - 24, 5.5, 13, 2.7, leaf); R.rect(cx - 11, cy - 15, 9, 4.5, leaf);
    R.rrect(cx + 8, cy - 28, 5.5, 13, 2.7, leaf); R.rect(cx + 2, cy - 19, 9, 4.5, leaf);
    return;
  }
  if (shape === 'palm') {
    R.poly([[cx - 2.5, cy], [cx + 2.5, cy], [cx + 6, cy - 32], [cx + 2.5, cy - 32]], C.trunk);
    for (const [dx, dy, k] of [[-20, 4, 0], [22, 5, 0], [-15, -9, 1], [17, -9, 1], [-6, 11, 1], [12, 11, 0]]) R.poly([[cx + 4, cy - 36], [cx + 4 + dx * 0.55 - 1, cy - 38 + dy * 0.2], [cx + 4 + dx, cy - 33 + dy], [cx + 4 + dx * 0.5, cy - 32 + dy * 0.4]], k ? leaf2 : leaf);
    R.circle(cx + 4, cy - 34, 2.6, C.scaffold);
    return;
  }
  R.rect(cx - 2.5, cy - 16, 5, 16, C.trunk);
  R.circle(cx, cy - 26, 15, leaf);
  R.circle(cx - 4, cy - 30, 10, leaf2);
}

function garden(R, gx, gy, what, [, leaf, leaf2], T) {
  const [cx, cy] = ctr(gx, gy);
  if (what === 'rocks') { R.ellipse(cx - 5, cy, 9, 5.5, C.stone2); R.ellipse(cx - 6, cy - 2, 7, 4, C.stone); R.ellipse(cx + 7, cy + 3, 5, 3, C.stone2); return; }
  if (what === 'bush') { for (const [x, y, q] of [[-9, 1, 7], [8, 2, 6], [0, -2, 8]]) { R.circle(cx + x, cy + y - 3, q, leaf); R.circle(cx + x - 2, cy + y - 5, q * 0.55, leaf2); } return; }
  for (let i = 0; i < 9; i++) { const h = hash(gx, gy, 20 + i); R.circle(cx - 15 + (h % 30), cy - 6 + ((h >>> 6) % 13), 2, T.flowers[i % 3]); }
}

// The plaza's fourth corner: every town has one of these.
function park(R, [gx, gy], what, T, t) {
  const [cx, cy] = ctr(gx, gy);
  if (what === 'grove') { const [a, b] = T.trees; tree(R, gx - 0.24, gy - 0.18, a); tree(R, gx + 0.26, gy + 0.2, b); return; }
  if (what === 'pond') {
    R.ellipse(cx, cy, 25, 12.5, T.sand); R.ellipse(cx, cy, 21, 10, C.water); R.ellipse(cx - 5, cy - 2, 9, 3, C.glint, 0.35 + 0.15 * Math.sin(t * 1.3));
    R.ellipse(cx + 8, cy + 3, 4, 2, T.trees[0][2]); R.circle(cx + 8, cy + 1.6, 1.6, T.flowers[0]);
    return;
  }
  if (what === 'statue') {
    R.ellipse(cx + 6, cy + 3, 18, 8, C.shadow, 0.16); R.ellipse(cx, cy + 2, 16, 8, C.stone2); R.ellipse(cx, cy - 1, 16, 8, C.stone);
    R.rect(cx - 6, cy - 14, 12, 14, C.stone2); R.rrect(cx - 5, cy - 34, 10, 21, 4, C.scaffold); R.circle(cx, cy - 38, 5, C.scaffold); R.dome(cx, cy - 39.5, 5.6, C.winOnR);
    return;
  }
  R.ellipse(cx, cy + 2, 20, 10, C.stone2);
  R.ellipse(cx, cy, 20, 10, C.stone);
  R.ellipse(cx, cy, 15, 7, C.water);
  R.rect(cx - 2, cy - 14, 4, 14, C.stone);
  for (let i = 0; i < 6; i++) {
    const k = ((t * 1.4 + i / 6) % 1), a = (i / 6) * Math.PI * 2;
    R.circle(cx + Math.cos(a) * 10 * k, cy - 14 + 18 * k * k - 10 * k + Math.sin(a) * 4 * k, 1.6, C.glint, 1 - k * 0.6);
  }
}

// The library, taller at each stage, with a dome and in the end a telescope.
function library(R, at, cx, cy, stage, o) {
  const h = [52, 74, 74, 96, 118, 118][stage - 1];
  box(R, ...at, h, rgb(stage === 6 ? '#d9a62e' : '#6a6fb8'), { ...o, kind: stage > 2 ? 'dome' : 'cottage', rh: 26, wl: rgb('#efe9f7'), wr: rgb('#d3cbe6') });
  if (stage > 4) { R.line(cx + 6, cy - h - 13, cx + 27, cy - h - 29, 7, rgb('#4d5390')); R.line(cx + 23, cy - h - 26, cx + 29, cy - h - 30.5, 9, C.winOn); }
}

// The forge, with more floors and chimneys at each stage. Returns the top of
// its first chimney, where the sparks come out.
function forge(R, at, cx, cy, stage, o, t) {
  const h = [30, 52, 52, 74, 74, 96][stage - 1], n = [1, 1, 2, 2, 3, 3][stage - 1];
  box(R, ...at, h, rgb('#4a403b'), { ...o, wl: rgb('#9a8f82'), wr: rgb('#7a7066') });
  for (let i = 0; i < n; i++) {
    const x = cx + [6, -15, -4][i], y = cy - h - [32, 27, 42][i];
    R.rect(x, y, 10, [26, 23, 34][i], rgb(i === 2 ? '#6b5e56' : '#5a504a'));
    if (stage > 3) R.rect(x - 1, y, 12, 4, rgb('#c9743a'));
    if (stage > 1) for (let q = 0; q < 3; q++) { const k = (t * 0.25 + q / 3 + i * 0.2) % 1; R.circle(x + 5 + k * 16, y - 5 - k * 30, 4 + k * 6, C.white, 0.4 * (1 - k)); }
  }
  return [cx + 11, cy - h - 32];
}

// The tree in the middle of the square, of the island's own kind. Returns where
// its lanterns hang.
const LAMPS = {
  round: [[-15, -20], [-6, -17], [6, -17], [15, -20], [-9, -32], [9, -32], [0, -26], [-4, -43], [6, -41]],
  pine: [[-9, -12], [0, -11], [9, -12], [-6, -21], [6, -21], [0, -27], [-3, -32], [3, -34], [0, -41]],
  cactus: [[-10, -25], [10, -29], [0, -33], [-10, -17], [10, -20], [0, -23], [0, -14], [-3, -28], [3, -18]],
  palm: [[-14, -30], [20, -29], [-7, -41], [16, -41], [-2, -25], [14, -25], [4, -35], [-10, -34], [19, -36]],
};
const TREE_SIZE = [0, 0.45, 0.8, 1.15, 1.5, 1.85];
function townTree(R, T, stage, cam) {
  const [shape, leaf, leaf2] = T.trees[0], [cx, cy] = ctr(0, 0), k = TREE_SIZE[stage - 1];
  R.ellipse(cx, cy + 2, 11 + 7 * k, 5.5 + 3.5 * k, C.stone2); R.ellipse(cx, cy, 11 + 7 * k, 5.5 + 3.5 * k, C.stone); R.ellipse(cx, cy, 8 + 6 * k, 4 + 3 * k, T.grass[0]);
  if (shape === 'round') {
    // A fuller crown than the trees around town.
    R.rect(cx - 2.5 * k, cy - 20 * k, 5 * k, 20 * k, C.trunk);
    for (const [x, y, r] of [[-9, -25, 11], [9, -25, 11], [0, -34, 14]]) R.circle(cx + x * k, cy + y * k, r * k, leaf);
    for (const [x, y, r] of [[-10, -29, 7], [6, -30, 7], [-3, -39, 9]]) R.circle(cx + x * k, cy + y * k, r * k, leaf2);
  } else {
    // The town's own tree, drawn larger around its foot.
    R.setTransform(cam.s * k, cam.tx + cam.s * cx * (1 - k), cam.ty + cam.s * cy * (1 - k));
    tree(R, 0, 0, T.trees[0]);
    R.setTransform(cam.s, cam.tx, cam.ty);
  }
  const lamps = stage < 5 ? [] : LAMPS[shape].slice(0, stage < 6 ? 6 : 9).map(([x, y]) => [cx + x * k, cy + y * k]);
  for (const [x, y] of lamps) { R.circle(x, y, 5, C.winOn, 0.35); R.circle(x, y, 2.6, C.winOn); }
  return lamps;
}

function fire(R, cx, top, t) {
  for (let i = 0; i < 3; i++) {
    const fx = cx - 14 + i * 14, fl = 26 + Math.sin(t * 18 + i * 2) * 7;
    R.flame(fx, top - fl * 0.2, fl * 0.7, C.fire1);
    R.flame(fx, top - fl * 0.05, fl * 0.4, C.fire2);
  }
  for (let i = 0; i < 3; i++) R.circle(cx - 6 + i * 8, top - 40 - ((t * 30 + i * 12) % 40), 8 + i * 2, C.smoke, 0.35);
}

function worker(R, w, t) {
  const [cx, cy] = iso(w.x, w.y);
  const bob = w.moving ? Math.abs(Math.sin(t * 14)) * 3 : 0;
  const k = 1.35, X = v => cx + v * k, Y = v => cy + v * k;
  R.ellipse(cx, cy, 8 * k, 3.5 * k, C.shadow, 0.25);
  R.rrect(X(-6), Y(-22 - bob), 12 * k, 16 * k, 5 * k, C.shirt);
  R.circle(X(0), Y(-28 - bob), 6 * k, C.skin);
  R.dome(X(0), Y(-30 - bob), 6.5 * k, w.hat);
  R.rect(X(-8), Y(-31 - bob), 16 * k, 2.5 * k, w.hat);
  if (w.status === 'needs-you' || w.cheer > 0) {
    const a = -1.2 + Math.sin(t * 10) * 0.6;
    R.line(X(6), Y(-18 - bob), X(6 + Math.cos(a) * 12), Y(-18 - bob + Math.sin(a) * 12), 3 * k, C.skin);
  }
  if (w.status === 'needs-you') {
    R.rrect(X(8), Y(-64), 26 * k, 26 * k, 13 * k, C.white);
    R.rrect(X(19.5), Y(-58), 3 * k, 11 * k, 1.5 * k, C.alert);
    R.circle(X(21), Y(-43), 1.9 * k, C.alert);
  }
  return [cx, cy - 64 * k];
}

function firework(R, fw) {
  const e = fw.age;
  if (e < 0 || e > 1.8) return;
  const a = 1 - e / 1.8;
  for (let k = 0; k < 18; k++) {
    const ang = (k / 18) * Math.PI * 2, r = Math.min(1, e / 1.2) * 60;
    R.circle(fw.x + Math.cos(ang) * r, fw.y + Math.sin(ang) * r + e * e * 20, 3.4, FIREWORK[k % 4], a);
  }
}

// view: { project, workers, effects, t, night, busyForge, focus, cam?, growth? }
// `cam` overrides the automatic camera; `growth(building)` gives a floor count
// part way through growing.
// Returns label overlays in image pixel coordinates.
export function drawIsoTown(R, view) {
  const p = view.project, t = view.t;
  const b = bounds(p);
  const style = townStyle(p), T = ink(style.theme), plaza = style.plaza, snow = !!T.snow;
  const cam = view.cam || camera(p, R.w, R.h, view.focus);
  R.s0 = cam.s; R.tx0 = cam.tx; R.ty0 = cam.ty;
  sea(R, b, t, T);
  const land = landOf(p, b);
  island(R, land, t, T);

  const glow = [], items = [];
  const busy = view.busyForge;
  if (p) for (const q of Object.values(p.buildings)) {
    const col = rgb((p.districts[q.district] || {}).color || '#e5684f');
    const floors = view.growth ? view.growth(q) : q.floors, look = buildingLook(p, q.file);
    const h = floors > 0 ? floors * FLOOR + 8 : 0;
    items.push([q.x + q.y + 1, () => {
      const top = box(R, q.x, q.y, h, col, { ...look, wl: rgb(look.walls[0]), wr: rgb(look.walls[1]), lit: q.lit, glow, snow });
      if (floors < q.floors || q.floors === 0) scaffold(R, q.x, q.y, h);
      if (q.fire) items.fires.push(() => { const [cx] = ctr(q.x, q.y); fire(R, cx, top + 14, t); });
    }]);
  }
  items.fires = [];
  const nl = view.night;
  const put = (name, draw) => items.push([plaza[name][0] + plaza[name][1] + 1, () => draw(plaza[name], ctr(...plaza[name]))]);
  put('home', (at, [cx, cy]) => {
    R.rect(cx + 8, cy - 56, 6, 14, rgb('#8a4f3a'));
    box(R, ...at, 30, rgb('#c0704f'), { lit: nl, glow, snow });
  });
  const stage = stagesOf(p);
  put('library', (at, [cx, cy]) => library(R, at, cx, cy, stage.library, { lit: nl, glow, snow }));
  put('forge', (at, [cx, cy]) => {
    const [x, y] = forge(R, at, cx, cy, stage.forge, { lit: nl && stage.forge > 1, glow, door: busy ? rgb('#ff9a3d') : rgb('#3a302b') }, t);
    if (busy) items.fires.push(() => {
      for (let i = 0; i < 9; i++) { const n = Math.floor(t * 10) + i; R.circle(x + ((hash(n, i) % 100) / 100 - 0.5) * 28, y - 4 - ((hash(i, n) % 100) / 100) * 36, 1.7, i % 2 ? C.spark1 : C.spark2); }
    });
    if (p && p.forgeFire) items.fires.push(() => fire(R, cx, y, t));
  });
  if (stage.tree > 1) items.push([1.02, () => {
    const lamps = townTree(R, T, stage.tree, cam);
    // Lit windows drawn so far are behind the tree: they must not shine through it.
    const k = TREE_SIZE[stage.tree - 1], [tx, ty] = ctr(0, 0), wide = T.trees[0][0] === 'round' ? 22 : 11;
    const hidden = g => Math.hypot(...[0, 1].map(i => g.reduce((n, q) => n + q[i], 0) / 4 - [tx, ty - 29 * k][i])) < wide * k;
    glow.splice(0, glow.length, ...glow.filter(g => !hidden(g)));
    if (nl) items.fires.push(() => { for (const [x, y] of lamps) { R.circle(x, y, 8, C.winOn, 0.2); R.circle(x, y, 2.8, C.winOn); } });
  }]);
  put('park', at => park(R, at, style.park, T, t));
  for (const [i, j, what, kind] of sceneryOf(p, land, isRoad)) {
    const col = ink(kind);
    items.push([i + j + 1, () => (what === 'tree' ? tree(R, i, j, col) : garden(R, i, j, what, col, T))]);
  }
  const overlays = [];
  for (const w of view.workers) items.push([w.x + w.y, () => {
    const [bx, by] = worker(R, w, t);
    if (w.status === 'needs-you') overlays.push({ wx: bx + 52, wy: by + 12, text: ' needs you ', kind: 'alert' });
  }]);
  items.sort((a, c) => a[0] - c[0]).forEach(it => it[1]());
  for (const f of items.fires) f();

  if (nl) {
    R.setTransform(1, 0, 0);
    R.rect(0, 0, R.w, R.h, C.night, 0.38);
    R.setTransform(cam.s, cam.tx, cam.ty);
    for (const g of glow) {
      const cx = g.reduce((s, q) => s + q[0], 0) / 4, cy = g.reduce((s, q) => s + q[1], 0) / 4;
      const halo = g.map(([x, y]) => [cx + (x - cx) * 2.2, cy + (y - cy) * 1.7]);
      if (R.light) { R.light(g, halo, C.winOn, 0.16); continue; } // it can go back and light the window itself
      R.poly(halo, C.winOn, 0.16);
      R.poly(g, C.winOn);
    }
    for (const f of items.fires) f();
  }
  for (const fw of view.effects) { const [x, y] = iso(fw.x, fw.y + 1); firework(R, { age: fw.age, x, y: y - 100 }); }

  if (p) for (const d of Object.values(p.districts)) {
    const bs = Object.values(p.buildings).filter(q => q.district === d.name);
    if (!bs.length) continue;
    const low = bs.reduce((a, q) => (q.x + q.y > a.x + a.y ? q : a));
    const [lx, ly] = iso(low.x + 1, low.y + 1);
    overlays.push({ wx: lx, wy: ly + 6, text: ` ${d.name} `, kind: 'label', color: d.color });
  }
  for (const o of overlays) { [o.x, o.y] = R.map(o.wx, o.wy); }
  return { overlays, cam };
}
