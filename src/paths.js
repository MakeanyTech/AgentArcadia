import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_PORT = 4917;

// A setting by its name now, or by its name before 0.2.0.
export const setting = name => process.env[`AGENT_ARCADIA_${name}`] || process.env[`AGENT_TOWN_${name}`];

// Islands from before 0.2.0, when this was called Agent Town, stay in the folder
// they were made in: an older copy may still be writing there.
export function homeDir() {
  const [now, before] = ['.agent-arcadia', '.agent-town'].map(d => path.join(os.homedir(), d));
  return setting('HOME') || (!fs.existsSync(now) && fs.existsSync(before) ? before : now);
}

export function port() {
  const p = Number(setting('PORT'));
  return Number.isInteger(p) && p > 0 ? p : DEFAULT_PORT;
}

export const files = {
  state: () => path.join(homeDir(), 'state.json'),
  events: () => path.join(homeDir(), 'events.jsonl'),
  seen: () => path.join(homeDir(), 'seen.json'),
  inbox: () => path.join(homeDir(), 'inbox.jsonl'),
  node: () => path.join(homeDir(), 'node'),
  sync: () => path.join(homeDir(), 'sync.json'),
  syncCode: () => path.join(homeDir(), 'sync-code'),
};

// Notes which Node runs the town, for the desktop pane: an app opened from the
// Dock often cannot find Node by itself.
export function noteNode() {
  try {
    let had = '';
    try { had = fs.readFileSync(files.node(), 'utf8'); } catch {}
    if (had === process.execPath) return;
    fs.mkdirSync(homeDir(), { recursive: true });
    fs.writeFileSync(files.node(), process.execPath);
  } catch {}
}
