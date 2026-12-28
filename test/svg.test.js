import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createViewer } from '../src/frames.js';
import { MAX_SVG, SvgRaster } from '../src/gfx/svg.js';
import { camera, outline } from '../src/gfx/iso.js';
import { createTown } from '../src/server.js';
import { apply, emptyState } from '../src/town.js';

const town = (n, times = 1) => {
  const s = emptyState(4242);
  for (let i = 0; i < n * times; i++) apply(s, { ts: 1000 + i, ev: 'PostToolUse', sid: 's', project: 'shop', kind: 'write', file: `${['src', 'web', 'docs'][i % 3]}/f${i % n}.js`, lines: 300 });
  apply(s, { ts: 2000 + n * times, ev: 'PostToolUse', sid: 's', project: 'shop', kind: 'run', test: true });
  return s;
};

test('an island as a drawing is well formed, and fits a pane however big it is', () => {
  for (const s of [emptyState(1), town(12), town(150, 4)]) {
    const f = createViewer(s, { svg: true }).frame({ w: 744, h: 446 });
    assert.match(f.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="744" height="446" [^>]+>.*<\/svg>$/);
    assert.ok(f.svg.length <= MAX_SVG, `${f.svg.length}`);
    assert.doesNotMatch(f.svg, /NaN|undefined|Infinity/);
    assert.equal(f.svg.match(/<path /g).length, f.svg.match(/"\/>/g).length - 2); // the two stops
  }
});

test('a drawing somebody already has is not sent again', () => {
  const v = createViewer(town(3), { svg: true }), first = v.frame({ w: 300, h: 200 });
  assert.equal(v.frame({ w: 300, h: 200, since: first.id }).svg, null);
});

test('shapes of one color share a path, all the same way round, and the smallest go first', () => {
  const r = new SvgRaster(100, 100);
  r.poly([[0, 0], [10, 0], [10, 10]], 0xff0000); r.poly([[0, 0], [10, 10], [10, 0]], 0xff0000);
  r.rect(50, 50, 1, 1, 0x00ff00); r.circle(200, 50, 5, 0x0000ff);
  const all = r.fit().text;
  assert.equal(all.match(/<path/g).length, 2, 'one for both, and nothing for what is out of sight');
  assert.match(all, /d="m0 0 20 0 0 20zm0 0 20 20-20 0z|d="m0 0 20 0 0 20zm/);
  const { text, least } = r.fit(all.length - 1);
  assert.ok(least > 0 && !text.includes('#0f0') && text.includes('#f00'));
});

test('a big island is drawn whole, with its windows, day and night', t => {
  for (const hour of [12, 23]) {
    t.mock.method(Date.prototype, 'getHours', () => hour);
    const s = town(100, 2), svg = createViewer(s, { svg: true }).frame({ w: 744, h: 446 }).svg;
    // The rounds of the shore, the widest there are, tell how close the drawing is.
    const p = s.projects.shop, c = camera(p, 744, 446, null), o = outline(p);
    assert.ok(c.fits && o.minX * c.s + c.tx >= 0 && o.maxX * c.s + c.tx <= 744);
    const rx = Math.max(...[...svg.matchAll(/a(\d+)/g)].map(m => Number(m[1]))) / 2;
    assert.ok(Math.abs(rx - 1.12 * 45 * c.s) < 3, `${rx} at ${c.s}`);
    const windows = svg.match(/<path fill="#ffd76a" d="[^"]+/g).join('').match(/z/g).length;
    assert.ok(windows > 300, `${windows} windows`);
  }
});

test('what is behind something else is left out, and a lit window stays behind it', () => {
  const r = new SvgRaster(100, 100), pane = [[10, 10], [20, 10], [20, 20], [10, 20]], open = pane.map(([x, y]) => [x + 50, y]);
  r.gradient(0, 0);
  r.poly(pane, 0x112233); r.poly(open, 0x112233); r.rect(5, 5, 30, 30, 0xff0000);
  r.rect(0, 0, 100, 100, 0x000000, 0.5);
  for (const g of [pane, open]) r.light(g, g, 0xffff00, 0.2);
  const { text } = r.fit();
  assert.deepEqual([...text.matchAll(/<path fill="(#\w+)"/g)].map(m => m[1]).sort(), ['#800000', '#ff0', '#ff0']);
  assert.equal(text.match(/z/g).length, 4); // the sky, the wall, one window and its halo
});

test('a shape never moves behind one drawn before it', () => {
  const r = new SvgRaster(100, 100);
  r.rect(0, 0, 30, 30, 0xff0000); r.rect(20, 20, 30, 30, 0x00ff00); r.rect(25, 25, 5, 5, 0xff0000); r.rect(80, 80, 5, 5, 0xff0000);
  assert.deepEqual([...r.fit().text.matchAll(/fill="(#\w+)"/g)].map(m => m[1]), ['#f00', '#0f0', '#f00']);
});

test('the town serves drawings beside pictures', async () => {
  const t = createTown({ persist: false });
  await new Promise(r => t.server.listen(0, '127.0.0.1', r));
  const get = async q => (await fetch(`http://127.0.0.1:${t.server.address().port}/api/frame?w=320&h=200${q}`)).json();
  try {
    const [a, b] = [await get('&svg=1'), await get('')];
    assert.ok(a.svg && a.png === undefined && b.png && b.svg === undefined);
  } finally { await t.close(); }
});
