// The interactive terminal town: follows the live stream and animates it.
import { port } from '../paths.js';
import { ping, subscribe } from '../client.js';
import { composeFrame, projectNames } from './frame.js';
import { serialize, serializeRange, serializeRuns, Screen, Grid, colorMode } from './screen.js';
import { standSpot, hatFor } from './scene.js';
import { emptyMessage } from './frame.js';
import { rgb } from './pixels.js';
import { detectGraphics, queryCellSize, inlineImage, imageSize } from './graphics.js';
import { Raster } from '../gfx/raster.js';
import { drawIsoTown, isoSpot } from '../gfx/iso.js';
import { encodePNG } from '../gfx/png.js';
import { plazaOf } from '../style.js';

const isNight = () => { const h = new Date().getHours(); return h >= 19 || h < 7; };

export function createModel() {
  return { state: { projects: {}, sessions: {}, feed: [] }, current: null, picked: false, workers: {}, effects: [], live: false, t: 0, night: isNight(), bell: true };
}

// Applies a new town state to the model: moves workers, adds fireworks,
// and reports whether any agent just started waiting for the user.
export function update(model, next, event) {
  const prev = model.state;
  model.state = next;
  const seen = new Set(), count = {};
  for (const s of Object.values(next.sessions)) {
    seen.add(s.sid);
    const p = next.projects[s.project];
    const idx = (count[s.project] = (count[s.project] || 0) + 1) - 1;
    const goal = (model.spot || standSpot)(p, s.at, idx);
    const w = model.workers[s.sid] ||= { x: goal[0], y: goal[1], hat: hatFor(s.sid), cheer: 0, moving: false };
    Object.assign(w, { goal, status: s.status, project: s.project, last: s.last });
  }
  for (const sid of Object.keys(model.workers)) if (!seen.has(sid)) delete model.workers[sid];
  let asked = false;
  if (event) {
    if (event.ev === 'Stop' && next.projects[event.project]) {
      const p = next.projects[event.project], s = prev.sessions[event.sid];
      const last = s && s.touched && s.touched.length ? p.buildings[s.touched[s.touched.length - 1]] : null;
      const [cx, cy] = last ? [last.x + 0.5, last.y - 0.5] : [plazaOf(p).home[0] + 0.5, plazaOf(p).home[1] - 0.5];
      [0, 0.3, 0.6].forEach((d, i) => model.effects.push({ t0: model.t + d, project: event.project, x: cx + (i - 1) * 1.2, y: cy - 1 - (i % 2) * 0.6, seed: i }));
      const w = model.workers[event.sid]; if (w) w.cheer = 2.5;
    }
    if (event.ev === 'Notification' && (event.ntype === 'permission_prompt' || event.ntype === 'elicitation_dialog')) asked = true;
    if (!model.picked && event.project && next.projects[event.project]) model.current = event.project;
  }
  if (!model.current || !next.projects[model.current]) model.current = projectNames(next)[0] || null;
  return { asked };
}

export function step(model, dt) {
  for (const w of Object.values(model.workers)) {
    const dx = w.goal[0] - w.x, dy = w.goal[1] - w.y, d = Math.hypot(dx, dy), v = 3.5 * dt;
    w.moving = d > 0.02;
    if (d <= v) { w.x = w.goal[0]; w.y = w.goal[1]; } else { w.x += (dx / d) * v; w.y += (dy / d) * v; }
    if (w.cheer > 0) w.cheer -= dt;
  }
  model.effects = model.effects.filter(e => model.t - e.t0 < 1.7);
}

export function switchProject(model, dir) {
  const names = projectNames(model.state);
  if (!names.length) return;
  const i = Math.max(0, names.indexOf(model.current));
  model.current = names[(i + dir + names.length) % names.length];
  model.picked = true;
}

// Is anything on the current island moving? Idle towns redraw less often.
export function isBusy(model) {
  const p = model.state.projects[model.current];
  if (model.effects.some(e => e.project === model.current)) return true;
  if (Object.values(model.workers).some(w => w.project === model.current && (w.moving || w.cheer > 0 || w.status === 'needs-you'))) return true;
  if (p && (p.forgeFire || Object.values(p.buildings).some(b => b.fire))) return true;
  return Object.values(model.state.sessions).some(s => s.project === model.current && s.status === 'working');
}

// Text drawn on top of the town image: district labels, "needs you", the empty-town note.
export function imageOverlays(town, overlays, W, H, mode) {
  const g = new Grid(town.cols, town.rows);
  const cw = W / town.cols, ch = H / town.rows;
  for (const o of overlays) {
    const row = Math.floor(o.y / ch);
    if (row < 0 || row >= town.rows) continue;
    const len = [...o.text].length + (o.kind === 'label' ? 1 : 0);
    let col = Math.round(o.x / cw - (o.kind === 'label' ? len / 2 : 0));
    if (col + len <= 0 || col >= town.cols) continue;
    col = Math.max(0, Math.min(town.cols - len, col));
    if (o.kind === 'label') {
      g.put(col, row, '●', rgb(o.color), rgb('#f6f1e4'));
      g.text(col + 1, row, o.text, { fg: rgb('#1d2b22'), bg: rgb('#f6f1e4') });
    } else {
      g.text(col, row, o.text, { fg: rgb('#ffffff'), bg: rgb('#e5484d'), bold: 1 });
    }
  }
  if (town.empty) emptyMessage(g, 0, 0, town.cols, town.rows);
  return serializeRuns(g, mode, town.row, town.col);
}

export async function runTui({ graphics } = {}) {
  const out = process.stdout, inp = process.stdin;
  if (!out.isTTY || !inp.isTTY) { console.error('agent-arcadia tui needs an interactive terminal.'); process.exit(1); }

  // If no town is running yet, run one inside this window.
  let ownTown = null;
  if (!(await ping())) {
    const { createTown } = await import('../server.js');
    ownTown = createTown();
    try {
      await new Promise((res, rej) => { ownTown.server.once('error', rej); ownTown.server.listen(port(), '127.0.0.1', res); });
    } catch (err) { console.error(`Could not start the town: ${err.message}`); process.exit(1); }
  }

  const model = createModel();
  const mode = colorMode();
  const screen = new Screen(out);
  const gfx = graphics || detectGraphics();
  model.spot = gfx === 'iterm' ? isoSpot : standSpot;
  let last = performance.now(), titleCount = -1;

  inp.setRawMode(true);
  inp.resume();
  const cell = gfx === 'iterm' ? await queryCellSize(inp, out) : null;

  out.write('\x1b[?1049h\x1b[?25l\x1b[2J');
  const unsubscribe = subscribe(({ state, event }) => {
    const { asked } = update(model, state, event);
    if (asked && model.bell) out.write('\x07');
  }, live => { model.live = live; });

  // Image mode state.
  let raster = null, lastPx = null, lastOv = '', lastImageAt = 0, forceImage = true;

  const drawImageFrame = (cols, rows) => {
    const g = composeFrame(model, cols, rows, Date.now(), { image: true });
    const town = g.town;
    // Header, panel and footer, as text pieces outside the image.
    const segs = [{ key: 'h', row: 0, col: 0, str: serializeRange(g, mode, 0) }, { key: 'f', row: rows - 1, col: 0, str: serializeRange(g, mode, rows - 1) }];
    for (let r = 1; r < rows - 1; r++) {
      if (r <= town.rows) { if (town.side) segs.push({ key: `p${r}`, row: r, col: town.cols, str: serializeRange(g, mode, r, town.cols, cols) }); }
      else segs.push({ key: `b${r}`, row: r, col: 0, str: serializeRange(g, mode, r) });
    }
    let s = screen.diffSegments(segs);
    const now = performance.now();
    if (forceImage || now - lastImageAt >= (isBusy(model) ? 140 : 500)) {
      const [W, H] = imageSize(cell, town.cols, town.rows);
      if (!raster || raster.w !== W || raster.h !== H) { raster = new Raster(W, H); lastPx = null; }
      const { overlays } = drawIsoTown(raster, town.view);
      const ov = imageOverlays(town, overlays, W, H, mode);
      const px = Buffer.from(raster.px.buffer, raster.px.byteOffset, raster.px.byteLength);
      if (forceImage || !lastPx || !px.equals(lastPx) || ov !== lastOv) {
        lastPx = Buffer.from(px);
        lastOv = ov;
        s += `\x1b[${town.row + 1};${town.col + 1}H` + inlineImage(encodePNG(W, H, raster.px), town.cols, town.rows) + ov;
      }
      lastImageAt = now;
      forceImage = false;
    }
    if (s) out.write(`\x1b[?2026h${s}\x1b[?2026l`);
  };

  const frame = () => {
    const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    model.t = now / 1000;
    model.night = isNight();
    step(model, dt);
    const cols = out.columns || 80, rows = out.rows || 24;
    if (gfx === 'iterm') drawImageFrame(cols, rows);
    else screen.draw(serialize(composeFrame(model, cols, rows), mode));
    const asking = Object.values(model.state.sessions).filter(s => s.status === 'needs-you').length;
    if (asking !== titleCount) { titleCount = asking; out.write(`\x1b]0;${asking ? `(${asking}) ` : ''}Agent Arcadia\x07`); }
  };
  const timer = setInterval(frame, 100);
  out.on('resize', () => { screen.reset(); forceImage = true; });

  let quitting = false;
  const quit = async () => {
    if (quitting) return;
    quitting = true;
    clearInterval(timer);
    unsubscribe();
    out.write('\x1b[0m\x1b[?25h\x1b[?1049l\x1b]0;\x07');
    try { inp.setRawMode(false); } catch {}
    if (ownTown) await ownTown.close();
    process.exit(0);
  };
  inp.on('data', buf => {
    const k = buf.toString();
    const before = model.current;
    if (k === 'q' || k === 'Q' || k === '\x03' || k === '\x1b') quit();
    else if (k === '\x1b[C' || k === '\t' || k === 'l') switchProject(model, 1);
    else if (k === '\x1b[D' || k === '\x1b[Z' || k === 'h') switchProject(model, -1);
    else if (k === 'b') model.bell = !model.bell;
    if (model.current !== before) forceImage = true;
  });
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  process.on('uncaughtException', err => { out.write('\x1b[0m\x1b[?25h\x1b[?1049l'); console.error(err); process.exit(1); });
  frame();
}
