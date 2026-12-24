import { test } from 'node:test';
import assert from 'node:assert/strict';
import { follow, createViewer } from '../src/frames.js';
import { apply, emptyState } from '../src/town.js';
import { bounds, camera, outline } from '../src/gfx/iso.js';
import { landOf } from '../src/style.js';

const W = 480, H = 288;
function island(files) {
  const s = emptyState(7);
  for (let i = 0; i < files; i++) apply(s, { ts: 1e12 + i * 1000, ev: 'PostToolUse', kind: 'write', file: `d${i % Math.ceil(files / 12)}/f${i}.js`, lines: 40, sid: 'a', project: 'p' });
  return s;
}
const onScreen = (c, [x, y]) => { const px = (x - y) * 32 * c.s + c.tx, py = (x + y) * 16 * c.s + c.ty; return px > 0 && px < W && py > 0 && py < H; };

test('islands are shown whole; only huge ones close up on the work', () => {
  const small = island(6).projects.p, big = island(1500).projects.p, spots = p => Object.values(p.buildings).map(b => [b.x, b.y]);
  const a = camera(small, W, H, [0, 0]), b = camera(big, W, H, [0, 0]);
  assert.deepEqual([a.fits, b.fits], [true, false]);
  assert.deepEqual(a, camera(small, W, H, [9, 9]));
  assert.ok(spots(small).every(q => onScreen(a, q)));
  assert.ok(onScreen(b, [0, 0]) && !spots(big).every(q => onScreen(b, q)));
});

test('the view ignores short trips, then glides to where the agent stays', () => {
  const p = island(1500).projects.p, bs = Object.values(p.buildings);
  const by = f => bs.reduce((a, b) => (f(b) > f(a) ? b : a));
  const left = by(b => b.y - b.x), right = by(b => b.x - b.y), A = [left.x, left.y], B = [right.x, right.y];
  let f = null, t = 0;
  const run = (goal, secs) => { for (const end = t + secs; t < end; t += 0.25) f = follow(f, p, W, H, goal, t); return f; };
  run(A, 6);
  assert.deepEqual(f.at, A);
  run(B, 1); run(A, 3);
  assert.deepEqual([f.at, f.to], [A, A]);
  run(B, 1.75);
  assert.deepEqual(f.to, B);
  assert.notDeepEqual(f.at, B);
  run(B, 4);
  assert.deepEqual(f.at, B);
  assert.ok(onScreen(camera(p, W, H, f.at), B));
  run(null, 5); // the agent finished: stay
  assert.deepEqual(f.at, B);
});

test('two busy agents far apart do not swing the view back and forth', () => {
  const p = island(1500).projects.p, bs = Object.values(p.buildings).sort((a, b) => a.x - a.y - b.x + b.y);
  const A = [bs[0].x, bs[0].y], B = [bs.at(-1).x, bs.at(-1).y];
  let f = null, moves = 0;
  for (let i = 0; i < 80; i++) { const was = f && f.to; f = follow(f, p, W, H, i % 4 < 2 ? A : B, i * 0.25); if (was && was !== f.to) moves++; }
  assert.equal(moves, 0);
});

test('the block viewer draws cells a terminal can show', () => {
  const s = island(12);
  const only = Object.values(s.projects.p.districts)[0]; only.name = '日本🏝';
  const v = createViewer(s, { blocks: true }), f = v.frame({ cols: 60, rows: 20 });
  const words = Buffer.from(f.cells, 'base64');
  assert.deepEqual([f.cols, f.rows, words.length, f.png], [60, 20, 60 * 20 * 12, undefined]);
  const colors = new Set();
  for (let i = 0; i < words.length; i += 12) {
    const ch = words.readUInt32LE(i);
    assert.ok(ch >= 0x20 && ch < 0x3000, `character ${ch}`); // one cell wide
    for (const at of [4, 8]) assert.ok(words.readUInt32LE(i + at) <= 0x01000000);
    colors.add(words.readUInt32LE(i + 8));
  }
  assert.ok(colors.size > 10);
  assert.equal(f.stats.buildings, 12);
  s.sessions.a = { ...Object.values(s.sessions)[0], sid: 'a', project: 'p', status: 'needs-you', at: { type: 'home' }, last: Date.now() };
  v.feed(s, null);
  const w2 = Buffer.from(v.frame({ cols: 61, rows: 20 }).cells, 'base64');
  let text = ''; for (let i = 0; i < w2.length; i += 12) text += String.fromCharCode(w2.readUInt32LE(i));
  assert.match(text, /needs you/);
  const empty = createViewer(emptyState(1), { blocks: true }).frame({ cols: 9999, rows: 0 });
  assert.deepEqual([empty.cols, empty.rows, empty.project], [200, 20, null]);
});

test('a big pane has few enough color pairs for a terminal, and small buildings are never shrunk away', () => {
  const s = island(120);
  for (const [cols, rows] of [[200, 60], [40, 13]]) {
    const w = Buffer.from(createViewer(s, { blocks: true }).frame({ cols, rows }).cells, 'base64'), pairs = new Set();
    for (let i = 0; i < w.length; i += 12) pairs.add(`${w.readUInt32LE(i + 4)}|${w.readUInt32LE(i + 8)}`);
    assert.ok(pairs.size <= 1024, `${pairs.size}`);
  }
  assert.ok(camera(s.projects.p, 160, 104, null, 0.28).s >= 0.28);
  assert.ok(camera(s.projects.p, 160, 104, null).s < 0.28);
});

test('an island is drawn once for everyone, and again when something changes', () => {
  const s = island(12), v = createViewer(s), size = { w: 480, h: 288 };
  const a = v.frame(size), b = v.frame(size);
  assert.equal(b.id, a.id);
  assert.equal(b.png, a.png); // the same drawing, not another
  assert.equal(v.frame({ ...size, since: a.id }).png, null);
  const e = { ts: 2e12, ev: 'PostToolUse', kind: 'write', file: 'd0/new.js', lines: 40, sid: 'a', project: 'p' };
  v.feed(apply(s, e), e);
  const c = v.frame({ ...size, since: a.id });
  assert.notEqual(c.id, a.id);
  assert.ok(c.png);
  const words = v.frame({ ...size, pic: false });
  assert.deepEqual([words.id, words.png, words.stats.buildings], [undefined, undefined, 13]);
});

test('an island that grows stays whole, with every roof in view, in any pane', () => {
  for (const files of [1, 65, 120, 250]) for (const [w, h] of [[1060, 640], [600, 400], [420, 600]]) {
    const p = island(files).projects.p, c = camera(p, w, h, [9, 9]), o = outline(p);
    assert.equal(c.fits, true, `${files} files in ${w}x${h}`);
    for (const [lo, hi, t, size] of [[o.minX, o.maxX, c.tx, w], [o.minY, o.maxY, c.ty, h]]) {
      const before = lo * c.s + t, after = size - (hi * c.s + t);
      assert.ok(before > -1 && Math.abs(before - after) < 1, `${files} files in ${w}x${h}: ${before} and ${after}`);
    }
    for (const b of Object.values(p.buildings)) assert.ok(((b.x + b.y) * 16 - b.floors * 22) * c.s + c.ty > 0);
  }
});

test('the view is centered on the land, and never cuts one side while showing sea on the other', () => {
  for (let seed = 1; seed <= 40; seed++) for (const files of [0, 12, 34, 300]) {
    const s = emptyState(seed);
    apply(s, { ts: 1e12, ev: 'SessionStart', sid: 'a', project: 'p' });
    for (let i = 0; i < files; i++) apply(s, { ts: 1e12 + i, ev: 'PostToolUse', kind: 'write', file: `d${i % Math.ceil(files / 6)}/f${i}.js`, lines: 40, sid: 'a', project: 'p' });
    const p = s.projects.p, xs = [...landOf(p, bounds(p))].flatMap(k => { const [x, y] = k.split(',').map(Number); return [(x - y) * 32 - 32, (x - y) * 32 + 32]; });
    for (const at of [null, [0, 0], [9, -9], [-9, 9]]) {
      const c = camera(p, W, H, at), left = Math.min(...xs) * c.s + c.tx, right = W - (Math.max(...xs) * c.s + c.tx);
      if (c.fits) assert.ok(left >= 0 && Math.abs(left - right) < 1, `seed ${seed}, ${files} files: ${left} and ${right}`);
      else assert.ok(left <= 40 * c.s + 1 && right <= 40 * c.s + 1, `seed ${seed}, ${files} files: ${left} and ${right}`);
    }
  }
});
