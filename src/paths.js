import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_PORT = 4917;

export function homeDir() {
  return process.env.AGENT_TOWN_HOME || path.join(os.homedir(), '.agent-town');
}

export function port() {
  const p = Number(process.env.AGENT_TOWN_PORT);
  return Number.isInteger(p) && p > 0 ? p : DEFAULT_PORT;
}

export const files = {
  state: () => path.join(homeDir(), 'state.json'),
  events: () => path.join(homeDir(), 'events.jsonl'),
  seen: () => path.join(homeDir(), 'seen.json'),
  inbox: () => path.join(homeDir(), 'inbox.jsonl'),
  node: () => path.join(homeDir(), 'node'),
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
