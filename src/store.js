import fs from 'node:fs';
import path from 'node:path';
import { files } from './paths.js';
import { emptyState } from './town.js';

export function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(files.state(), 'utf8'));
    if (s && s.version === 1) return s;
  } catch {}
  return emptyState();
}

export function saveState(state) {
  const f = files.state();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, f);
}

export function appendEvent(e) {
  const f = files.events();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const line = JSON.stringify(e) + '\n';
  fs.appendFileSync(f, line);
  return Buffer.byteLength(line);
}

// Up to 0.1.4 the start of a failed tool's error message was saved too. Removes
// it, and returns true when there was any.
export function dropErrors() {
  const f = files.events();
  try {
    const text = fs.readFileSync(f, 'utf8');
    if (!text.includes('"error":')) return false;
    let found = false;
    const lines = text.split('\n').map(l => {
      if (!l.includes('"error":')) return l;
      try { const { error, ...e } = JSON.parse(l); if (error === undefined) return l; found = true; return JSON.stringify(e); } catch { return l; }
    });
    if (!found) return false;
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, lines.join('\n'), { mode: fs.statSync(f).mode & 0o777 });
    fs.renameSync(tmp, f);
    return true;
  } catch { return false; }
}

// Every event the town has saved, oldest first.
export function pastEvents() {
  let text = '';
  try { text = fs.readFileSync(files.events(), 'utf8'); } catch {}
  const out = [];
  for (const l of text.split('\n')) if (l) try { out.push(JSON.parse(l)); } catch {}
  return out;
}

// Events that arrived while the town was not running, as slim() leaves them.
export function appendInbox(raw) {
  const f = files.inbox();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(raw) + '\n');
}

export function drainInbox() {
  const f = files.inbox();
  const claimed = `${f}.${process.pid}.draining`;
  try { fs.renameSync(f, claimed); } catch { return []; }
  const out = [];
  for (const line of fs.readFileSync(claimed, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch {}
  }
  fs.rmSync(claimed, { force: true });
  return out;
}
