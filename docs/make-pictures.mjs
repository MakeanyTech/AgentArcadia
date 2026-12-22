// Makes the README's pictures from a made-up project: node docs/make-pictures.mjs
import fs from 'node:fs';
import { normalize } from '../src/normalize.js';
import { apply, emptyState } from '../src/town.js';
import { townStyle } from '../src/style.js';
import { createModel, update, step } from '../src/tui/app.js';
import { townView } from '../src/tui/frame.js';
import { Raster } from '../src/gfx/raster.js';
import { camera, drawIsoTown, isoSpot } from '../src/gfx/iso.js';
import { encodePNG } from '../src/gfx/png.js';
import { encodeGIF } from './gif.mjs';

const NAME = 'demo-shop', CWD = `/tmp/${NAME}`;
const lines = n => 'x\n'.repeat(n);
let clock = 1.8e12;
const ev = (hook_event_name, more = {}) => ({ hook_event_name, session_id: 'demo', cwd: CWD, ts: (clock += 1000), ...more });
const read = f => ev('PreToolUse', { tool_name: 'Read', tool_input: { file_path: `${CWD}/${f}` } });
const write = (f, n) => ev('PostToolUse', { tool_name: 'Write', tool_input: { file_path: `${CWD}/${f}`, content: lines(n) }, tool_response: { type: 'create' } });
const run = () => ev('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test' } });
const passed = () => ev('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test' } });
const failed = () => ev('PostToolUseFailure', { tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1' });

// A town that has been worked on for a while.
const BEFORE = { 'src/auth/session.ts': 7, 'src/auth/user.ts': 2, 'src/api/routes.ts': 4, 'src/api/orders.ts': 22, 'src/api/cart.ts': 2, 'src/ui/App.tsx': 13, 'src/ui/Cart.tsx': 4, 'src/ui/Checkout.tsx': 1, 'db/schema.sql': 7, 'db/seed.sql': 1, 'test/orders.test.ts': 4, 'test/cart.test.ts': 1, 'README.md': 2 };
function townOf(seed, lit = true) {
  let s = emptyState(seed);
  const feed = raw => { s = apply(s, normalize(raw)); };
  feed(ev('SessionStart'));
  for (const [f, n] of Object.entries(BEFORE)) for (let i = 0; i < n; i++) feed(write(f, 45));
  if (lit) feed(passed());
  feed(ev('Stop'));
  return s;
}

function clip(file, seed) {
  const W = 800, H = 480, DELAY = 8, dt = DELAY / 100;
  let state = townOf(seed);
  const model = createModel();
  model.spot = isoSpot; model.night = false; model.current = NAME;
  update(model, state, null);
  const NEW = 'src/auth/reset.ts', FORM = 'src/ui/ResetForm.tsx';
  // [seconds, event]
  const story = [
    [0.4, ev('UserPromptSubmit', { prompt: 'add a password reset' })], [0.6, read('src/auth/session.ts')],
    [2.6, write(NEW, 150)], [3.6, write(NEW, 300)], [4.6, write(NEW, 300)], [5.6, write(NEW, 300)],
    [7.0, write(FORM, 150)], [8.0, write(FORM, 300)],
    [9.2, run()], [11.0, failed()],
    [12.0, read(NEW)], [13.4, write(NEW, 60)], [14.4, run()], [16.2, passed()], [17.0, ev('Stop')],
  ];
  let cam = null; // held still, so only the town moves
  const tall = {}, frames = [], R = new Raster(W, H), LAST = 20.4;
  const p = () => model.state.projects[NAME];
  for (const [f, b] of Object.entries(p().buildings)) tall[f] = b.floors;
  for (let t = 0; t < LAST; t += dt) {
    while (story.length && story[0][0] <= t) { const e = normalize(story.shift()[1]); state = apply(state, e); update(model, state, e); }
    model.t = t; step(model, dt);
    for (const [f, b] of Object.entries(p().buildings)) tall[f] = Math.min(b.floors, (tall[f] ?? 0) + dt * 2.5);
    cam ||= camera(state.projects[NAME], W, H, null);
    drawIsoTown(R, { ...townView(model, NAME), cam, growth: q => tall[q.file] });
    frames.push(Uint8Array.from(R.px));
  }
  const gif = encodeGIF(W, H, frames, DELAY);
  fs.writeFileSync(new URL(file, import.meta.url), gif);
  console.log(file, `${(gif.length / 1e6).toFixed(1)} MB, ${frames.length} frames`);
  return { frames, W, H };
}

// The same project as six people would see it, one for each season.
function islands(file) {
  const w = 400, h = 260, gap = 4, W = 3 * w + 2 * gap, H = 2 * h + gap, out = new Uint8Array(W * H * 3).fill(0x7f), R = new Raster(w, h);
  ['meadow', 'autumn', 'snow', 'blossom', 'desert', 'tropical'].forEach((season, n) => {
    let seed = 11, s;
    do s = townOf(++seed); while (townStyle(s.projects[NAME]).theme.name !== season);
    drawIsoTown(R, { project: s.projects[NAME], workers: [], effects: [], t: 3, night: false, focus: null });
    const x = (n % 3) * (w + gap), y = Math.floor(n / 3) * (h + gap);
    for (let r = 0; r < h; r++) out.set(R.px.subarray(r * w * 3, (r + 1) * w * 3), ((y + r) * W + x) * 3);
  });
  const png = encodePNG(W, H, out, 9);
  fs.writeFileSync(new URL(file, import.meta.url), png);
  console.log(file, `${(png.length / 1e6).toFixed(1)} MB`);
}

const made = clip('town.gif', Number(process.env.SEED) || 425);
islands('islands.png');
if (process.env.PEEK) {
  const { frames, W, H } = made, at = [0, 45, 80, 125, 150, 200, 218, 226], k = 2, w = W / k, h = H / k, sheet = new Uint8Array(w * 2 * h * 4 * 3);
  at.forEach((f, n) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * k * W + x * k) * 3, o = ((Math.floor(n / 2) * h + y) * w * 2 + (n % 2) * w + x) * 3; for (let c = 0; c < 3; c++) sheet[o + c] = frames[f][i + c]; } });
  fs.writeFileSync(process.env.PEEK, encodePNG(w * 2, h * 4, sheet));
}
