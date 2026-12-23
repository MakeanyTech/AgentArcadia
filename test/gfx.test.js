import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { Raster } from '../src/gfx/raster.js';
import { encodePNG } from '../src/gfx/png.js';
import { drawIsoTown, camera, isoSpot } from '../src/gfx/iso.js';
import { detectGraphics, inlineImage, imageSize } from '../src/tui/graphics.js';
import { imageOverlays, isBusy, createModel, update } from '../src/tui/app.js';
import { demoScript } from '../src/demo.js';
import { normalize } from '../src/normalize.js';
import { apply, emptyState } from '../src/town.js';
import { rgb } from '../src/tui/pixels.js';

const demo = () => demoScript('shop').reduce((st, s) => apply(st, normalize(s.raw, { rootOf: () => '/tmp/shop' })), emptyState());
const pixel = (R, x, y) => (R.px[(y * R.w + x) * 3] << 16) | (R.px[(y * R.w + x) * 3 + 1] << 8) | R.px[(y * R.w + x) * 3 + 2];

test('polygons are filled with soft edges', () => {
  const R = new Raster(20, 20);
  R.rect(5, 5, 10, 10, 0xffffff);
  assert.equal(pixel(R, 10, 10), 0xffffff);
  assert.equal(pixel(R, 2, 2), 0);
  const R2 = new Raster(20, 20);
  R2.rect(5.5, 5, 10, 10, 0xffffff);
  const edge = R2.px[(10 * 20 + 5) * 3];
  assert.ok(edge > 100 && edge < 160, `edge pixel ${edge} should be half covered`);
});

test('PNG output decodes back to the same pixels', () => {
  const R = new Raster(7, 5);
  R.gradient(0x102030, 0xa0b0c0);
  R.rect(1, 1, 3, 2, 0xff0000);
  const png = encodePNG(R.w, R.h, R.px);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const idat = png.subarray(png.indexOf('IDAT') + 4, png.indexOf('IEND') - 8);
  const raw = zlib.inflateSync(idat);
  const stride = R.w * 3, rows = [];
  for (let y = 0; y < R.h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    rows.push(f === 2 ? row.map((v, i) => (v + rows[y - 1][i]) & 255) : Uint8Array.from(row));
  }
  assert.deepEqual(Buffer.concat(rows.map(r => Buffer.from(r))), Buffer.from(R.px));
});

test('the isometric town draws every district roof and labels each district', () => {
  const p = demo().projects.shop;
  const R = new Raster(900, 600);
  const { overlays } = drawIsoTown(R, { project: p, workers: [], effects: [], t: 1 });
  const colors = new Set();
  for (let i = 0; i < R.px.length; i += 3) colors.add((R.px[i] << 16) | (R.px[i + 1] << 8) | R.px[i + 2]);
  for (const d of Object.values(p.districts)) {
    assert.ok(colors.has(rgb(d.color)), `no ${d.name} roof`);
    assert.ok(overlays.some(o => o.text.trim() === d.name), `no ${d.name} label`);
  }
});

test('the camera keeps tiles readable and the focus in view on big islands', () => {
  const p = { buildings: { a: { x: 40, y: 40 }, b: { x: -40, y: -40 } } };
  const cam = camera(p, 1000, 700, [0, 0]);
  assert.ok(64 * cam.s >= 1000 / 15 - 0.01);
});

test('workers stand next to the building they are working on', () => {
  const p = demo().projects.shop;
  const b = p.buildings['src/api/routes.ts'];
  const [x, y] = isoSpot(p, { type: 'building', file: 'src/api/routes.ts' });
  assert.ok(Math.abs(x - (b.x + 1)) < 0.2 && Math.abs(y - (b.y + 0.5)) < 0.5);
});

test('image mode is used in iTerm2 and WezTerm, but not inside tmux', () => {
  assert.equal(detectGraphics({ TERM_PROGRAM: 'iTerm.app' }), 'iterm');
  assert.equal(detectGraphics({ LC_TERMINAL: 'iTerm2' }), 'iterm');
  assert.equal(detectGraphics({ TERM_PROGRAM: 'WezTerm' }), 'iterm');
  assert.equal(detectGraphics({ TERM_PROGRAM: 'iTerm.app', TMUX: '/tmp/x' }), 'blocks');
  assert.equal(detectGraphics({ TERM_PROGRAM: 'Apple_Terminal' }), 'blocks');
  assert.equal(detectGraphics({ TERM_PROGRAM: 'Apple_Terminal', AGENT_ARCADIA_GRAPHICS: 'iterm' }), 'iterm');
});

test('images are sized to the cells they cover and capped', () => {
  assert.deepEqual(imageSize({ w: 8, h: 16, scale: 1 }, 50, 20), [400, 320]);
  const [W, H] = imageSize({ w: 8, h: 17, scale: 2 }, 200, 60);
  assert.ok(W * H <= 1.2e6 + 2000);
  const seq = inlineImage(Buffer.from('abc'), 10, 5);
  assert.match(seq, /^\x1b\]1337;File=inline=1;size=3;width=10;height=5;preserveAspectRatio=0;doNotMoveCursor=1:YWJj\x07$/);
});

test('labels land on the right cells over the image', () => {
  const town = { col: 0, row: 1, cols: 40, rows: 10, empty: false };
  const s = imageOverlays(town, [{ x: 200, y: 100, text: ' src ', kind: 'label', color: '#e5684f' }], 400, 200, 'true');
  // 400px over 40 cols = 10px per col; label centered at col 20 -> starts at 17. Row 100/20 = 5, plus the header row.
  assert.match(s, /^\x1b\[7;18H/);
  assert.match(s.replace(/\x1b\[[0-9;]*m/g, ''), /● src /);
});

test('an idle town is not busy, a working agent is', () => {
  const m = createModel();
  update(m, demo(), null);
  for (const w of Object.values(m.workers)) { w.x = w.goal[0]; w.y = w.goal[1]; w.moving = false; }
  m.effects = [];
  for (const s of Object.values(m.state.sessions)) s.status = 'done';
  assert.equal(isBusy(m), false);
  Object.values(m.state.sessions)[0].status = 'working';
  assert.equal(isBusy(m), true);
});
