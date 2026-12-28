// Renders the isometric town to PNG frames for viewers that cannot run the
// renderer themselves (the Claude desktop mod). Keeps one animated model fed by
// the server, and remembers recent moments worth a notification.
import crypto from 'node:crypto';
import { createModel, update, step } from './tui/app.js';
import { townView, projectNames, emptyMessage } from './tui/frame.js';
import { Grid, DEFAULT } from './tui/screen.js';
import { Raster } from './gfx/raster.js';
import { SvgRaster } from './gfx/svg.js';
import { drawIsoTown, isoSpot, camera } from './gfx/iso.js';
import { CELL_W, CELL_H, fitCells } from './gfx/cells.js';
import { encodePNG } from './gfx/png.js';
import { describe, ago } from './town.js';
import { statusLine } from './statusline.js';

const MAX_PX = 1.2e6;
const MAX_ALERTS = 20;
const ACTIVE = 1000, QUIET = 10_000; // see freshFor
const PLAIN = 2.5, CLOSER = 4; // pixels; a drawing without details larger than this looks bare
const isNight = () => { const h = new Date().getHours(); return h >= 19 || h < 7; };
const base = f => String(f || '').split('/').pop();

// What a notification should say for an event, if anything.
export function alertFor(event, state) {
  if (!event) return null;
  if (event.ev === 'Stop') {
    const s = state.sessions[event.sid];
    return { kind: 'done', project: event.project, text: `🎆 ${event.project}: agent finished${s && s.task ? ` · ${s.task}` : ''}` };
  }
  if (event.ev === 'Notification' && (event.ntype === 'permission_prompt' || event.ntype === 'elicitation_dialog')) {
    return { kind: 'needs-you', project: event.project, text: `👋 ${event.project}: an agent needs you` };
  }
  if (event.ev === 'PostToolUseFailure' && event.test) {
    return { kind: 'fire', project: event.project, text: `🔥 ${event.project}: tests failed${event.file ? ` near ${base(event.file)}` : ''}` };
  }
  return null;
}

export function fitSize(w, h) {
  w = Math.max(64, Math.min(4096, Math.round(Number(w) || 800)));
  h = Math.max(48, Math.min(4096, Math.round(Number(h) || 500)));
  const k = Math.min(1, Math.sqrt(MAX_PX / (w * h)));
  return [Math.max(64, Math.floor(w * k)), Math.max(48, Math.floor(h * k))];
}

// Keeps the view on the work without swinging about. It moves only once the
// agent has been near or past the edge for a moment, so a short trip to the
// forge or library leaves it alone, and then it glides. `f` is what the last
// call returned; `goal` is a tile, or null to stay put; `t` is in seconds.
const EDGE = 0.2, SETTLE = 1.5, REST = 4;
export function follow(f, p, W, H, goal, t, least = 0) {
  if (!f) return { at: goal, to: goal, t, moved: t, out: null };
  f = { ...f };
  if (goal && !f.to) f.at = f.to = goal;
  else if (goal) {
    const c = camera(p, W, H, f.to, least), x = (goal[0] - goal[1]) * 32 * c.s + c.tx, y = (goal[0] + goal[1]) * 16 * c.s + c.ty;
    // At the edge of the land its spot can be near the edge of the view for good.
    const there = goal[0] === f.to[0] && goal[1] === f.to[1];
    const inside = c.fits || there || (x > W * EDGE && x < W * (1 - EDGE) && y > H * EDGE && y < H * (1 - EDGE));
    if (inside) f.out = null;
    else {
      f.out ??= t;
      if (t - f.out >= SETTLE && t - f.moved >= REST) { f.to = goal; f.moved = t; f.out = null; }
    }
  }
  if (f.at !== f.to) {
    const k = 1 - Math.exp(-4 * Math.max(0, t - f.t)), [ax, ay] = f.at, [bx, by] = f.to;
    f.at = Math.hypot(bx - ax, by - ay) * (1 - k) < 0.1 ? f.to : [ax + (bx - ax) * k, ay + (by - ay) * k];
  }
  f.t = t;
  return f;
}

// Where the work is: the latest agent still at it, or null to stay put.
function workSpot(model, name) {
  const w = Object.values(model.workers).filter(q => q.project === name && q.status !== 'done' && q.status !== 'idle')
    .sort((a, b) => (b.last || 0) - (a.last || 0))[0];
  return w ? w.goal : null;
}
const lastBuilt = p => {
  const b = Object.values(p.buildings).reduce((a, q) => (!a || q.touched > a.touched ? q : a), null);
  return b ? [b.x + 0.5, b.y + 0.5] : null;
};

// The drawing as text cells, for terminals that cannot show pictures, with
// words on top. Three numbers per cell: character, text color, background.
const NO_COLOR = 0x01000000;
const narrow = ch => { const c = ch.codePointAt(0); return (c >= 0x20 && c < 0x7f) || (c > 0xa0 && c < 0x180 && c !== 0xad) ? c : 0xb7; };
const LEAST = 0.28; // a tile is then about 4 cells wide
function toCells(raster, overlays, cols, rows, empty) {
  const words = fitCells(raster.px, cols, rows), g = new Grid(cols, rows);
  for (const c of g.ch.keys()) g.ch[c] = '';
  for (const o of overlays) if (o.kind === 'alert') {
    const row = Math.floor(o.y / CELL_H), col = Math.max(0, Math.min(cols - o.text.length, Math.round(o.x / CELL_W - o.text.length / 2)));
    if (row >= 0 && row < rows) g.text(col, row, o.text, { fg: 0xffffff, bg: 0xe5484d });
  }
  if (empty) emptyMessage(g, 0, 0, cols, rows);
  const color = c => (c === DEFAULT ? NO_COLOR : c);
  g.ch.forEach((ch, c) => { if (ch) { words[c * 3] = narrow(ch); words[c * 3 + 1] = color(g.fg[c]); words[c * 3 + 2] = color(g.bg[c]); } });
  const out = Buffer.alloc(words.length * 4);
  words.forEach((w, k) => out.writeUInt32LE(w, k * 4));
  return out;
}

const hashOf = data => crypto.createHash('sha1').update(data).digest('hex').slice(0, 16);
const between = (v, lo, hi, or) => Math.max(lo, Math.min(hi, Math.round(Number(v) || or)));

// `blocks` makes a viewer that draws text cells in place of pictures, and `svg`
// one that makes vector drawings, which often have a long way to go.
export function createViewer(initial, { blocks = false, svg = false } = {}) {
  const MOVING = blocks ? 400 : svg ? 1000 : 200; // ms; blocks cost more to draw and show less
  const LIVELY = svg ? 3000 : ACTIVE;
  const model = createModel();
  model.spot = isoSpot;
  update(model, initial, null);
  let last = performance.now(), seq = 0;
  const alerts = [];
  let raster = null;
  const cache = new Map(); // project+size → the last drawing, shared by everyone who asks
  const changes = new Map(); // project → how many events it has had
  const close = new Map(); // project+size → how close a big island is shown, for drawings
  const cams = new Map(); // project+size → where the view is

  function feed(state, event) {
    update(model, state, event);
    if (event) changes.set(event.project, (changes.get(event.project) || 0) + 1);
    const a = alertFor(event, state);
    if (a) { alerts.push({ seq: ++seq, ts: Date.now(), ...a }); if (alerts.length > MAX_ALERTS) alerts.shift(); }
  }

  function advance() {
    const now = performance.now();
    step(model, Math.min(0.25, (now - last) / 1000));
    last = now;
    model.t = now / 1000;
    model.night = isNight();
  }

  // How soon a drawing gets old, in ms. Drawing is nearly all the town costs,
  // so it is quick only while something moves, and rare on a quiet island.
  function freshFor(name) {
    const p = model.state.projects[name], sessions = Object.values(model.state.sessions).filter(s => s.project === name);
    if (model.effects.some(e => e.project === name) || Object.values(model.workers).some(w => w.project === name && (w.moving || w.cheer > 0))) return MOVING;
    if (sessions.some(s => s.status === 'working' || s.status === 'needs-you')) return LIVELY;
    return p && (p.forgeFire || Object.values(p.buildings).some(b => b.fire)) ? LIVELY : QUIET;
  }

  // Draws the island into `raster` and says what goes on top of it.
  function draw(name, p, W, H, least = 0) {
    if (!raster || raster.w !== W || raster.h !== H) raster = svg ? new SvgRaster(W, H) : new Raster(W, H);
    let cam = camera(p, W, H, null, least), gliding = false;
    if (p && !cam.fits) {
      const spot = `${name}|${W}x${H}`, had = cams.get(spot);
      const f = follow(had, p, W, H, workSpot(model, name) || (had ? null : lastBuilt(p)), model.t, least);
      if (!had && cams.size > 50) cams.clear();
      cams.set(spot, f);
      cam = camera(p, W, H, f.at, least);
      gliding = f.at !== f.to;
    }
    return { gliding, ...drawIsoTown(raster, { ...townView(model, name), cam }) };
  }

  function cellPicture(name, p, { cols, rows }) {
    cols = between(cols, 20, 200, 60); rows = between(rows, 6, 80, 20);
    const { overlays, gliding } = draw(name, p, cols * CELL_W, rows * CELL_H, LEAST);
    const cells = toCells(raster, overlays, cols, rows, !name);
    return { id: hashOf(cells), cells: cells.toString('base64'), cols, rows, gliding };
  }

  function picture(name, p, { w, h }) {
    const [W, H] = fitSize(w, h), { gliding } = draw(name, p, W, H);
    return { id: hashOf(raster.px), png: encodePNG(W, H, raster.px).toString('base64'), w: W, h: H, gliding };
  }

  // An island too big to be drawn whole with its windows is shown close up,
  // around the work. It stays that close, so the view does not go in and out.
  function drawing(name, p, { w, h }) {
    const [W, H] = fitSize(w, h), spot = `${name}|${W}x${H}`;
    let gliding, text, least;
    for (;;) {
      const had = close.get(spot) || { steps: 0 };
      ({ gliding } = draw(name, p, W, H, had.scale));
      ({ text, least } = raster.fit());
      if (least <= PLAIN || !p || had.steps >= CLOSER) break;
      close.set(spot, { steps: had.steps + 1, scale: raster.s * 1.2 });
    }
    return { id: hashOf(text), svg: text, w: W, h: H, gliding };
  }

  // One frame plus everything a pane shows beside it.
  // `pic: false` leaves the drawing out, for a pane nobody has open.
  function frame({ project, after, since, pic = true, ...size } = {}) {
    advance();
    const state = model.state;
    const names = projectNames(state);
    const name = project && state.projects[project] ? project : model.current;
    const p = name ? state.projects[name] : null;
    let gliding = false, drawn = {}, fresh = freshFor(name);
    if (pic) {
      const key = JSON.stringify([name, size]), change = changes.get(name) || 0;
      let hit = cache.get(key);
      const old = !hit || hit.change !== change || model.t * 1000 - hit.at >= (hit.gliding ? MOVING : Math.min(fresh, hit.fresh));
      if (old) {
        if (!hit && cache.size > 50) cache.clear();
        hit = { ...(blocks ? cellPicture : svg ? drawing : picture)(name, p, size), change, fresh, at: model.t * 1000 };
        cache.set(key, hit);
      }
      const { change: _, fresh: __, at: ___, ...rest } = hit;
      ({ gliding, ...drawn } = rest);
      if (drawn.id === since) drawn[blocks ? 'cells' : svg ? 'svg' : 'png'] = null;
    }
    const busy = gliding || fresh === MOVING;
    const now = Date.now();
    const agents = Object.values(state.sessions)
      .filter(s => s.project === name)
      .sort((a, b) => (b.last || 0) - (a.last || 0))
      .map(s => ({ sid: s.sid.slice(0, 6), status: s.status, doing: describe(s), task: s.task || '', ago: ago(s.last || now, now) }));
    const stats = p ? {
      buildings: Object.keys(p.buildings).length,
      lit: Object.values(p.buildings).filter(b => b.lit).length,
      fires: Object.values(p.buildings).filter(b => b.fire).length + (p.forgeFire ? 1 : 0),
      runs: p.stats.runs, greens: p.stats.greens,
    } : null;
    return {
      ...drawn, busy,
      project: name, projects: names,
      stats, agents,
      districts: p ? Object.values(p.districts).map(d => ({ name: d.name, color: d.color })) : [],
      needsYou: Object.values(state.sessions).some(s => s.project === name && s.status === 'needs-you'),
      feed: state.feed.filter(f => f.project === name).slice(-6).reverse().map(f => ({ text: f.text, kind: f.kind, ago: ago(f.ts, now) })),
      status: name ? statusLine(state, { project: name }, { plain: true }) : '🏝 Agent Arcadia · no islands yet',
      alerts: alerts.filter(a => a.seq > (Number(after) || 0)),
      seq,
    };
  }

  return { feed, frame, model };
}
