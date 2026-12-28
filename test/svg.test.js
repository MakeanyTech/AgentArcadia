import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createViewer } from '../src/frames.js';
import { MAX_SVG, SvgRaster } from '../src/gfx/svg.js';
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
  assert.match(all, /M0 0l20 0 0 20z.*M20 0l0 20-20-20z|M0 0l20 0 0 20zM/);
  const { text, least } = r.fit(all.length - 1);
  assert.ok(least > 0 && !text.includes('#0f0') && text.includes('#f00'));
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
