// The page: live data, sidebar, camera and pointer. The town itself is drawn by
// src/gfx/iso.js, the same code that draws the desktop pane and iTerm2 images.
import { CanvasRaster } from './canvas.js';
import { bounds, drawIsoTown, isoSpot } from './src/gfx/iso.js';
import { plazaOf } from './src/style.js';
import { apply, COUNTS, STAGES, stagesOf } from './src/town.js';
import { plan } from './src/replay.js';
import { rgb, strHash } from './src/tui/pixels.js';

const cv = document.getElementById('cv'), x = cv.getContext('2d');
const $ = id => document.getElementById(id);
const HATS = ['#ffcc4d', '#ff8a6b', '#8fe3d6', '#c9a6ff', '#9fd17a', '#ffd6e0', '#7fc8ff'].map(rgb);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

let live = { projects: {}, sessions: {}, feed: [] }; // the town as it is
let state = live; // the town as drawn: the live one, except during a replay
let play = null; // the replay on screen
let current = new URLSearchParams(location.search).get('island'), picked = !!current; // ?island=name opens on it
let t = performance.now() / 1000, last = performance.now();
let W = 0, H = 0, dpr = 1;
let cam = { x: 0, y: 0, s: 1 }, camGoal = null, userCam = false;
const workers = {};
const effects = [];
const puffs = {};

const iso = (gx, gy) => [(gx - gy) * 32, (gx + gy) * 16];
const L = (a, b, p) => a + (b - a) * p;
const R = new CanvasRaster(x);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const base = f => String(f).split('/').pop();
const night = () => { const h = new Date().getHours(); return h >= 19 || h < 7; };

/* ---------- town geometry ---------- */
function fitCam(p) {
  const b = bounds(p);
  const pts = [iso(b.x0, b.y0), iso(b.x1, b.y0), iso(b.x1, b.y1), iso(b.x0, b.y1)];
  const minX = Math.min(...pts.map(q => q[0])), maxX = Math.max(...pts.map(q => q[0]));
  const minY = Math.min(...pts.map(q => q[1])) - 140, maxY = Math.max(...pts.map(q => q[1])) + 30;
  const s = Math.min(1.6, Math.min((W - 60) / (maxX - minX), (H - 60) / (maxY - minY)));
  return { s, x: W / 2 - ((minX + maxX) / 2) * s, y: H / 2 - ((minY + maxY) / 2) * s };
}

/* ---------- drawing ---------- */
// How many floors to draw while a building is still going up.
function growth(b) {
  const pf = puffs[current + '|' + b.file];
  return pf ? L(pf.from, b.floors, reduce ? 1 : Math.min(1, (t - pf.t) / .6)) : b.floors;
}
function draw() {
  const p = state.projects[current];
  for (let i = effects.length - 1; i >= 0; i--) if (t - effects[i].t > 1.8) effects.splice(i, 1);
  const { overlays } = drawIsoTown(R, {
    project: p, t, night: night(), growth, cam: { s: cam.s, tx: cam.x, ty: cam.y },
    workers: Object.values(workers).filter(w => w.project === current),
    effects: effects.filter(e => e.project === current).map(e => ({ x: e.x, y: e.y, age: t - e.t })),
    busyForge: Object.values(state.sessions).some(s => s.project === current && s.at && s.at.type === 'forge' && s.status === 'working'),
  });
  R.setTransform(1, 0, 0);
  x.font = '700 12px system-ui'; x.textAlign = 'center';
  for (const o of overlays) {
    if (o.kind !== 'label') continue;
    const name = o.text.trim(), w = x.measureText(name).width + 24;
    R.rrect(o.x - w / 2, o.y, w, 20, 10, 0xffffff, .9);
    R.circle(o.x - w / 2 + 10, o.y + 10, 3.5, rgb(o.color));
    x.fillStyle = '#2a3a2a'; x.fillText(name, o.x + 5, o.y + 14);
  }
}

/* ---------- workers and effects ---------- */
function syncWorkers() {
  const seen = new Set();
  const byProject = {};
  for (const s of Object.values(state.sessions)) {
    seen.add(s.sid);
    const idx = (byProject[s.project] = (byProject[s.project] || 0) + 1) - 1;
    const p = state.projects[s.project]; if (!p) continue;
    const goal = isoSpot(p, s.at, idx);
    const w = workers[s.sid] ||= { x: goal[0], y: goal[1], hat: HATS[strHash(s.sid) % HATS.length], cheer: 0 };
    Object.assign(w, { goal, status: s.status, project: s.project });
  }
  for (const sid of Object.keys(workers)) if (!seen.has(sid)) delete workers[sid];
}
function step(dt) {
  for (const w of Object.values(workers)) {
    const dx = w.goal[0] - w.x, dy = w.goal[1] - w.y, d = Math.hypot(dx, dy), v = (play ? 11 : 4) * dt;
    w.moving = d > .02;
    if (d <= v || reduce) { w.x = w.goal[0]; w.y = w.goal[1]; } else { w.x += dx / d * v; w.y += dy / d * v; }
    if (w.cheer > 0) w.cheer -= dt;
  }
  if (camGoal && !userCam) { const k = reduce ? 1 : Math.min(1, dt * 4); cam.x = L(cam.x, camGoal.x, k); cam.y = L(cam.y, camGoal.y, k); cam.s = L(cam.s, camGoal.s, k); }
}
function onEvent(e, prevState) {
  if (!e) return;
  const p = state.projects[e.project];
  const built = e.ev === 'PostToolUse' && e.kind === 'write' && e.file ? [e.file] : (e.files || []).map(c => c.file);
  for (const file of built) {
    if (!p || !p.buildings[file]) continue;
    const before = prevState.projects[e.project] && prevState.projects[e.project].buildings[file];
    // Carry on from the height on screen, when it was still going up.
    puffs[e.project + '|' + file] = { t, from: before ? (play ? before.drawn : before.floors) : 0 };
  }
  if (e.ev === 'Stop' && p) {
    const w = workers[e.sid]; if (w) w.cheer = 2.5;
    const s = prevState.sessions[e.sid];
    const f = s && s.touched && s.touched.length ? p.buildings[s.touched[s.touched.length - 1]] : null;
    const [cx, cy] = f ? [f.x + .5, f.y - .5] : [plazaOf(p).home[0] + .5, plazaOf(p).home[1] - .5];
    [0, .35, .7].forEach((d, i) => effects.push({ t: t + d, project: e.project, x: cx + (i - 1) * 1.2, y: cy - 1 - (i % 2) * .6 }));
  }
}
function tellPerson(e) {
  if (e && e.ev === 'Notification' && (e.ntype === 'permission_prompt' || e.ntype === 'elicitation_dialog')) {
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      const s = live.sessions[e.sid];
      try { new Notification(`${e.project} needs you`, { body: s && s.task ? s.task : 'Your agent is waiting for an answer.' }); } catch {}
    }
  }
}

/* ---------- sidebar ---------- */
const ago = ts => { const s = Math.max(0, Math.round((Date.now() - ts) / 1000)); return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`; };
function where(s) {
  const a = s.at || {};
  if (s.status === 'needs-you') return 'waiting for you';
  if (s.status === 'done') return 'done, back home';
  if (s.status === 'error') return 'stopped with an error';
  if (a.type === 'library') return 'reading at the library';
  if (a.type === 'forge') return 'running commands at the forge';
  if (a.type === 'building') return `building ${base(a.file)}`;
  return s.status === 'working' ? 'thinking at home' : 'at home';
}
function renderSide() {
  const names = Object.values(live.projects).sort((a, b) => b.updated - a.updated).map(p => p.name);
  if (names.length && !live.projects[current]) { current = names[0]; picked = false; }
  $('tabs').innerHTML = names.map(n => `<button data-p="${esc(n)}" aria-pressed="${n === current}">${esc(n)}</button>`).join('');
  const p = live.projects[current];
  const st = p ? p.stats : { runs: 0, edits: 0, fires: 0, greens: 0 };
  const nb = p ? Object.keys(p.buildings).length : 0;
  $('stats').innerHTML = [[nb, 'buildings'], [st.runs, 'runs'], [st.greens, 'green tests'], [st.fires, 'fires']].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('');
  const ss = Object.values(live.sessions).sort((a, b) => b.last - a.last);
  $('sessions').innerHTML = ss.length ? ss.map(s => `<li><span class="dot ${esc(s.status)}"></span><span class="task">${esc(s.project)} · ${esc(s.task || 'new session')}</span><span class="where">${esc(where(s))} · ${ago(s.last)}</span></li>`).join('') : '<li class="none">No agents running right now.</li>';
  const fd = live.feed.slice().reverse().filter(f => !current || f.project === current).slice(0, 30);
  $('feed').innerHTML = fd.length ? fd.map(f => `<li class="${esc(f.kind)}"><time>${ago(f.ts)}</time><span>${esc(f.text)}</span></li>`).join('') : '<li class="none">Nothing yet.</li>';
  const asking = ss.filter(s => s.status === 'needs-you');
  $('ask').hidden = asking.length === 0;
  if (asking.length) $('ask').textContent = asking.length === 1 ? `${asking[0].project} needs you${asking[0].task ? `: ${asking[0].task}` : ''}` : `${asking.length} agents need you`;
  document.title = asking.length ? `(${asking.length}) Agent Arcadia` : 'Agent Arcadia';
  $('empty').hidden = names.length > 0;
}
$('tabs').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-p]'); if (!b) return;
  if (b.dataset.p === current) return;
  sawIt(); endReplay(); hideAway();
  current = b.dataset.p; picked = true; userCam = false; camGoal = fitCam(live.projects[current]); renderSide();
  lookBack();
});

/* ---------- data ---------- */
function setState(next, e) {
  const prevState = live;
  live = next;
  tellPerson(e);
  if (!play) {
    state = live;
    syncWorkers();
    onEvent(e, prevState);
    if (!picked && e && e.project && e.project !== current) { sawIt(); hideAway(); current = e.project; lookBack(); }
  }
  renderSide();
  if (!userCam) camGoal = fitCam(live.projects[current]);
  if (!lookedBack) { lookedBack = true; lookBack(asked); asked = null; }
}

/* ---------- while you were away ---------- */
const GAP_MS = 3 * 60 * 1000; // a shorter look elsewhere needs no replay
let lookedBack = false, checking = false, asked = new URLSearchParams(location.search).get('replay');
if (asked) { const u = new URL(location.href); u.searchParams.delete('replay'); history.replaceState(null, '', u); }

// Notes that the person has the island in front of them as it is now.
function sawIt() {
  if (document.hidden || play || checking || !lookedBack || !live.projects[current]) return;
  navigator.sendBeacon(`/api/seen?project=${encodeURIComponent(current)}`);
}
// Plays what happened since the island was last in front of them, if anything.
// `since` is 'prompt' when they asked for what happened since their last prompt.
async function lookBack(since) {
  if (document.hidden) { lookedBack = false; return; } // once the page is looked at
  if (play || checking || !live.projects[current]) return;
  checking = true;
  const name = current;
  let r = null;
  try { r = await (await fetch(`/api/replay?project=${encodeURIComponent(name)}${since ? '&since=prompt' : ''}`)).json(); } catch {}
  checking = false;
  if (document.hidden) { lookedBack = false; return; }
  if (name !== current) return lookBack();
  if (!r || (!since && Date.now() - r.from < GAP_MS)) return sawIt();
  $('awayTitle').textContent = since ? 'Since your last prompt' : 'While you were away';
  $('awayText').textContent = r.summary;
  $('awayBar').style.width = 0;
  $('awayPlay').hidden = !r.events.length;
  $('away').hidden = false;
  again = r;
  if (r.events.length && !reduce) startReplay(r); else { $('awayPlay').textContent = 'Watch'; sawIt(); }
}
let again = null;
function hideAway() { $('away').hidden = true; again = null; }
function startReplay(r) {
  play = { at: 0, next: 0, ...plan(r.events) };
  state = structuredClone(r.town);
  for (const o of [workers, puffs]) for (const k of Object.keys(o)) delete o[k];
  effects.length = 0;
  syncWorkers();
  $('awayPlay').textContent = 'Skip';
}
// The town goes on from where it really is, whatever happened meanwhile.
function endReplay() {
  if (!play) return;
  play = null; state = live;
  for (const o of [workers, puffs]) for (const k of Object.keys(o)) delete o[k];
  effects.length = 0;
  syncWorkers();
  $('awayBar').style.width = 0;
  $('awayPlay').textContent = 'Watch again';
  sawIt();
}
// Events are applied in place, so note first what they are about to change.
function before(e) {
  const p = state.projects[e.project], s = state.sessions[e.sid], buildings = {};
  for (const file of [e.file, ...(e.files || []).map(c => c.file)]) if (file && p && p.buildings[file]) buildings[file] = { floors: p.buildings[file].floors, drawn: growth(p.buildings[file]) };
  return { projects: { [e.project]: { buildings } }, sessions: s ? { [e.sid]: { touched: [...s.touched] } } : {} };
}
function stepReplay(dt) {
  if (!play) return;
  const at = play.at += dt; // so it waits while the page is hidden
  while (play.next < play.steps.length && play.steps[play.next].at <= at) {
    const e = play.steps[play.next++].event, was = before(e);
    state = apply(state, e);
    syncWorkers();
    onEvent(e, was);
  }
  $('awayBar').style.width = `${Math.min(100, at / play.length * 100)}%`;
  if (at >= play.length) endReplay();
}
$('awayPlay').onclick = () => { if (play) endReplay(); else if (again) startReplay(again); };
$('awayClose').onclick = () => { endReplay(); hideAway(); };
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { if (!live.projects[current]) return; lookedBack = true; lookBack(asked); asked = null; return; }
  // Leaving. `document.hidden` is already true, so sawIt() would not count it.
  if (lookedBack && !play && !checking && live.projects[current]) navigator.sendBeacon(`/api/seen?project=${encodeURIComponent(current)}`);
});
setInterval(sawIt, 60000);
function connect() {
  const es = new EventSource('/api/stream');
  es.addEventListener('town', m => { const d = JSON.parse(m.data); setState(d.state, d.event); });
  es.onopen = () => { $('conn').textContent = 'Live'; $('conn').className = 'conn on'; };
  es.onerror = () => { $('conn').textContent = 'Reconnecting…'; $('conn').className = 'conn'; };
}

/* ---------- interaction ---------- */
let drag = null;
cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y }; cv.setPointerCapture(e.pointerId); cv.classList.add('drag'); });
cv.addEventListener('pointerup', () => { drag = null; cv.classList.remove('drag'); });
cv.addEventListener('pointermove', e => {
  const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  if (drag) { userCam = true; cam.x = drag.cx + e.clientX - drag.x; cam.y = drag.cy + e.clientY - drag.y; $('tip').hidden = true; return; }
  const wx = (mx - cam.x) / cam.s, wy = (my - cam.y) / cam.s;
  const gx = Math.floor((wx / 32 + wy / 16) / 2), gy = Math.floor((wy / 16 - wx / 32) / 2);
  const p = state.projects[current];
  const bd = p && Object.values(p.buildings).find(q => q.x === gx && q.y === gy);
  const tip = $('tip');
  const spot = !bd && centerTip(p, gx, gy);
  if (!bd && !spot) { tip.hidden = true; return; }
  tip.innerHTML = spot || `<b>${esc(base(bd.file))}</b>${esc(bd.file)}<br>${bd.floors} floor${bd.floors === 1 ? '' : 's'} · ${bd.edits} edit${bd.edits === 1 ? '' : 's'}${bd.fire ? ' · on fire' : bd.lit ? ' · tests green' : ''}`;
  tip.hidden = false;
  tip.style.left = Math.min(mx + 14, W - 290) + 'px'; tip.style.top = (my + 14) + 'px';
});
// What the library, the forge and the town tree say about themselves.
function centerTip(p, gx, gy) {
  if (!p) return '';
  const plaza = plazaOf(p), is = at => at[0] === gx && at[1] === gy;
  const k = is(plaza.library) ? 'library' : is(plaza.forge) ? 'forge' : gx === 0 && gy === 0 ? 'tree' : '';
  if (!k) return '';
  const n = (p.center || {})[COUNTS[k]] || 0, next = STAGES[k].find(v => v > n), stage = stagesOf(p)[k];
  const [name, by] = { library: ['Library', 'grows as agents read'], forge: ['Forge', 'grows as agents run commands'], tree: ['Town tree', 'grows with every finished reply'] }[k];
  return `<b>${name}</b>${by}<br>${n} counted · ${next ? `${stage === 1 && k === 'tree' ? 'planted' : 'grows'} at ${next}` : 'fully grown'}`;
}
cv.addEventListener('pointerleave', () => { $('tip').hidden = true; });
function zoomBy(f, mx = W / 2, my = H / 2) { userCam = true; const s = Math.max(.2, Math.min(3, cam.s * f)); cam.x = mx - (mx - cam.x) * s / cam.s; cam.y = my - (my - cam.y) * s / cam.s; cam.s = s; }
// Two fingers move the map and a pinch zooms where the pointer is. Browsers send
// a pinch as a wheel with ctrl held, except Safari, which has its own events.
const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
cv.addEventListener('wheel', e => {
  e.preventDefault();
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? H : 1;
  $('tip').hidden = true;
  if (e.ctrlKey || e.metaKey) return zoomBy(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * k)) * .01), ...at(e));
  userCam = true; cam.x -= e.deltaX * k; cam.y -= e.deltaY * k;
}, { passive: false });
let pinch = 1;
cv.addEventListener('gesturestart', e => { e.preventDefault(); pinch = 1; });
cv.addEventListener('gesturechange', e => { e.preventDefault(); zoomBy(e.scale / pinch, ...at(e)); pinch = e.scale; });
$('zin').onclick = () => zoomBy(1.25);
$('zout').onclick = () => zoomBy(.8);
$('zfit').onclick = () => { userCam = false; camGoal = fitCam(live.projects[current]); };
$('notify').onclick = async () => {
  if (!('Notification' in window)) { $('notify').textContent = 'Notifications are not supported here'; return; }
  const r = await Notification.requestPermission();
  $('notify').textContent = r === 'granted' ? 'Notifications on' : 'Notifications blocked in browser settings';
};
if ('Notification' in window && Notification.permission === 'granted') $('notify').textContent = 'Notifications on';

function size() {
  const r = cv.getBoundingClientRect(); dpr = Math.min(2, devicePixelRatio || 1);
  W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); R.resize(W, H, dpr);
  if (!userCam) { camGoal = fitCam(live.projects[current]); cam = { ...camGoal }; }
}
const ro = new ResizeObserver(size); ro.observe(cv);
function frame(now) {
  const gap = (now - last) / 1000, dt = Math.min(.25, gap); last = now; t = now / 1000;
  stepReplay(Math.min(1, gap)); // on time even when frames are few
  step(dt); draw();
  requestAnimationFrame(frame);
}
setInterval(renderSide, 30000);
size(); renderSide(); connect(); requestAnimationFrame(frame);
