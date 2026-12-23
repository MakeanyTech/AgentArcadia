// One line for Claude Code's status bar: this project's town at a glance.
// Reads the saved town from disk, so it is fast and never blocks on the server.
import fs from 'node:fs';
import { files } from './paths.js';
import { projectName } from './normalize.js';

let plain = false;
const dim = s => (plain ? s : `\x1b[2m${s}\x1b[22m`);
const color = (n, s) => (plain ? s : `\x1b[38;5;${n}m${s}\x1b[39m`);
const file = f => String(f).split('/').pop();

function activity(s) {
  if (!s) return null;
  const a = s.at || {};
  if (s.status === 'needs-you') return color(203, 'waving at you');
  if (s.status === 'done') return 'home, done';
  if (s.status === 'error') return color(203, 'stopped with an error');
  if (a.type === 'library') return 'at the library';
  if (a.type === 'forge') return 'at the forge';
  if (a.type === 'building') return `building ${file(a.file)}`;
  return s.status === 'working' ? 'thinking' : 'at home';
}

export function statusLine(state, input = {}, opts = {}) {
  plain = !!opts.plain;
  const sid = input.session_id;
  const cwd = (input.workspace && input.workspace.current_dir) || input.cwd || process.cwd();
  const session = sid && state ? state.sessions[sid] : null;
  const name = input.project || (session ? session.project : projectName(cwd));
  const p = state && state.projects[name];
  const parts = [`🏝 ${name}`];
  if (!p) {
    parts.push(dim('no buildings yet'));
  } else {
    const bs = Object.values(p.buildings);
    parts.push(`${bs.length} building${bs.length === 1 ? '' : 's'}`);
    const act = activity(session);
    if (act) parts.push(act);
    const fires = bs.filter(b => b.fire).length + (p.forgeFire ? 1 : 0);
    if (fires) parts.push(color(203, `🔥 ${fires}`));
    const lit = bs.filter(b => b.lit).length;
    if (lit) parts.push(color(221, `${lit} lit`));
  }
  return parts.join(dim(' · '));
}

function readState() {
  try { return JSON.parse(fs.readFileSync(files.state(), 'utf8')); } catch { return null; }
}

export async function runStatusLine() {
  let text = '';
  try {
    const chunks = [];
    await new Promise(resolve => {
      const done = setTimeout(resolve, 300);
      process.stdin.on('data', c => chunks.push(c));
      process.stdin.on('end', () => { clearTimeout(done); resolve(); });
      process.stdin.on('error', () => { clearTimeout(done); resolve(); });
    });
    text = Buffer.concat(chunks).toString('utf8');
  } catch {}
  let input = {};
  try { input = JSON.parse(text); } catch {}
  const state = readState();
  process.stdout.write(state ? statusLine(state, input) : `🏝 ${dim('Agent Arcadia is asleep · run agent-arcadia start')}`);
}
