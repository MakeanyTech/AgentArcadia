// Draws the 15-second clip with the town's own code, from a made-up project:
//   node docs/make-clip.mjs <folder for frames> [file.mp4]
// Frames are drawn here; docs/clip.swift adds the words and makes the video (macOS).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { apply, emptyState } from '../src/town.js';
import { drawIsoTown, isoSpot, outline } from '../src/gfx/iso.js';
import { Raster } from '../src/gfx/raster.js';
import { encodePNG } from '../src/gfx/png.js';
import { hatFor } from '../src/tui/scene.js';

const [, me, out, video, part, parts] = process.argv;
export const W = 1920, H = 1080, FPS = 30, SECS = 15;
const SEED = Number(process.env.SEED || 57), P = 'my-app', HERO = 'src/auth/reset.ts';

// ---- What happens, in seconds. The town's own rules turn it into a picture.
const steps = [];
const at = (t, ev, more = {}, sid = 'claude') => steps.push({ t, e: { ts: 1e12 + t * 1000, ev, sid, project: P, ...more } });
const go = (t, file, sid) => at(t, 'PreToolUse', { tool: 'Edit', kind: 'write', file }, sid);
const write = (t, file, lines, sid) => at(t, 'PostToolUse', { tool: 'Edit', kind: 'write', file, lines }, sid);
const early = [
  ['src/api/routes.ts', 90], ['src/ui/App.tsx', 130], ['db/schema.sql', 60], ['src/api/users.ts', 200], ['src/ui/Cart.tsx', 60], ['test/api.test.ts', 110],
  ['src/api/orders.ts', 110], ['src/ui/Button.tsx', 30], ['db/seed.sql', 25], ['src/ui/Checkout.tsx', 230], ['test/cart.test.ts', 45], ['src/api/mail.ts', 45], ['src/ui/Search.tsx', 85], ['docs/guide.md', 50], ['db/index.sql', 95], ['src/api/stock.ts', 150], ['docs/api.md', 25],
];
at(0, 'SessionStart'); at(0, 'SessionStart', {}, 'codex');
at(0, 'UserPromptSubmit', { prompt: 'build the shop' }); at(0, 'UserPromptSubmit', { prompt: 'write the tests' }, 'codex');
early.forEach(([file, lines], i) => { const t = 0.1 + i * 0.16, sid = i % 2 ? 'codex' : 'claude'; go(Math.max(0, t - 0.15), file, sid); write(t, file, lines, sid); });
go(3.1, HERO); write(3.9, HERO, 40); write(4.6, HERO, 60); write(5.3, HERO, 80);
at(5.9, 'PreToolUse', { tool: 'Bash', kind: 'run', test: true });
at(6.7, 'PostToolUseFailure', { tool: 'Bash', kind: 'run', test: true });
go(7.2, HERO); write(8.7, HERO, 40);
at(9.0, 'PreToolUse', { tool: 'Bash', kind: 'run', test: true });
at(10.0, 'PostToolUse', { tool: 'Bash', kind: 'run', test: true }); at(10.0, 'PostToolUse', { tool: 'Bash', kind: 'run', test: true }, 'codex');
at(10.9, 'Stop'); at(11.3, 'Stop', {}, 'codex');
steps.sort((a, b) => a.t - b.t);

// ---- The camera: where it looks and how close, eased between moments.
const DUSK = [9.7, 11.1];
const ease = k => { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k); };
const mix = (a, b, k) => a + (b - a) * k;

function simulate() {
  const state = emptyState(SEED), workers = {}, grow = {}, effects = [], frames = [];
  let next = 0;
  // The finished island, so the view can be planned.
  const last = emptyState(SEED); for (const { e } of steps) apply(last, structuredClone(e));
  const o = outline(last.projects[P]), hero = last.projects[P].buildings[HERO], hx = (hero.x - hero.y) * 32, hy = (hero.x + hero.y) * 16;
  const wide = { x: (o.minX + o.maxX) / 2, y: (o.minY + o.maxY) / 2, s: Math.min(W / (o.maxX - o.minX), H / (o.maxY - o.minY)) };
  const close = { x: mix(hx, 0, 0.35), y: mix(hy, 0, 0.35) + 5, s: wide.s * 1.75 };
  const shots = [[0, { ...wide, s: wide.s * 1.12 }], [2.7, wide], [4.1, close], [9.3, { ...close, s: close.s * 1.06 }], [11.2, { ...wide, y: wide.y + 10, s: wide.s * 0.97 }], [15, { ...wide, y: wide.y + 10, s: wide.s * 1.03 }]];
  for (let i = 0; i < FPS * SECS; i++) {
    const t = i / FPS;
    for (; next < steps.length && steps[next].t <= t + 1e-6; next++) {
      const { e } = steps[next], b = state.projects[P]?.buildings[e.file], had = b ? b.floors : 0;
      apply(state, structuredClone(e));
      if (e.ev === 'PostToolUse' && e.file) grow[e.file] = { t, from: had };
      if (e.ev === 'Stop') workers[e.sid].cheer = 3;
    }
    const p = state.projects[P];
    Object.values(state.sessions).forEach((s, n) => {
      const goal = isoSpot(p, s.at, n), w = workers[s.sid] ||= { x: goal[0], y: goal[1], hat: hatFor(s.sid), cheer: 0 };
      const dx = goal[0] - w.x, dy = goal[1] - w.y, d = Math.hypot(dx, dy), v = Math.min(d, (t < 3 ? 14 : 9) / FPS);
      w.moving = d > 0.02;
      if (d) { w.x += dx / d * v; w.y += dy / d * v; }
      w.cheer = Math.max(0, w.cheer - 1 / FPS); w.status = s.status;
    });
    const n = Math.max(0, shots.findLastIndex(q => q[0] <= t)), [t0, a] = shots[n], [t1, b] = shots[Math.min(n + 1, shots.length - 1)], k = t1 > t0 ? ease((t - t0) / (t1 - t0)) : 0;
    const c = { x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), s: mix(a.s, b.s, k) }, cam = { s: c.s, tx: W / 2 - c.x * c.s, ty: H * 0.47 - c.y * c.s };
    for (let q = 0; q < 24; q++) { const t0 = 10.4 + q * 0.17; if (Math.abs(t - t0) < 0.5 / FPS) effects.push({ t0, x: [0, 4, -4, 2, -2, 5, -5][q % 7] + (q % 3) - 1, y: [1, -4, 3, -1, -5, 4, -3][q % 7] + (q % 2), seed: q }); }
    frames.push({ t, cam, project: structuredClone(p), workers: structuredClone(Object.values(workers)), effects: effects.map(e => ({ ...e, age: t - e.t0 })).filter(e => e.age < 1.8),
      grow: structuredClone(grow), busy: Object.values(state.sessions).some(s => s.status === 'working' && s.at.type === 'forge'), dark: ease((t - DUSK[0]) / (DUSK[1] - DUSK[0])), hero });
  }
  return frames;
}

function picture(f) {
  const growth = b => { const g = f.grow[b.file]; return g ? mix(g.from, b.floors, 1 - (1 - Math.min(1, (f.t - g.t) / 0.45)) ** 3) : b.floors; };
  const draw = night => { const R = new Raster(W, H); drawIsoTown(R, { ...f, growth, busyForge: f.busy, night }); return R.px; };
  if (f.dark <= 0) return draw(false);
  const night = draw(true);
  if (f.dark >= 1) return night;
  const day = draw(false);
  for (let i = 0; i < day.length; i++) day[i] = mix(day[i], night[i], f.dark);
  return day;
}

if (part !== undefined) {
  const only = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null;
  simulate().forEach((f, i) => {
    if (only ? !only.includes(i) || only.indexOf(i) % parts !== Number(part) : i % parts !== Number(part)) return;
    const px = picture(f), name = path.join(out, String(i).padStart(4, '0'));
    fs.writeFileSync(`${name}.png`, encodePNG(W, H, px));
  });
} else {
  fs.mkdirSync(out, { recursive: true });
  // Where the tag of the building in question hangs, for each frame.
  fs.writeFileSync(path.join(out, 'tags.json'), JSON.stringify(simulate().map(({ cam, hero, project }) => {
    const b = project.buildings[HERO];
    return [((hero.x - hero.y) * 32) * cam.s + cam.tx, ((hero.x + hero.y) * 16 + 32) * cam.s + cam.ty, b ? 1 : 0];
  })));
  const n = 6, run = (cmd, args) => new Promise((ok, no) => spawn(cmd, args, { stdio: 'inherit' }).on('exit', c => (c ? no(new Error(`${cmd}: ${c}`)) : ok())));
  await Promise.all(Array.from({ length: n }, (_, i) => run(process.execPath, [me, out, '-', i, n])));
  if (video && video !== '-') await run('swift', ['-suppress-warnings', path.join(path.dirname(fileURLToPath(import.meta.url)), 'clip.swift'), out, video]);
}
