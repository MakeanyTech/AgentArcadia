import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, emptyState, ensureSeeds, floorsFor, isRoad, workOf } from '../src/town.js';
import { bounds, buildingLook, isCoast, landOf, plazaOf, townStyle } from '../src/style.js';
import { drawIsoTown } from '../src/gfx/iso.js';
import { Raster } from '../src/gfx/raster.js';
import { Canvas, rgb } from '../src/tui/pixels.js';
import { drawTown } from '../src/tui/scene.js';

const FILES = Array.from({ length: 40 }, (_, i) => `dir${i % 6}/f${i}.ts`);
function town(seed, files = FILES, name = 'shop') {
  const s = emptyState(seed);
  files.forEach((file, i) => { for (let k = 0; k <= i % 5; k++) apply(s, { ts: 1e6 + i * 10 + k, ev: 'PostToolUse', kind: 'write', file, sid: 'a', project: name }); });
  return s.projects[name];
}
const picture = p => { const R = new Raster(240, 160); drawIsoTown(R, { project: p, workers: [], effects: [], t: 1 }); return Buffer.from(R.px).toString('base64'); };
const places = p => Object.values(p.buildings).map(b => `${b.file}@${b.x},${b.y}`).join();
const SEEDS = Array.from({ length: 60 }, (_, i) => i * 7919 + 1);

test('people with the same project and the same work get different towns', () => {
  const towns = SEEDS.slice(0, 30).map(s => town(s));
  assert.equal(new Set(towns.map(places)).size, 30);
  assert.equal(new Set(towns.map(picture)).size, 30);
  assert.ok(new Set(towns.map(p => townStyle(p).theme.name)).size >= 5);
  // A brand-new island already looks like its owner's.
  const bare = SEEDS.slice(0, 30).map(s => { const st = emptyState(s); apply(st, { ts: 1, ev: 'SessionStart', sid: 'a', project: 'shop' }); return picture(st.projects.shop); });
  assert.ok(new Set(bare).size >= 29);
});

test('one person gets the same town every time, and a different island per project', () => {
  assert.equal(picture(town(42)), picture(town(42)));
  assert.notEqual(town(42).seed, town(42, FILES, 'blog').seed);
});

test('growing keeps a building in its place and style, and height still means work', () => {
  const s = emptyState(9), e = { ev: 'PostToolUse', kind: 'write', file: 'a/x.ts', sid: 'a', project: 'shop' };
  apply(s, { ...e, ts: 1 });
  const p = s.projects.shop, before = { ...p.buildings['a/x.ts'] }, look = { ...buildingLook(p, 'a/x.ts') };
  for (let i = 0; i < 30; i++) apply(s, { ...e, ts: 2 + i });
  const b = p.buildings['a/x.ts'];
  assert.deepEqual([b.x, b.y], [before.x, before.y]);
  assert.deepEqual(buildingLook(p, 'a/x.ts'), look);
  assert.equal(b.floors, floorsFor(31 * workOf()));
});

test('on any seed: buildings stand inland, off roads and the plaza, on one piece of land', () => {
  for (const seed of SEEDS) for (const n of [0, 1, 7, 40]) {
    const p = n ? town(seed, FILES.slice(0, n)) : { seed, buildings: {}, districts: {} };
    const land = landOf(p, bounds(p)), spots = new Set();
    for (const b of Object.values(p.buildings)) {
      const k = `${b.x},${b.y}`;
      assert.ok(!isRoad(b.x, b.y) && (Math.abs(b.x) > 2 || Math.abs(b.y) > 2) && !spots.has(k), `seed ${seed}: bad spot ${k}`);
      assert.ok(land.has(k) && !isCoast(land, b.x, b.y), `seed ${seed}: ${k} is on the coast`);
      spots.add(k);
    }
    for (const [x, y] of Object.values(plazaOf(p))) assert.ok(!isCoast(land, x, y));
    const seen = new Set(['0,0']), todo = [[0, 0]];
    while (todo.length) { const [x, y] = todo.pop(); for (const [i, j] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) { const k = `${i},${j}`; if (land.has(k) && !seen.has(k)) { seen.add(k); todo.push([i, j]); } } }
    assert.equal(seen.size, land.size, `seed ${seed}, ${n} buildings: the island is in pieces`);
  }
});

test('every folder keeps its own roof color in the image and the terminal, whatever the building types', () => {
  for (const seed of SEEDS.slice(0, 20)) {
    const p = town(seed), R = new Raster(1200, 800), cv = new Canvas(300, 240);
    drawIsoTown(R, { project: p, workers: [], effects: [], t: 1 });
    drawTown(cv, { project: p, workers: [], effects: [], t: 1 });
    const colors = new Set();
    for (let i = 0; i < R.px.length; i += 3) colors.add((R.px[i] << 16) | (R.px[i + 1] << 8) | R.px[i + 2]);
    const ds = Object.values(p.districts);
    assert.equal(new Set(ds.map(d => d.color)).size, ds.length);
    for (const d of ds) { assert.ok(colors.has(rgb(d.color)), `seed ${seed}: no ${d.name} roof`); assert.ok(cv.buf.includes(rgb(d.color)), `seed ${seed}: no ${d.name} roof in the terminal`); }
  }
});

test('a town saved before seeds keeps its buildings and gets its own look once', async () => {
  const old = emptyState();
  FILES.forEach((file, i) => apply(old, { ts: 1 + i, ev: 'PostToolUse', kind: 'write', file, sid: 'a', project: 'shop' }));
  delete old.seed; delete old.projects.shop.seed;
  const where = places(old.projects.shop);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-arcadia-seed-')), home = process.env.AGENT_ARCADIA_HOME;
  process.env.AGENT_ARCADIA_HOME = dir;
  try {
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(old));
    const { createTown } = await import('../src/server.js');
    const first = createTown().state;
    assert.equal(places(first.projects.shop), where);
    assert.ok(first.seed && first.projects.shop.seed);
    // Restarted before anything else happens, it is still the same town.
    const again = createTown().state;
    assert.equal(again.seed, first.seed);
    assert.equal(picture(again.projects.shop), picture(first.projects.shop));
    assert.equal(ensureSeeds(again, () => { throw new Error('made a second seed'); }), false);
  } finally {
    if (home === undefined) delete process.env.AGENT_ARCADIA_HOME; else process.env.AGENT_ARCADIA_HOME = home;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the browser can load the shared drawing code, and nothing else outside web/', async () => {
  const { createTown } = await import('../src/server.js');
  const t = createTown({ persist: false });
  await new Promise(r => t.server.listen(0, '127.0.0.1', r));
  const get = p => fetch(`http://127.0.0.1:${t.server.address().port}${p}`);
  try {
    // Follow every import from the page, as a browser would.
    const seen = new Set(), todo = ['/app.js'];
    while (todo.length) {
      const at = todo.pop(); if (seen.has(at)) continue; seen.add(at);
      const res = await get(at);
      assert.equal(res.status, 200, at);
      for (const m of (await res.text()).matchAll(/^import .* from '(.+)';$/gm)) { assert.match(m[1], /^\./, `${at} imports ${m[1]}`); todo.push(new URL(m[1], `http://x${at}`).pathname); }
    }
    assert.ok(seen.has('/src/gfx/iso.js'));
    for (const p of ['/src/server.js', '/src/store.js', '/package.json', '/src/%2e%2e/package.json']) assert.equal((await get(p)).status, 404, p);
  } finally { await t.close(); }
});
