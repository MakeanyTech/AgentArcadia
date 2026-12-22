import { test } from 'node:test';
import assert from 'node:assert/strict';
import { follow } from '../src/frames.js';
import { apply, emptyState } from '../src/town.js';
import { camera } from '../src/gfx/iso.js';

const W = 480, H = 288;
function island(files) {
  const s = emptyState(7);
  for (let i = 0; i < files; i++) apply(s, { ts: 1e12 + i * 1000, ev: 'PostToolUse', kind: 'write', file: `d${i % Math.ceil(files / 12)}/f${i}.js`, lines: 40, sid: 'a', project: 'p' });
  return s;
}
const onScreen = (c, [x, y]) => { const px = (x - y) * 32 * c.s + c.tx, py = (x + y) * 16 * c.s + c.ty; return px > 0 && px < W && py > 0 && py < H; };

test('small islands are shown whole; big ones close up on the work', () => {
  const small = island(6).projects.p, big = island(300).projects.p, spots = p => Object.values(p.buildings).map(b => [b.x, b.y]);
  const a = camera(small, W, H, [0, 0]), b = camera(big, W, H, [0, 0]);
  assert.deepEqual([a.fits, b.fits], [true, false]);
  assert.deepEqual(a, camera(small, W, H, [9, 9]));
  assert.ok(spots(small).every(q => onScreen(a, q)));
  assert.ok(onScreen(b, [0, 0]) && !spots(big).every(q => onScreen(b, q)));
});

test('the view ignores short trips, then glides to where the agent stays', () => {
  const p = island(300).projects.p, bs = Object.values(p.buildings);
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
  const p = island(300).projects.p, bs = Object.values(p.buildings).sort((a, b) => a.x - a.y - b.x + b.y);
  const A = [bs[0].x, bs[0].y], B = [bs.at(-1).x, bs.at(-1).y];
  let f = null, moves = 0;
  for (let i = 0; i < 80; i++) { const was = f && f.to; f = follow(f, p, W, H, i % 4 < 2 ? A : B, i * 0.25); if (was && was !== f.to) moves++; }
  assert.equal(moves, 0);
});
