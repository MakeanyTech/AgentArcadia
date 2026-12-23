// Lays out one full terminal frame: header, town, side panel, footer.
import { Canvas, rgb } from './pixels.js';
import { Grid } from './screen.js';
import { drawTown, SEA } from './scene.js';
import { describe, ago } from '../town.js';

const K = Object.fromEntries(Object.entries({
  bar: '#13232a', panel: '#182a31', line: '#26414b', ink: '#e8f0f2', mut: '#8fa9b0', accent: '#e5684f',
  green: '#5fd68a', amber: '#ffbf47', red: '#ff6b5e', grey: '#7d8d93',
}).map(([k, v]) => [k, rgb(v)]));
const STATUS = { working: K.amber, 'needs-you': K.red, done: K.green, error: K.red, idle: K.grey };
const FEED = { fire: K.red, green: K.green, done: K.green, ask: K.amber, fix: K.ink, build: K.ink, task: K.ink };

// What a renderer needs to draw one island: buildings, workers, effects, camera focus.
export function townView(model, name = model.current) {
  const p = model.state.projects[name];
  const workers = Object.values(model.workers).filter(w => w.project === name);
  const effects = model.effects.filter(e => e.project === name).map(e => ({ ...e, age: model.t - e.t0 }));
  const busyForge = Object.values(model.state.sessions).some(s => s.project === name && s.status === 'working' && s.at && s.at.type === 'forge');
  const lead = workers.slice().sort((a, b) => (b.last || 0) - (a.last || 0))[0];
  return { project: p, workers, effects, t: model.t, night: model.night, busyForge, focus: lead ? [lead.x, lead.y] : null };
}

export function projectNames(state) {
  return Object.values(state.projects).sort((a, b) => b.updated - a.updated).map(p => p.name);
}

function wrap(text, width) {
  const words = String(text).split(' '), lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ([...cur].length + 1 + [...w].length <= width) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.map(l => ([...l].length > width ? [...l].slice(0, width - 1).join('') + '…' : l));
}

function panelLines(model, width, now) {
  const { state, current } = model;
  const p = state.projects[current];
  const L = [];
  const add = (text, fg = K.ink, bold = 0, extra = {}) => L.push({ text, fg, bold, ...extra });
  if (p) {
    const st = p.stats, n = Object.keys(p.buildings).length;
    add(current, K.ink, 1);
    add(`${n} building${n === 1 ? '' : 's'} · ${st.runs} run${st.runs === 1 ? '' : 's'}`, K.mut);
    add(`${st.greens} green test${st.greens === 1 ? '' : 's'} · ${st.fires} fire${st.fires === 1 ? '' : 's'}`, K.mut);
    add('');
  }
  add('AGENTS', K.mut, 1);
  const ss = Object.values(state.sessions).sort((a, b) => b.last - a.last);
  if (!ss.length) add('No agents running', K.grey);
  for (const s of ss.slice(0, 6)) {
    const head = wrap(`${s.project} · ${s.task || 'new session'}`, width - 2)[0];
    add(head, K.ink, 0, { dot: STATUS[s.status] || K.grey });
    add(`  ${describe(s)} · ${ago(s.last, now)}`, K.mut);
  }
  add('');
  add('TOWN NEWS', K.mut, 1);
  const feed = state.feed.slice().reverse().filter(f => !current || f.project === current);
  if (!feed.length) add('Nothing yet', K.grey);
  for (const f of feed.slice(0, 20)) {
    const lines = wrap(f.text, width - 5);
    lines.slice(0, 2).forEach((l, i) => add(`${i ? '    ' : ago(f.ts, now).padStart(3) + ' '} ${l}`, FEED[f.kind] || K.ink));
  }
  return L;
}

export function emptyMessage(g, col0, row0, tw, th) {
  const msg = ['Your town is waiting.', 'Start a Claude Code session,', 'or run: agent-arcadia demo'];
  const w = Math.max(...msg.map(m => m.length)) + 4, cx = col0 + Math.max(0, Math.floor((tw - w) / 2)), cy = row0 + Math.max(0, Math.floor(th / 2) - 2);
  g.fill(cx, cy, w, msg.length + 2, rgb('#ffffff'));
  msg.forEach((m, i) => g.text(cx + 2, cy + 1 + i, m, { fg: rgb('#13191f'), bg: rgb('#ffffff'), bold: i === 0 ? 1 : 0 }));
}

export function composeFrame(model, cols, rows, now = Date.now(), opts = {}) {
  const g = new Grid(cols, rows);
  const names = projectNames(model.state);
  // Header: title and project tabs.
  g.fill(0, 0, cols, 1, K.bar);
  let x = g.text(1, 0, 'Agent Arcadia', { fg: K.ink, bg: K.bar, bold: 1 }) + 3;
  for (const n of names) {
    const on = n === model.current, label = ` ${n} `;
    if (x + [...label].length > cols - 12) { g.text(x, 0, '…', { fg: K.mut, bg: K.bar }); break; }
    x += g.text(x, 0, label, { fg: on ? rgb('#ffffff') : K.mut, bg: on ? K.accent : K.bar, bold: on ? 1 : 0 }) + 1;
  }
  const live = model.live ? '● live' : '○ connecting';
  g.text(cols - [...live].length - 1, 0, live, { fg: model.live ? K.green : K.grey, bg: K.bar });

  // Body: town on the left, panel on the right (or below on narrow terminals).
  const side = cols >= 96 ? Math.min(40, Math.max(32, Math.floor(cols * 0.3))) : 0;
  const bottom = side ? 0 : Math.min(10, Math.max(5, Math.floor((rows - 2) / 3)));
  const tw = cols - side, th = Math.max(1, rows - 2 - bottom);
  const p = model.state.projects[model.current];
  const view = townView(model);
  g.town = { col: 0, row: 1, cols: tw, rows: th, side, view, empty: names.length === 0 };
  const cv = opts.image ? null : new Canvas(tw, th * 2, SEA);
  const { overlays } = cv ? drawTown(cv, view) : { overlays: [] };
  if (cv) g.blit(cv, 0, 1);
  for (const o of overlays) {
    const row = 1 + Math.floor(o.y / 2);
    if (row < 1 || row > th) continue;
    let col = Math.max(0, Math.min(tw - [...o.text].length - (o.dot ? 1 : 0), o.x));
    if (o.dot !== undefined) { g.put(col, row, '●', o.dot, o.bg); col++; }
    g.text(col, row, o.text, { fg: o.fg, bg: o.bg, bold: o.bold || 0, maxW: tw - col });
  }
  if (!names.length && !opts.image) emptyMessage(g, 0, 1, tw, th);
  // Panel.
  const px = side ? tw : 0, py = side ? 1 : 1 + th, pw = side || cols, ph = side ? rows - 2 : bottom;
  if (pw && ph) {
    g.fill(px, py, pw, ph, K.panel);
    const inner = pw - 4;
    const lines = panelLines(model, inner, now);
    const cols2 = side ? 1 : Math.max(1, Math.floor(cols / 44));
    const colW = Math.floor((pw - 2) / cols2);
    lines.slice(0, ph * cols2 - 1).forEach((l, i) => {
      const c = Math.floor(i / (ph - 1)), r = i % (ph - 1);
      if (c >= cols2) return;
      let lx = px + 2 + c * colW;
      const maxW = (side ? inner : colW - 2);
      if (l.dot !== undefined) { g.put(lx, py + 1 + r, '●', l.dot, K.panel); lx += 2; }
      g.text(lx, py + 1 + r, l.text, { fg: l.fg, bg: K.panel, bold: l.bold, maxW: maxW - (l.dot !== undefined ? 2 : 0) });
    });
  }

  // Footer.
  g.fill(0, rows - 1, cols, 1, K.bar);
  g.text(1, rows - 1, names.length > 1 ? '←/→ switch island   b bell   q quit' : 'b bell   q quit', { fg: K.mut, bg: K.bar });
  const asking = Object.values(model.state.sessions).filter(s => s.status === 'needs-you');
  if (asking.length) {
    const msg = asking.length === 1 ? ` ${asking[0].project} needs you ` : ` ${asking.length} agents need you `;
    g.text(Math.max(0, cols - [...msg].length - 1), rows - 1, msg, { fg: rgb('#ffffff'), bg: K.red, bold: 1 });
  } else if (!model.bell) {
    g.text(cols - 10, rows - 1, 'bell off', { fg: K.grey, bg: K.bar });
  }
  return g;
}
