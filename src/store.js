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
  fs.appendFileSync(f, JSON.stringify(e) + '\n');
}

// Raw hook payloads that arrived while the town was not running.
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
