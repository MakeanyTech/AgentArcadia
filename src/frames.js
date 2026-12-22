// Renders the isometric town to PNG frames for viewers that cannot run the
// renderer themselves (the Claude desktop mod). Keeps one animated model fed by
// the server, and remembers recent moments worth a notification.
import crypto from 'node:crypto';
import { createModel, update, step, isBusy } from './tui/app.js';
import { townView, projectNames } from './tui/frame.js';
import { Raster } from './gfx/raster.js';
import { drawIsoTown, isoSpot, camera } from './gfx/iso.js';
import { encodePNG } from './gfx/png.js';
import { describe, ago } from './town.js';
import { statusLine } from './statusline.js';

const MAX_PX = 1.2e6;
const MAX_ALERTS = 20;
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
export function follow(f, p, W, H, goal, t) {
  if (!f) return { at: goal, to: goal, t, moved: t, out: null };
  f = { ...f };
  if (goal && !f.to) f.at = f.to = goal;
  else if (goal) {
    const c = camera(p, W, H, f.to), x = (goal[0] - goal[1]) * 32 * c.s + c.tx, y = (goal[0] + goal[1]) * 16 * c.s + c.ty;
    const inside = c.fits || (x > W * EDGE && x < W * (1 - EDGE) && y > H * EDGE && y < H * (1 - EDGE));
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

export function createViewer(initial) {
  const model = createModel();
  model.spot = isoSpot;
  update(model, initial, null);
  let last = performance.now(), seq = 0;
  const alerts = [];
  let raster = null;
  const cache = new Map(); // project+size → { id, png }
  const cams = new Map(); // project+size → where the view is

  function feed(state, event) {
    update(model, state, event);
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

  // One frame plus everything a pane shows beside it.
  function frame({ w, h, project, since, after } = {}) {
    advance();
    const state = model.state;
    const names = projectNames(state);
    const name = project && state.projects[project] ? project : model.current;
    const p = name ? state.projects[name] : null;
    const [W, H] = fitSize(w, h);
    if (!raster || raster.w !== W || raster.h !== H) raster = new Raster(W, H);
    let cam = camera(p, W, H, null), gliding = false;
    if (p && !cam.fits) {
      const spot = `${name}|${W}x${H}`, had = cams.get(spot);
      const f = follow(had, p, W, H, workSpot(model, name) || (had ? null : lastBuilt(p)), model.t);
      if (!had && cams.size > 50) cams.clear();
      cams.set(spot, f);
      cam = camera(p, W, H, f.at);
      gliding = f.at !== f.to;
    }
    const { overlays } = drawIsoTown(raster, { ...townView(model, name), cam });
    const id = crypto.createHash('sha1').update(raster.px).digest('hex').slice(0, 16);
    const key = `${name}|${W}x${H}`;
    let png = null;
    if (id !== since) {
      const hit = cache.get(key);
      png = hit && hit.id === id ? hit.png : encodePNG(W, H, raster.px).toString('base64');
      cache.set(key, { id, png });
    }
    const prevBusy = model.current;
    model.current = name;
    const busy = gliding || (name ? isBusy(model) : false);
    model.current = prevBusy;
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
      id, png, w: W, h: H, busy,
      project: name, projects: names,
      stats, agents,
      districts: p ? Object.values(p.districts).map(d => ({ name: d.name, color: d.color })) : [],
      needsYou: overlays.some(o => o.kind === 'alert'),
      feed: state.feed.filter(f => f.project === name).slice(-6).reverse().map(f => ({ text: f.text, kind: f.kind, ago: ago(f.ts, now) })),
      status: name ? statusLine(state, { project: name }, { plain: true }) : '🏝 Agent Town · no islands yet',
      alerts: alerts.filter(a => a.seq > (Number(after) || 0)),
      seq,
    };
  }

  return { feed, frame, model };
}
