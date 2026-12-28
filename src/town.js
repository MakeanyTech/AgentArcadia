// The town model: a pure reducer from agent events to a town.
// Each project is an island. Each top-level folder is a district.
// Each file the agent writes is a building that grows as it is edited.

import { hash, strHash } from './tui/pixels.js';
import { districtColor, isGarden, islandSeed } from './style.js';

export const ROAD_EVERY = 6;
export const MAX_FLOORS = 8;
const ROOT_DIRS = new Set(['src', 'app', 'apps', 'lib', 'libs', 'packages', 'Sources', 'source', 'internal', 'pkg']);
const FEED_MAX = 60;
const STALE_MS = 6 * 60 * 60 * 1000;

const mod = (a, n) => ((a % n) + n) % n;
export const isRoad = (x, y) => mod(x, ROAD_EVERY) === 0 || mod(y, ROAD_EVERY) === 0;
const key = (x, y) => `${x},${y}`;

// `seed` is this person's own number; every island's seed is made from it.
export function emptyState(seed = 0) {
  return { version: 1, seed, projects: {}, sessions: {}, feed: [] };
}

// Gives a town saved before seeds existed its own look. Its buildings stay
// where they are; roofs are recolored. Returns whether anything changed.
export function ensureSeeds(state, makeSeed) {
  let changed = false;
  if (!state.seed) { state.seed = makeSeed(); changed = true; }
  for (const p of Object.values(state.projects)) {
    if (p.seed) continue;
    p.seed = islandSeed(state.seed, p.name);
    Object.values(p.districts).forEach((d, n) => { d.color = districtColor(p, n); });
    changed = true;
  }
  return changed;
}

export function districtOf(file) {
  const parts = file.split('/').slice(0, -1);
  if (parts.length === 0) return '(root)';
  if (ROOT_DIRS.has(parts[0]) && parts[1]) return `${parts[0]}/${parts[1]}`;
  return parts[0];
}

// Height comes from work. An edit is worth a little for being made, plus the
// lines it changed; one huge edit is capped, so a generated file cannot top the
// skyline by itself. Floors take 40, 160, 360, 640, 1000, 1440 and 1960 work.
const EDIT_WORTH = 10, MOST_LINES = 300, USUAL_LINES = 5, FLOOR_WORK = 40;
export const workOf = (lines = USUAL_LINES) => EDIT_WORTH + Math.min(MOST_LINES, Math.max(1, lines));
export function floorsFor(work) {
  return Math.min(MAX_FLOORS, 1 + Math.floor(Math.sqrt(Math.max(0, work) / FLOOR_WORK)));
}

// The center grows from work that leaves no file behind: reading grows the
// library, commands grow the forge, and finished replies grow the town tree.
// Only counts are kept. One reply counts for so much of each, and an island for
// so many replies a day, so size means steady work and not one long run.
export const STAGES = { library: [0, 10, 50, 200, 600, 1500], forge: [0, 10, 50, 200, 600, 1500], tree: [0, 5, 20, 50, 120, 250] };
export const COUNTS = { library: 'reads', forge: 'commands', tree: 'replies' };
const PER_REPLY = 10, PER_DAY = 10;
const GREW = { library: 'The library grew', forge: 'The forge grew', tree: 'The town tree grew' };
const newCenter = () => ({ reads: 0, commands: 0, replies: 0, day: '', today: 0 });
// In UTC for a town that several machines share, so all of them count alike.
export const dayOf = (ts, utc = false) => {
  const d = new Date(ts);
  return utc ? `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}` : `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

// How far each has come, from 1 to 6. A tree at 1 is not planted yet.
export function stagesOf(p) {
  const c = (p && p.center) || {};
  return Object.fromEntries(Object.entries(STAGES).map(([k, steps]) => [k, steps.filter(n => (c[COUNTS[k]] || 0) >= n).length]));
}

// Counts one event toward the center. Returns what reached a new stage, if any.
function tally(p, s, e, ts) {
  const c = (p.center ||= newCenter());
  if (e.ev === 'UserPromptSubmit') { s.turn = { reads: 0, commands: 0, done: false }; return null; }
  const turn = (s.turn ||= { reads: 0, commands: 0, done: false });
  let what = null;
  if (e.ev === 'PostToolUse') what = e.kind === 'read' ? 'library' : e.kind === 'run' ? 'forge' : null;
  else if (e.ev === 'Stop' && !turn.done) { turn.done = true; what = 'tree'; }
  if (!what) return null;
  if (what === 'tree') {
    const day = e.day || dayOf(ts);
    if (c.day !== day) { c.day = day; c.today = 0; }
    if (c.today >= PER_DAY) return null;
    c.today++;
  } else if (turn[COUNTS[what]]++ >= PER_REPLY) return null;
  return STAGES[what].includes(++c[COUNTS[what]]) ? what : null;
}

// Gives islands saved before the center grew the credit for their past, from
// the town's own history. Returns whether anything changed.
export function creditPast(state, events) {
  const owed = Object.values(state.projects).filter(p => !p.center), sessions = {};
  if (!owed.length) return false;
  for (const p of owed) p.center = newCenter();
  for (const e of events()) {
    const p = e && owed.find(q => q.name === e.project);
    if (p) tally(p, (sessions[e.sid] ||= {}), e, e.ts);
  }
  return true;
}

function project(state, name, ts) {
  if (!state.projects[name]) {
    const occ = {};
    // Keep the plaza and a ring around it clear so its buildings stay visible.
    for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) occ[key(x, y)] = '(plaza)';
    state.projects[name] = {
      name, seed: islandSeed(state.seed, name), created: ts, updated: ts,
      districts: {}, buildings: {}, occ,
      forgeFire: false,
      center: newCenter(),
      stats: { runs: 0, edits: 0, fires: 0, greens: 0 },
    };
  }
  return state.projects[name];
}

function ring(r) {
  // Tiles on the square ring at Chebyshev distance r, in a fixed order.
  if (r === 0) return [[0, 0]];
  const out = [];
  for (let x = -r; x <= r; x++) out.push([x, -r]);
  for (let y = -r + 1; y <= r; y++) out.push([r, y]);
  for (let x = r - 1; x >= -r; x--) out.push([x, r]);
  for (let y = r - 1; y > -r; y--) out.push([-r, y]);
  return out;
}

const free = (p, x, y) => !isRoad(x, y) && !p.occ[key(x, y)] && !isGarden(p, x, y);

// A new district starts as close to the plaza as there is room, in a direction
// that depends on the island's seed.
function newAnchor(p, name) {
  const anchors = Object.values(p.districts).map(d => d.anchor);
  const luck = strHash(name);
  for (let r = 2; r < 200; r++) {
    let best = null, bestH = Infinity;
    for (const [x, y] of ring(r)) {
      if (!free(p, x, y)) continue;
      if (!anchors.every(([ax, ay]) => Math.max(Math.abs(ax - x), Math.abs(ay - y)) >= 4)) continue;
      const h = hash(p.seed, luck, hash(x, y));
      if (h < bestH) { best = [x, y]; bestH = h; }
    }
    if (best) return best;
  }
  throw new Error('no room for a new district');
}

// The free tile nearest the district's start; the seed settles ties.
function nearestFree(p, [ax, ay]) {
  for (let r = 0; r < 200; r++) {
    let best = null, bestD = Infinity;
    for (const [dx, dy] of ring(r)) {
      const x = ax + dx, y = ay + dy;
      if (!free(p, x, y)) continue;
      const d = dx * dx + dy * dy + (hash(p.seed, x, y) % 1000) / 1001;
      if (d < bestD) { best = [x, y]; bestD = d; }
    }
    if (best) return best;
  }
  throw new Error('no room for a new building');
}

function building(p, file, ts) {
  if (p.buildings[file]) return p.buildings[file];
  const dname = districtOf(file);
  if (!p.districts[dname]) {
    const n = Object.keys(p.districts).length;
    p.districts[dname] = { name: dname, color: districtColor(p, n), anchor: newAnchor(p, dname), created: ts };
  }
  const [x, y] = nearestFree(p, p.districts[dname].anchor);
  p.occ[key(x, y)] = file;
  return (p.buildings[file] = { file, district: dname, x, y, edits: 0, floors: 0, lit: false, fire: false, created: ts, touched: ts });
}

function feed(state, ts, project, text, kind) {
  state.feed.push({ ts, project, text, kind });
  if (state.feed.length > FEED_MAX) state.feed.splice(0, state.feed.length - FEED_MAX);
}

const base = f => f.split('/').pop();

// Buildings from before size counted start from the height they had.
const workIn = b => b.work ?? (b.floors > 1 ? FLOOR_WORK * (b.floors - 1) ** 2 : b.edits * EDIT_WORTH);

// An island another machine had before it joined (see sync.js). When there is
// one of that name already, each building and count gets the larger of the two,
// so bringing the same island twice changes nothing.
function bringIn(state, name, island) {
  const p = state.projects[name];
  if (!p) { state.projects[name] = island; return; }
  for (const b of Object.values(island.buildings).sort((x, y) => x.created - y.created || (x.file < y.file ? -1 : 1))) {
    const to = building(p, b.file, b.created);
    if (b.edits && workIn(b) > (to.edits ? workIn(to) : 0)) to.work = workIn(b);
    for (const k of ['edits', 'floors', 'touched']) to[k] = Math.max(to[k], b[k]);
  }
  p.center ||= newCenter();
  for (const k of Object.values(COUNTS)) p.center[k] = Math.max(p.center[k], island.center?.[k] || 0);
  for (const k of Object.keys(p.stats)) p.stats[k] = Math.max(p.stats[k], island.stats?.[k] || 0);
  p.created = Math.min(p.created, island.created);
  p.updated = Math.max(p.updated, island.updated);
}

// One edit to a file. Returns what to tell the feed, if anything.
function build(p, s, file, ts, lines) {
  const b = building(p, file, ts), before = b.floors;
  b.work = workIn(b) + workOf(lines);
  b.edits += 1;
  b.floors = Math.max(before, floorsFor(b.work));
  b.lit = false;
  b.touched = ts;
  p.stats.edits += 1;
  s.touched = s.touched.filter(f => f !== file);
  s.touched.push(file);
  if (b.edits === 1) return `New building: ${base(file)}${b.floors > 1 ? `, ${b.floors} floors` : ''}`;
  return b.floors > before ? `${base(file)} grew to ${b.floors} floors` : null;
}

// How much of a file's difference from its last commit is new since we last
// looked. When it shrank, either lines went away or a commit started it over.
const newLines = (seen, now) => (now >= seen ? now - seen : Math.min(now, seen - now));

// Whether a changed file was not counted yet since it was last written.
export const isNews = (p, { file, at }) => { const b = p && p.buildings[file]; return !b || !b.edits || b.touched < at; };

// Files a shell command changed. One already counted since it was last written,
// such as by an Edit just before the command, does not count again.
function buildAll(state, p, s, files, ts) {
  const news = [];
  for (const c of files) {
    const { file, diff, committed } = c, b = p.buildings[file];
    if (isNews(p, c)) {
      const text = build(p, s, file, ts, diff === undefined ? undefined : newLines((b && b.diff) || 0, diff));
      if (text) news.push(text);
    }
    if (diff !== undefined) p.buildings[file].diff = committed ? 0 : diff;
  }
  if (news.length > 3) feed(state, ts, p.name, `${news.length} buildings went up or grew`, 'build');
  else for (const text of news) feed(state, ts, p.name, text, 'build');
}

// What it asked you about has been done, so you must have answered. Another tool
// that was running next to it says nothing.
function answered(s, e) { if (s.status === 'needs-you' && s.doing === e.kind) s.status = 'working'; }

export function apply(state, e) {
  if (!e || !e.ev) return state;
  const ts = e.ts || Date.now();
  for (const [sid, s] of Object.entries(state.sessions)) if (ts - s.last > STALE_MS) delete state.sessions[sid];
  if (e.ev === 'SessionEnd') { delete state.sessions[e.sid]; return state; }

  if (e.ev === 'Import') { bringIn(state, e.project, e.island); return state; }

  const p = project(state, e.project, ts);
  // Found by looking (see sweep.js), not told by an agent: its worker stays put.
  if (e.ev === 'Changed') {
    const s = state.sessions[e.sid];
    if (e.files) buildAll(state, p, s && s.project === p.name ? s : { touched: [] }, e.files, ts);
    p.updated = ts;
    return state;
  }
  p.updated = ts;
  const s = (state.sessions[e.sid] ||= { sid: e.sid, project: e.project, status: 'idle', task: '', at: { type: 'home' }, touched: [], fires: [], started: ts, last: ts });
  const since = ts - s.last;
  s.last = ts;
  s.project = e.project;
  if (e.away) s.away = true; // it works on another machine
  s.busy = e.ev === 'PreToolUse' && e.kind !== undefined;
  // Before the result, so a command that edits and then tests lights or burns what it edited.
  if (e.files) buildAll(state, p, s, e.files, ts);
  const grew = tally(p, s, e, ts);

  switch (e.ev) {
    case 'SessionStart':
      s.at = { type: 'home' };
      break;
    case 'UserPromptSubmit':
      s.status = 'working';
      // The agent went on by itself: still the same task.
      if (e.auto) { s.runStart = ts; break; }
      s.task = e.prompt || '';
      s.touched = [];
      s.runStart = ts;
      feed(state, ts, e.project, e.away && !s.task ? 'New task on another machine' : `New task: ${s.task || 'untitled'}`, 'task');
      break;
    case 'PreToolUse':
      s.status = 'working';
      s.doing = e.kind;
      if (e.kind === 'read') s.at = { type: 'library' };
      else if (e.kind === 'run') s.at = { type: 'forge' };
      else if (e.kind === 'delegate') s.at = { type: 'home' };
      else if (e.kind === 'write' && e.file) {
        const b = building(p, e.file, ts);
        s.at = { type: 'building', file: b.file };
      }
      break;
    case 'PostToolUse':
      answered(s, e);
      if (e.kind === 'write' && e.file) {
        const text = build(p, s, e.file, ts, e.lines);
        const b = p.buildings[e.file];
        b.diff = (b.diff || 0) + (e.lines || 0);
        if (text) feed(state, ts, e.project, text, 'build');
      }
      if (e.kind === 'run' && !e.unsure) {
        s.fires = [];
        if (putOut(state, p)) feed(state, ts, e.project, 'Fire is out', 'fix');
        if (e.test) {
          p.stats.greens += 1;
          for (const f of s.touched) if (p.buildings[f]) p.buildings[f].lit = true;
          feed(state, ts, e.project, 'Tests passed, the lights are on', 'green');
        }
      }
      break;
    case 'PostToolUseFailure':
      answered(s, e);
      if (e.kind === 'run') {
        const target = [...s.touched].reverse().find(f => p.buildings[f]) || '(forge)';
        if (target === '(forge)') p.forgeFire = true; else { p.buildings[target].fire = true; p.buildings[target].lit = false; }
        if (!s.fires.includes(target)) s.fires.push(target);
        p.stats.fires += 1;
        feed(state, ts, e.project, e.test ? `Tests failed: fire at ${target === '(forge)' ? 'the forge' : base(target)}` : 'A command failed: small fire', 'fire');
      }
      break;
    case 'Notification':
      if (e.ntype === 'permission_prompt' || e.ntype === 'elicitation_dialog') {
        s.status = 'needs-you';
        feed(state, ts, e.project, 'Your agent needs you', 'ask');
      } else if (e.ntype === 'idle_prompt' && s.status !== 'needs-you' && !(s.status === 'done' && since < 30_000)) {
        // Unless it is said right after "done", as some do.
        s.status = 'idle';
        s.at = { type: 'home' };
      }
      break;
    case 'Stop':
      if (s.status !== 'done') {
        p.stats.runs += 1;
        const secs = s.runStart ? Math.round((ts - s.runStart) / 1000) : 0;
        feed(state, ts, e.project, `Done${s.task ? `: ${s.task}` : ''}${secs ? ` (${fmtDur(secs)})` : ''}`, 'done');
      }
      s.status = 'done';
      s.at = { type: 'home' };
      break;
    case 'Interrupt': // you stopped it, so there is nothing to celebrate or to wait for
      s.status = 'idle';
      s.at = { type: 'home' };
      break;
    case 'StopFailure':
      s.status = 'error';
      s.at = { type: 'home' };
      feed(state, ts, e.project, 'The agent stopped with an error', 'fire');
      break;
  }
  if (grew) feed(state, ts, e.project, grew === 'tree' && stagesOf(p).tree === 2 ? 'A tree was planted in the square' : GREW[grew], 'build');
  return state;
}

// Puts out every fire on an island that no session there still has to deal with:
// those just dealt with, and those of sessions that are gone.
function putOut(state, p) {
  const held = new Set(Object.values(state.sessions).filter(s => s.project === p.name).flatMap(s => s.fires));
  let any = false;
  if (p.forgeFire && !held.has('(forge)')) { p.forgeFire = false; any = true; }
  for (const b of Object.values(p.buildings)) if (b.fire && !held.has(b.file)) { b.fire = false; any = true; }
  return any;
}

// Many agents say nothing when you stop them, or when their window is closed, so
// a worker nobody heard from for long goes home. A command may take longer than
// a thought. Returns whether anyone did.
export const QUIET_MS = { thinking: 10 * 60_000, tool: 30 * 60_000 };
export function rest(state, now = Date.now()) {
  let any = false;
  for (const s of Object.values(state.sessions)) {
    if (s.status !== 'working' || now - s.last < (s.busy ? QUIET_MS.tool : QUIET_MS.thinking)) continue;
    s.status = 'idle';
    s.at = { type: 'home' };
    any = true;
  }
  return any;
}

export function fmtDur(secs) {
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  if (m < 60) return `${m}m ${secs % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const fileName = f => String(f).split('/').pop();

// A short phrase for what a session is doing, shared by every renderer.
export function describe(s) {
  const a = s.at || {};
  if (s.status === 'needs-you') return 'waiting for you';
  if (s.status === 'done') return 'done, back home';
  if (s.status === 'error') return 'stopped with an error';
  if (a.type === 'library') return 'reading at the library';
  if (a.type === 'forge') return 'running commands at the forge';
  if (a.type === 'building') return `building ${fileName(a.file)}`;
  return s.status === 'working' ? 'thinking at home' : 'at home';
}

export function ago(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}
