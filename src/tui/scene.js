// Draws one island as top-down pixel art. Buildings are seen slightly from
// the front, so each floor adds height and rows further down overlap the ones above.
import { isRoad, stagesOf } from '../town.js';
import { bounds as boundsOf, buildingLook, isCoast, landOf, plazaOf, sceneryOf, townStyle } from '../style.js';
import { rgb, shade, hash, strHash } from './pixels.js';

const P = Object.fromEntries(Object.entries({
  sea: '#3b8ea5', wave: '#7cc3d4', foam: '#d8eef2', wall: '#f4ecdc', wall2: '#ddd0b6', winOff: '#4b6270', winOn: '#ffd75e', door: '#7a5236',
  trunk: '#7a5236', water: '#6cc3dd', stone: '#c9c2b0', stone2: '#a9a190', skin: '#f3d2b3', shirt: '#2b4a6b', legs: '#1d2b3a', scaffold: '#9a6a45',
  fire1: '#ff6a2b', fire2: '#ffb347', fire3: '#ffe37a', smoke: '#9aa0a6', spark: '#ffcf5a', alert: '#ff4d4d', white: '#ffffff',
}).map(([k, v]) => [k, rgb(v)]));
export const HATS = ['#ffcc4d', '#ff8a6b', '#8fe3d6', '#c9a6ff', '#9fd17a', '#ffd6e0', '#7fc8ff'].map(rgb);
export const SEA = P.sea;
const FIREWORK = ['#ffd75e', '#ff8a6b', '#ffffff', '#8fe3d6', '#c9a6ff'].map(rgb);
const TILE_SIZES = [16, 14, 12, 10, 8, 7, 6];
const MIN_TILE = 6;

export const bounds = p => boundsOf(p, 3, 1);

// Picks the biggest tile size that fits the island into w x h pixels.
// Tiles never get smaller than MIN_TILE; a bigger island is cropped instead,
// keeping `focus` (a tile, usually where the agent is) in view.
export function layout(p, w, h, focus) {
  const b = bounds(p), tw = b.x1 - b.x0, th = b.y1 - b.y0;
  const T = TILE_SIZES.find(T => tw * T <= w && th * T + Math.ceil(T / 2) <= h) || MIN_TILE;
  const fit = (span, size, lo, f) => {
    if (span * T <= size) return Math.floor((size - span * T) / 2) - lo * T;
    const want = Math.round(size / 2 - f * T);
    return Math.max(size - (lo + span) * T, Math.min(-lo * T, want));
  };
  const [fx, fy] = focus || [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const ox = fit(tw, w, b.x0, fx);
  const oy = fit(th, h - Math.floor(T / 2), b.y0, fy) + Math.floor(T / 2);
  return { b, T, ox, oy };
}

// Where a worker stands for a given location, in tile coordinates (feet).
export function standSpot(p, at, idx = 0) {
  const off = ((idx % 3) - 1) * 0.3;
  if (at && at.type === 'building' && p && p.buildings[at.file]) {
    const b = p.buildings[at.file];
    return [b.x + 0.5 + off, b.y + 1];
  }
  const plaza = plazaOf(p), s = (at && plaza[at.type]) || plaza.home;
  return [s[0] + 0.5 + off, s[1] + 1];
}

function ground(cv, L, t, land, theme) {
  const { T, ox, oy } = L;
  const [sand, cliffC, grass, grass2, tuft, road, road2, plazaC, plaza2] = [theme.sand, theme.cliff[0], ...theme.grass, theme.tuft, theme.road, theme.roadLine, theme.plaza, theme.plazaLine].map(rgb);
  const tiles = [...land].map(k => k.split(',').map(Number)).sort((a, c) => a[1] - c[1] || a[0] - c[0]);
  // Sea with drifting wave crests.
  const step = Math.floor(t * 3);
  for (let y = 1; y < cv.h; y += 3) for (let x = 0; x < cv.w; x++) {
    if (hash(x + step, y) % 53 === 0) { cv.set(x, y, P.wave); cv.set(x + 1, y, P.wave); }
  }
  // Foam and shallows along the coast, then the cliff under it.
  const pulse = Math.floor(t * 1.5) % 2, cliff = Math.max(1, Math.round(T / 3));
  const coast = tiles.filter(([x, y]) => isCoast(land, x, y));
  for (const [m, c] of [[1 + pulse, P.foam], [1, P.wave]]) for (const [gx, gy] of coast) cv.rect(gx * T + ox - m, gy * T + oy - m, T + 2 * m, T + 2 * m, c);
  for (const [gx, gy] of coast) if (!land.has(`${gx},${gy + 1}`)) cv.rect(gx * T + ox, (gy + 1) * T + oy, T, cliff, cliffC);
  for (const [gx, gy] of tiles) {
    const px = gx * T + ox, py = gy * T + oy;
    const edge = isCoast(land, gx, gy);
    const plaza = Math.abs(gx) <= 1 && Math.abs(gy) <= 1;
    let c = edge ? sand : plaza ? plazaC : isRoad(gx, gy) ? road : (gx + gy) % 2 ? grass : grass2;
    cv.rect(px, py, T, T, c);
    if (!edge && (plaza || isRoad(gx, gy)) && T >= 6) {
      // Paving stones.
      const st = plaza ? plaza2 : road2, half = Math.floor(T / 2);
      for (let j = 0; j < T; j += 2) for (let i = (j / 2) % 2 ? half : 0; i < T; i += T) cv.rect(px + i, py + j, Math.max(1, half - 1), 1, st);
    }
    if (!edge && !plaza && !isRoad(gx, gy) && T >= 6) {
      const h = hash(gx, gy, 7);
      cv.set(px + h % T, py + (h >> 8) % T, tuft);
      cv.set(px + (h >> 4) % T, py + (h >> 12) % T, tuft);
    }
  }
}

function tree(cv, L, gx, gy, [shape, leafHex, leaf2Hex, snowy]) {
  const { T, ox, oy } = L, leaf = rgb(leafHex), leaf2 = rgb(leaf2Hex);
  const cx = gx * T + ox + Math.floor(T / 2), base = (gy + 1) * T + oy - Math.max(1, Math.round(T / 6));
  const th = Math.max(1, Math.round(T / 5)), r = Math.max(1.5, T * 0.34);
  const tw = T >= 10 ? 2 : 1;
  if (shape === 'cactus') {
    const h = Math.max(3, Math.round(T * 0.7)), arm = Math.max(1, Math.round(T / 5));
    cv.rect(cx, base - h, tw, h, leaf);
    cv.rect(cx - arm, base - Math.ceil(h * 0.6), arm, 1, leaf2); cv.set(cx - arm, base - Math.ceil(h * 0.6) - 1, leaf2);
    cv.rect(cx + tw, base - Math.ceil(h * 0.4), arm, 1, leaf2); cv.set(cx + tw + arm - 1, base - Math.ceil(h * 0.4) - 1, leaf2);
    return;
  }
  if (shape === 'pine') {
    const h = Math.max(3, Math.round(T * 0.75));
    cv.rect(cx, base - th, 1, th, P.trunk);
    for (let i = 0; i < h; i++) { const w = Math.floor((i / h) * r + 0.6); cv.rect(cx - w, base - th - h + i, 2 * w + 1, 1, snowy && i < h * 0.35 ? P.white : i % 3 === 0 ? leaf2 : leaf); }
    return;
  }
  if (shape === 'palm') {
    const h = Math.max(3, Math.round(T * 0.65)), w = Math.max(2, Math.round(r));
    cv.rect(cx, base - h, 1, h, P.trunk);
    cv.rect(cx - w + 1, base - h - 1, 2 * w - 1, 1, leaf2); cv.set(cx - w, base - h, leaf); cv.set(cx + w, base - h, leaf); cv.set(cx, base - h - 2, leaf);
    return;
  }
  cv.rect(cx - Math.floor(tw / 2), base - th, tw, th, P.trunk);
  const cy = base - th - r + 0.5;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
    if (dx * dx + dy * dy <= r * r) cv.set(x, y, dx + dy < -r * 0.4 ? leaf2 : leaf);
  }
  // Shadow to the lower right.
  cv.darken(cx + Math.ceil(r), base - 1, 0.82);
}

// The tree in the middle of the square: the island's own kind, larger each stage.
function townTree(cv, L, kind, stage) {
  const { T, ox, oy } = L, size = Math.max(3, Math.round(T * [0, 0.7, 1, 1.3, 1.6, 1.9][stage - 1])), half = Math.floor(T / 2);
  // A tile of that size, with its foot where this one's is.
  tree(cv, { T: size, ox: ox + half - Math.floor(size / 2), oy: oy + T - size }, 0, 0, kind);
  if (stage < 5) return;
  const cx = ox + half, y = oy + T - Math.round(size * 0.55);
  for (const [dx, dy] of [[-0.2, 0], [0.2, 0], [0, -0.15], ...(stage > 5 ? [[-0.1, -0.3], [0.12, -0.32], [0, 0.12]] : [])]) cv.set(cx + Math.round(dx * size), y + Math.round(dy * size), P.winOn, 1);
}

function garden(cv, L, gx, gy, what, [, leaf, leaf2], theme) {
  const { T, ox, oy } = L, x = gx * T + ox, y = gy * T + oy;
  for (let i = 0; i < 5; i++) {
    const h = hash(gx, gy, 20 + i), c = what === 'rocks' ? (i % 2 ? P.stone : P.stone2) : what === 'bush' ? rgb(i % 2 ? leaf : leaf2) : rgb(theme.flowers[i % 3]);
    cv.rect(x + 1 + h % (T - 2), y + 1 + (h >>> 8) % (T - 2), what === 'flowers' ? 1 : 2, 1, c);
  }
}

function park(cv, L, [gx, gy], what, theme) {
  if (what === 'grove') return tree(cv, L, gx, gy, theme.trees[0]);
  const { T, ox, oy } = L, x = gx * T + ox, y = gy * T + oy, m = Math.max(1, Math.round(T / 6)), w = T - 2 * m;
  const h = Math.max(3, Math.round(T * 0.5));
  if (what === 'statue') { cv.rect(x + m, y + T - m - 2, w, 2, P.stone); cv.rect(x + Math.floor(T / 2) - 1, y + T - m - 2 - h, 2, h, P.scaffold); return; }
  cv.rect(x + m, y + T - m - h, w, h, what === 'pond' ? rgb(theme.sand) : P.stone);
  cv.rect(x + m + 1, y + T - m - h + 1, w - 2, h - 2, P.water);
  if (what === 'fountain') cv.rect(x + Math.floor(T / 2), y + T - m - h - 1, 1, 3, P.foam);
}

function flames(cv, x, top, w, t, seed) {
  const f = Math.floor(t * 9);
  for (let k = 0; k < w; k++) {
    const h = 1 + hash(k, f, seed) % 4;
    for (let j = 0; j < h; j++) cv.set(x + k, top - 1 - j, j === h - 1 ? P.fire3 : j > h / 2 ? P.fire2 : P.fire1, 1);
  }
  for (let k = 0; k < 3; k++) {
    const rise = (t * 5 + k * 3 + seed) % 7;
    cv.set(x + Math.floor(w / 2) + (k - 1) * 2 + (hash(k, Math.floor(rise)) % 2), top - 5 - rise, P.smoke);
  }
}

// Draws a building on tile (gx, gy). Returns the y of its roof top.
function building(cv, L, gx, gy, floors, roof, o = {}) {
  const { T, ox, oy } = L;
  const kind = o.kind || 'cottage';
  const m = Math.max(1, Math.round(T / 8)), slim = kind === 'tower' && T >= 8 ? 1 : 0, w = T - 2 * m - 2 * slim;
  const x = gx * T + ox + m + slim, base = (gy + 1) * T + oy - m;
  if (floors <= 0) {
    const h = Math.max(2, Math.round(T / 2));
    cv.rect(x, base - 1, w, 1, P.scaffold);
    cv.rect(x, base - h, 1, h, P.scaffold);
    cv.rect(x + w - 1, base - h, 1, h, P.scaffold);
    cv.rect(x, base - h, w, 1, P.scaffold);
    if (h > 3) cv.rect(x, base - Math.ceil(h / 2), w, 1, P.scaffold);
    return base - h;
  }
  const fh = Math.max(2, Math.round(T / 4));
  const doorH = Math.max(1, Math.round(T / 6));
  const wh = doorH + fh * floors;
  const rh = Math.max(2, Math.round(T * 0.42));
  const top = base - wh - rh;
  // Shadow on the ground to the right.
  for (let y = base - Math.min(wh, T - 2 * m); y < base; y++) cv.darken(x + w, y, 0.8);
  cv.rect(x, base - wh, w, wh, o.wall ?? P.wall);
  cv.rect(x + w - 1, base - wh, 1, wh, o.wall2 ?? P.wall2);
  for (let f = 0; f < floors; f++) {
    const wy = base - doorH - f * fh - Math.ceil(fh / 2);
    for (let wx = x + 1; wx < x + w - 1; wx += 2) cv.set(wx, wy, o.lit ? P.winOn : P.winOff, o.lit ? 1 : 0);
    if (fh >= 4) for (let wx = x + 1; wx < x + w - 1; wx += 2) cv.set(wx, wy - 1, o.lit ? P.winOn : P.winOff, o.lit ? 1 : 0);
  }
  const dw = w >= 8 ? 2 : 1;
  cv.rect(x + Math.floor((w - dw) / 2), base - doorH, dw, doorH, o.door ?? P.door, o.doorGlow ? 1 : 0);
  // Every roof is as tall as the next, so height still reads as floors.
  const most = Math.floor((w - 2) / 2);
  const insetAt = { cottage: i => rh - 1 - i, gable: i => Math.ceil((rh - 1 - i) / 2), tower: i => rh - 1 - i, dome: i => Math.round(((rh - 1 - i) ** 2) / rh), terrace: i => (i < rh / 2 ? 2 : 0), shop: () => 0, workshop: () => 0 }[kind];
  for (let i = 0; i < rh; i++) {
    const inset = Math.min(most, insetAt(i));
    if (kind === 'workshop') {
      // One slope, high on the right.
      const cutL = Math.min(w - 2, Math.round(((rh - 1 - i) / rh) * w * 0.8));
      cv.rect(x + cutL, top + i, w - cutL, 1, i === rh - 1 ? shade(roof, 0.72) : roof);
      continue;
    }
    cv.rect(x + inset, top + i, w - 2 * inset, 1, i === rh - 1 ? shade(roof, 0.72) : i === 0 ? shade(roof, 1.15) : roof);
  }
  cv.rect(x - 1, top + rh - 1, 1, 1, shade(roof, 0.72));
  cv.rect(x + w, top + rh - 1, 1, 1, shade(roof, 0.72));
  if (kind === 'shop') for (let i = 0; i < w; i++) cv.set(x + i, base - doorH - 1, i % 2 ? P.white : roof);
  if (o.snow) cv.rect(kind === 'workshop' ? x + w - 2 : x + Math.min(most, insetAt(0)), top, kind === 'workshop' ? 2 : w - 2 * Math.min(most, insetAt(0)), 1, P.white);
  if (o.fire) flames(cv, x, top + 1, w, o.t, gx * 31 + gy);
  return top;
}

function worker(cv, L, w, t) {
  const { T, ox, oy } = L;
  const fx = Math.round(w.x * T + ox), fy = Math.round(w.y * T + oy);
  const step = w.moving ? Math.floor(t * 8) % 2 : 0;
  const big = T >= 8;
  if (big) {
    cv.rect(fx - 1, fy - 6, 3, 1, w.hat);
    cv.rect(fx - 2, fy - 5, 5, 1, w.hat);
    cv.rect(fx - 1, fy - 4, 3, 1, P.skin);
    cv.rect(fx - 1, fy - 3, 3, 2, P.shirt);
    cv.set(fx - 1, fy - 1, P.legs); cv.set(fx + 1, fy - 1, P.legs);
    if (step) cv.set(fx - 1, fy - 1, P.shirt);
  } else {
    cv.rect(fx - 1, fy - 3, 3, 1, w.hat);
    cv.rect(fx - 1, fy - 2, 3, 1, P.shirt);
    cv.set(fx - 1, fy - 1, P.legs); cv.set(fx + 1, fy - 1, P.legs);
  }
  const top = fy - (big ? 6 : 3);
  if (w.status === 'needs-you' || w.cheer > 0) {
    const up = Math.floor(t * 4) % 2;
    cv.set(fx + 2, top + 2 - up, P.skin);
    cv.set(fx + 2 + up, top + 1 - up, P.skin);
  }
  if (w.status === 'needs-you' && Math.floor(t * 2.5) % 2 === 0) {
    cv.rect(fx, top - 5, 1, 3, P.alert, 1);
    cv.set(fx, top - 1, P.alert, 1);
  }
  return top;
}

function firework(cv, L, fw) {
  const { T, ox, oy } = L;
  const e = fw.age;
  if (e < 0 || e > 1.6) return;
  const cx = fw.x * T + ox, cy = fw.y * T + oy;
  if (e < 0.35) { cv.set(cx, cy + (0.35 - e) * T * 5, P.fire3, 1); return; }
  const k = (e - 0.35) / 1.25, r = 1 + k * T * 1.1;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    if (k > 0.75 && (i + Math.floor(e * 20)) % 2) continue;
    cv.set(cx + Math.cos(a) * r, cy + Math.sin(a) * r + k * k * 3, FIREWORK[(i + fw.seed) % FIREWORK.length], 1);
  }
}

// view: { project, workers, effects, t, night, busyForge }
// Returns text overlays ({ x, y, text, fg, bg }) in pixel coordinates.
export function drawTown(cv, view) {
  const p = view.project;
  const L = layout(p, cv.w, cv.h, view.focus);
  const { b, T } = L, t = view.t;
  const { theme, plaza, park: parkKind } = townStyle(p), snow = !!theme.snow, land = landOf(p, b);
  ground(cv, L, t, land, theme);
  const objs = [];
  for (const [gx, gy, what, kind] of sceneryOf(p, land, isRoad)) objs.push({ gx, gy, draw: () => (what === 'tree' ? tree(cv, L, gx, gy, kind) : garden(cv, L, gx, gy, what, kind, theme)) });
  const tops = {};
  if (p) for (const q of Object.values(p.buildings)) {
    const roof = rgb((p.districts[q.district] || {}).color || '#e5684f'), look = buildingLook(p, q.file);
    objs.push({ gx: q.x, gy: q.y, draw: () => { tops[q.file] = building(cv, L, q.x, q.y, q.floors, roof, { kind: look.kind, wall: rgb(look.walls[0]), wall2: rgb(look.walls[1]), lit: q.lit, fire: q.fire, t, snow }); } });
  }
  const night = view.night;
  objs.push({ gx: plaza.park[0], gy: plaza.park[1], draw: () => park(cv, L, plaza.park, parkKind, theme) });
  objs.push({ gx: plaza.home[0], gy: plaza.home[1], draw: () => { tops.home = building(cv, L, ...plaza.home, 1, rgb('#c0704f'), { lit: night, snow }); } });
  const stage = stagesOf(p);
  objs.push({ gx: plaza.library[0], gy: plaza.library[1], draw: () => {
    tops.library = building(cv, L, ...plaza.library, [2, 3, 3, 4, 5, 5][stage.library - 1], rgb(stage.library === 6 ? '#d9a62e' : '#6a6fb8'), { kind: stage.library > 2 ? 'dome' : 'cottage', lit: night, wall: rgb('#eee8f6'), wall2: rgb('#d6cfe6') });
  } });
  if (stage.tree > 1) objs.push({ gx: 0, gy: 0, draw: () => townTree(cv, L, theme.trees[0], stage.tree) });
  objs.push({ gx: plaza.forge[0], gy: plaza.forge[1], draw: () => {
    const top = tops.forge = building(cv, L, ...plaza.forge, [1, 2, 2, 3, 3, 4][stage.forge - 1], rgb('#4a403b'), { wall: rgb('#9a8f82'), wall2: rgb('#7d7368'), door: view.busyForge ? P.fire2 : rgb('#3a302b'), doorGlow: view.busyForge, fire: p && p.forgeFire, t });
    const cx = plaza.forge[0] * T + L.ox + T - Math.max(2, Math.round(T / 4)) - 1;
    cv.rect(cx, top - 1, Math.max(1, Math.round(T / 8)), Math.max(2, Math.round(T / 3)), rgb('#5a504a'));
    const more = [0, 0, 1, 1, 2, 2][stage.forge - 1], gap = Math.max(2, Math.round(T / 4));
    for (let i = 1; i <= more; i++) cv.rect(cx - i * gap, top - 1, Math.max(1, Math.round(T / 8)), Math.max(2, Math.round(T / 3)), rgb('#5a504a'));
    if (view.busyForge) for (let i = 0; i < 4; i++) {
      const f = Math.floor(t * 10) + i;
      cv.set(cx + (hash(f, i) % 5) - 2, top - 2 - (hash(i, f) % Math.max(3, T / 2)), i % 2 ? P.spark : P.fire3, 1);
    }
  } });
  objs.sort((a, c) => a.gy - c.gy || a.gx - c.gx).forEach(o => o.draw());

  const overlays = [];
  for (const w of view.workers) {
    const top = worker(cv, L, w, t);
    if (w.status === 'needs-you') overlays.push({ x: Math.round(w.x * T + L.ox) + 3, y: top - 6, text: ' needs you ', fg: P.white, bg: P.alert, bold: 1 });
  }
  for (const fw of view.effects) firework(cv, L, fw);
  if (night) cv.night(0.55);

  if (p && T >= 6) for (const d of Object.values(p.districts)) {
    const bs = Object.values(p.buildings).filter(q => q.district === d.name);
    if (!bs.length) continue;
    const low = bs.reduce((a, q) => (q.y > a.y || (q.y === a.y && q.x < a.x) ? q : a));
    const x = low.x * T + L.ox, y = (low.y + 1) * T + L.oy + 1;
    overlays.push({ x, y, text: ` ${d.name} `, fg: rgb('#1d2b22'), bg: rgb('#f6f1e4'), dot: rgb(d.color) });
  }
  return { overlays, layout: L, tops };
}

export const hatFor = sid => HATS[strHash(sid) % HATS.length];
