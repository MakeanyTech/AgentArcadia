// What makes each island its own: every random choice about how a town looks
// or is laid out comes from the island's saved seed, so a town never changes
// between visits but no two people get the same one. Pure and shared by every
// renderer, the browser included, so it must not import anything from Node.
//
// Only looks and places vary. What things mean does not: height is work,
// roof color is the folder, lit windows are passing tests, fire is a failure.
import { hash, strHash } from './tui/pixels.js';

export const newSeed = () => 1 + Math.floor(Math.random() * 0xfffffffe);
export const islandSeed = (townSeed, name) => hash(townSeed, strHash(name), 1) || 1;

const THEMES = [
  {
    name: 'meadow', trees: [['round', '#3f8a44', '#5aae55'], ['round', '#3f8a44', '#5aae55'], ['pine', '#2f7a4a', '#3f9a5c']], density: 9,
    sea: ['#3e93ab', '#2f7d97'], shallow: ['#5fb0c2', '#8fd0d8'], sand: '#ecd7a0', sandFace: '#d8bd80', cliff: ['#b89a63', '#9a7f50'],
    grass: ['#8cc463', '#83ba5a'], tuft: '#6ea347', road: '#d2c7ae', roadLine: '#bfb398', plaza: '#e3d6b4', plazaLine: '#cdbf98', flowers: ['#ff8fb1', '#fff2a8', '#ffffff'],
  },
  {
    name: 'autumn', trees: [['round', '#c8602c', '#e58a3c'], ['round', '#b8862a', '#e0b23f'], ['round', '#a8432f', '#cf6246'], ['pine', '#4d7345', '#648c55']], density: 14,
    sea: ['#4a8a9c', '#386f86'], shallow: ['#6ba6b0', '#98c6c6'], sand: '#dcc393', sandFace: '#c5a775', cliff: ['#a5835a', '#876846'],
    grass: ['#b5b35c', '#aba751'], tuft: '#8f8b3c', road: '#cbbba0', roadLine: '#b5a386', plaza: '#ddcba8', plazaLine: '#c4b08a', flowers: ['#d9682f', '#e8b04a', '#a8432f'],
  },
  {
    name: 'desert', trees: [['cactus', '#4f8a55', '#6da667'], ['cactus', '#4f8a55', '#6da667'], ['palm', '#4d8f4a', '#74b45c']], density: 7,
    sea: ['#38a3a8', '#288a94'], shallow: ['#62c0bd', '#9adfd2'], sand: '#f2dda9', sandFace: '#dfc083', cliff: ['#c98f5c', '#a97246'],
    grass: ['#e6c585', '#dfbc7a'], tuft: '#bd9a55', road: '#cfae80', roadLine: '#b99767', plaza: '#efd9b0', plazaLine: '#d3b885', flowers: ['#e0607a', '#f0a43c', '#8fae5a'],
  },
  {
    name: 'snow', trees: [['pine', '#2f6b57', '#3f8069', true], ['pine', '#2f6b57', '#3f8069', true], ['pine', '#3b6170', '#4d7988', true]], density: 13,
    sea: ['#4785a6', '#356b8c'], shallow: ['#79aec4', '#b4d9e4'], sand: '#dfe6e8', sandFace: '#c3cfd4', cliff: ['#8d98a3', '#727d89'],
    grass: ['#f0f5f7', '#e5edf1'], tuft: '#c3d2da', road: '#c0c9cf', roadLine: '#aab5bd', plaza: '#d3d8dc', plazaLine: '#b7c0c6', flowers: ['#bcd3df', '#ffffff', '#a9c4d3'], snow: true,
  },
  {
    name: 'blossom', trees: [['round', '#e58fae', '#f6b9cc'], ['round', '#d97a9e', '#f0a5be'], ['round', '#4f9a5b', '#6fb877']], density: 13,
    sea: ['#4fa0b4', '#3b879f'], shallow: ['#7cbfcb', '#abdde0'], sand: '#f0dfbf', sandFace: '#dcc59f', cliff: ['#b39a86', '#957d6b'],
    grass: ['#a3cf83', '#99c678'], tuft: '#7fae60', road: '#dccfc0', roadLine: '#c5b6a6', plaza: '#eee0d0', plazaLine: '#d5c3b0', flowers: ['#f7a8c0', '#ffffff', '#e8799c'],
  },
  {
    name: 'tropical', trees: [['palm', '#1f7040', '#2f8a4c'], ['palm', '#1f7040', '#2f8a4c'], ['round', '#23784a', '#389a62']], density: 12,
    sea: ['#25a9b8', '#168a9f'], shallow: ['#56ccc9', '#9cebdc'], sand: '#f8e6b6', sandFace: '#e4ca90', cliff: ['#9a7a5c', '#7d6049'],
    grass: ['#63bd62', '#59b259'], tuft: '#3f9a48', road: '#e2cfa3', roadLine: '#cbb688', plaza: '#efdfb8', plazaLine: '#d6c293', flowers: ['#ff6f61', '#ffd23f', '#ff9ecb'],
  },
];

// Eight easily told-apart roof colors each; a town deals them out in its own order.
const PALETTES = [
  ['#e5684f', '#2f8f86', '#efb02f', '#5c7fcf', '#9b6fc4', '#d4537e', '#639922', '#c0704f'],
  ['#c8452f', '#1f6f78', '#e0a030', '#3b5b92', '#7a4b86', '#e07a5f', '#4f7f3a', '#8a5a44'],
  ['#ef7674', '#4bb3a7', '#f7c548', '#6fa3e0', '#b58ad8', '#f29ac0', '#8cc152', '#e59a5a'],
  ['#a63d40', '#2b7a78', '#d9a441', '#34568b', '#6b4e90', '#b5577b', '#5e8c3a', '#7a5c48'],
  ['#ff6b4a', '#00a6a6', '#ffc02e', '#3f72e0', '#9254c8', '#ec4a8b', '#5cab2f', '#b06a3b'],
];

// Wall colors: [lit side, shaded side].
const WALLS = [
  ['#f6eedf', '#dcc9a8'], ['#fbf7ef', '#dcd6ca'], ['#f0d9b8', '#d3b48c'], ['#e9d3cc', '#cbaba2'],
  ['#dfe6e2', '#b9c6c0'], ['#d9a583', '#b9835f'], ['#e8e0c4', '#c6bb95'],
];

export const KINDS = ['cottage', 'gable', 'tower', 'shop', 'workshop', 'dome', 'terrace'];
const PARKS = ['fountain', 'grove', 'statue', 'pond'];
const CORNERS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

// The list in an order drawn from the seed.
export function shuffled(list, seed, salt) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = hash(seed, salt, i) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const remember = (max, make) => {
  const seen = new Map();
  return (key, ...args) => {
    if (seen.has(key)) return seen.get(key);
    if (seen.size >= max) seen.delete(seen.keys().next().value);
    const v = make(key, ...args);
    seen.set(key, v);
    return v;
  };
};

const styleFor = remember(200, seed => {
  const of = (list, salt) => list[hash(seed, salt) % list.length];
  const at = shuffled(CORNERS, seed, 5);
  // The front corner is for the low park: anything taller would hide the town
  // tree. Whatever was dealt that corner takes the park's.
  const front = at.indexOf(CORNERS[0]);
  [at[3], at[front]] = [at[front], at[3]];
  const [home, library, forge, park] = at;
  return {
    theme: of(THEMES, 2),
    colors: shuffled(of(PALETTES, 3), seed, 4),
    plaza: { home, library, forge, park },
    park: of(PARKS, 6),
    // A town favors some building types and wall colors, so it has a character.
    kinds: shuffled(KINDS, seed, 7).slice(0, 5),
    walls: shuffled(WALLS, seed, 8).slice(0, 3),
    room: [0, 1, 2, 3].map(i => hash(seed, 9, i) % 3), // extra land on each side
  };
});
const seedOf = p => (p && p.seed) >>> 0;
export const townStyle = p => styleFor(seedOf(p));
export const plazaOf = p => townStyle(p).plaza;
export const districtColor = (p, n) => { const c = townStyle(p).colors; return c[n % c.length]; };

// The look of one file's building. It keeps this look for life as it grows.
export function buildingLook(p, file) {
  const s = townStyle(p), h = hash(seedOf(p), strHash(file), 10);
  return { kind: s.kinds[h % s.kinds.length], walls: s.walls[(h >>> 6) % s.walls.length], windows: (h >>> 10) % 3, flip: (h >>> 13) % 2 === 1, chimney: (h >>> 15) % 2 === 1 };
}

// Tiles the town leaves empty, so blocks are not solid.
export const isGarden = (p, x, y) => hash(seedOf(p), hash(x, y, 11)) % 100 < 14;

/* ---------- the island's shape ---------- */

// The rectangle the island fits in. `base` is the least land around the plaza.
export function bounds(p, base = 4, room = 2) {
  const extra = townStyle(p).room.map(r => Math.min(r, room));
  let x0 = -base - extra[0], x1 = base + extra[1], y0 = -base - extra[2], y1 = base + extra[3];
  if (p) for (const b of Object.values(p.buildings)) {
    x0 = Math.min(x0, b.x - 2); x1 = Math.max(x1, b.x + 2);
    y0 = Math.min(y0, b.y - 2); y1 = Math.max(y1, b.y + 2);
  }
  return { x0, x1: x1 + 1, y0, y1: y1 + 1 };
}

// Land tiles ("x,y") with a coastline drawn from the seed. The plaza and every
// building stay inland, and the island is always one piece.
export function landOf(p, b) {
  const spots = p ? Object.values(p.buildings).map(q => `${q.x},${q.y}`).join(' ') : '';
  return shape(`${seedOf(p)}|${b.x0} ${b.x1} ${b.y0} ${b.y1}|${spots}`, seedOf(p), b, p);
}
const shape = remember(24, (_, seed, b, p) => {
  const land = new Set(), add = (x, y) => { if (x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1) land.add(`${x},${y}`); };
  const unit = salt => (hash(seed, 12, salt) % 1000) / 1000;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, rx = (b.x1 - b.x0) / 2, ry = (b.y1 - b.y0) / 2;
  const n = 2.2 + unit(0) * 2.6, rough = 0.15 + unit(1) * 0.3; // round to squarish, smooth to ragged
  for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) {
    const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry, a = Math.atan2(dy, dx);
    const wave = Math.sin(2 * a + unit(2) * 6.3) + Math.sin(3 * a + unit(3) * 6.3) + Math.sin(5 * a + unit(4) * 6.3);
    if (Math.abs(dx) ** n + Math.abs(dy) ** n <= 1 + (rough * wave) / 1.5) add(x, y);
  }
  for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) if (Math.abs(x) + Math.abs(y) < 6) add(x, y);
  if (p) for (const q of Object.values(p.buildings)) {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) add(q.x + dx, q.y + dy);
    // A causeway to the plaza, for a building past the natural coast.
    for (let x = q.x; x !== 0; x -= Math.sign(x)) for (const o of [-1, 0, 1]) add(x, q.y + o);
    for (let y = q.y; y !== 0; y -= Math.sign(y)) for (const o of [-1, 0, 1]) add(o, y);
  }
  return land;
});
export const isCoast = (land, x, y) => !land.has(`${x + 1},${y}`) || !land.has(`${x - 1},${y}`) || !land.has(`${x},${y + 1}`) || !land.has(`${x},${y - 1}`);

// Trees and small garden features on open ground: [x, y, what, tree].
export function sceneryOf(p, land, isRoad) {
  const { theme } = townStyle(p), seed = seedOf(p), near = new Set(), built = new Set(), out = [];
  if (p) for (const q of Object.values(p.buildings)) {
    built.add(`${q.x},${q.y}`);
    // Leave room in front of buildings, where a tree would hide them.
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1]]) near.add(`${q.x + dx},${q.y + dy}`);
  }
  for (const key of land) {
    const [x, y] = key.split(',').map(Number);
    if (isRoad(x, y) || (Math.abs(x) <= 1 && Math.abs(y) <= 1) || built.has(key) || isCoast(land, x, y)) continue;
    const h = hash(seed, hash(x, y, 13)), ring = Math.abs(x) <= 2 && Math.abs(y) <= 2;
    // Keep the paths in front of the plaza's buildings open.
    if (ring && (x === 2 || y === 2) && x + y > 0) continue;
    const tree = theme.trees[(h >>> 8) % theme.trees.length];
    if (!near.has(key) && h % 100 < (ring ? 35 : theme.density)) out.push([x, y, 'tree', tree]);
    else if (!ring && isGarden(p, x, y)) out.push([x, y, ['flowers', 'bush', 'rocks'][(h >>> 12) % 3], tree]);
  }
  return out;
}
