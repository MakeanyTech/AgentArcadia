// Remembers each island as it was when the person last saw it, so the town can
// show what happened since. Two ways of having seen it are kept apart:
// 'page', the island was on screen in the browser, and
// 'prompt', the person sent a prompt in that project.
import fs from 'node:fs';
import path from 'node:path';
import { files } from './paths.js';
import { snapshot, summarize } from './replay.js';

const MAX_READ = 32 * 1024 * 1024; // more than this since the last look is told, not played
const PAUSE_MS = 3 * 60 * 1000; // shorter runs need no telling in the pane

export function createAway({ persist = true } = {}) {
  let marks = {}, timer = null, size = 0;
  const kept = []; // the events, for a town that saves nothing
  if (persist) {
    try { const m = JSON.parse(fs.readFileSync(files.seen(), 'utf8')); if (m && m.version === 1 && m.marks) marks = m.marks; } catch {}
    try { size = fs.statSync(files.events()).size; } catch {}
    // Someone deleted or cut the history: those places in it mean nothing now.
    for (const [k, m] of Object.entries(marks)) if (!m || !m.town || !(m.pos <= size)) delete marks[k];
  }
  const keyOf = (who, name) => `${who}|${name}`;

  function save() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!persist) return;
    try {
      const f = files.seen(), tmp = `${f}.${process.pid}.tmp`;
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, marks }));
      fs.renameSync(tmp, f);
    } catch {}
  }

  // Tell it about every event, right after it was applied and saved.
  function add(e, bytes) { if (persist) size += bytes; else { kept.push(JSON.stringify(e)); size = kept.length; } }

  function mark(who, state, name, now = Date.now()) {
    const town = snapshot(state, name);
    if (!town) return false;
    marks[keyOf(who, name)] = { at: now, pos: size, town };
    if (persist && !timer) timer = setTimeout(save, 500);
    return true;
  }

  function since(pos, name) {
    let lines;
    if (!persist) lines = kept.slice(pos);
    else {
      const n = size - pos;
      if (n <= 0 || n > MAX_READ) return [];
      try {
        const buf = Buffer.alloc(n), fd = fs.openSync(files.events(), 'r');
        let got;
        try { got = fs.readSync(fd, buf, 0, n, pos); } finally { fs.closeSync(fd); }
        lines = buf.toString('utf8', 0, got).split('\n');
      } catch { return []; }
    }
    const out = [];
    for (const l of lines) {
      if (!l) continue;
      try { const { prompt, ...e } = JSON.parse(l); if (e.project === name) out.push(e); } catch {}
    }
    return out;
  }

  // The island as they saw it. One from before the center could grow gets the
  // center of now, so nothing seems to have grown since.
  function seen(m, p) {
    const was = m.town.projects[p.name];
    if (was && !was.center) was.center = structuredClone(p.center);
    return was;
  }

  // What the browser needs to play it, or null when there is nothing to show.
  function replay(who, state, name) {
    const m = marks[keyOf(who, name)], p = state.projects[name];
    const sum = m && p ? summarize(seen(m, p), p) : null;
    return sum && { project: name, from: m.at, summary: sum.text, town: m.town, events: since(m.pos, name) };
  }

  // One line for the pane, once the agents have stopped after a longer run.
  function recap(state, name) {
    const m = marks[keyOf('prompt', name)], p = state.projects[name];
    if (!m || !p || p.updated - m.at < PAUSE_MS) return null;
    if (Object.values(state.sessions).some(s => s.project === name && s.status === 'working')) return null;
    const sum = summarize(seen(m, p), p);
    return sum && sum.text;
  }

  return { add, mark, replay, recap, close: () => { if (timer) save(); } };
}
