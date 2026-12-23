// Adds or removes Agent Arcadia's hooks in a Claude Code settings file.
// Other settings and other hooks are left untouched, and a backup is kept.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Notification', 'Stop', 'StopFailure', 'SessionEnd'];
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure']);
// End-of-turn events run in the foreground so they are not cut off when the
// agent exits right after. The hook is quick (a ~400 ms local post at most).
const SYNC_EVENTS = new Set(['Stop', 'StopFailure', 'SessionEnd']);
const MARK = 'agent-arcadia', OLD_MARK = 'agent-town'; // its name before 0.2.0
const marked = command => typeof command === 'string' && (command.includes(MARK) || command.includes(OLD_MARK));

export const defaultSettingsPath = () => path.join(os.homedir(), '.claude', 'settings.json');

const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
export const hookCommand = (node, script) => `${q(node)} ${q(script)} hook`;

const ours = h => h && marked(h.command) && h.command.endsWith(' hook');

function read(file) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8');
  if (!text.trim()) return {};
  return JSON.parse(text);
}

function strip(settings) {
  const hooks = settings.hooks || {};
  for (const ev of Object.keys(hooks)) {
    if (!Array.isArray(hooks[ev])) continue;
    hooks[ev] = hooks[ev]
      .map(g => ({ ...g, hooks: (g.hooks || []).filter(h => !ours(h)) }))
      .filter(g => g.hooks.length > 0);
    if (hooks[ev].length === 0) delete hooks[ev];
  }
  if (settings.hooks && Object.keys(settings.hooks).length === 0) delete settings.hooks;
  return settings;
}

function write(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let backup = null;
  if (fs.existsSync(file)) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    backup = `${file}.agent-arcadia-backup-${stamp}`;
    for (let n = 2; fs.existsSync(backup); n++) backup = `${file}.agent-arcadia-backup-${stamp}-${n}`;
    fs.copyFileSync(file, backup);
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return backup;
}

export function install({ file = defaultSettingsPath(), command }) {
  const settings = strip(read(file));
  settings.hooks ||= {};
  for (const ev of EVENTS) {
    const hook = { type: 'command', command, timeout: 10 };
    if (!SYNC_EVENTS.has(ev)) hook.async = true;
    const group = { hooks: [hook] };
    if (TOOL_EVENTS.has(ev)) group.matcher = '*';
    (settings.hooks[ev] ||= []).push(group);
  }
  return { file, backup: write(file, settings), events: EVENTS.length };
}

export function uninstall({ file = defaultSettingsPath() }) {
  if (!fs.existsSync(file)) return { file, backup: null, removed: false };
  const before = JSON.stringify(read(file));
  const settings = strip(read(file));
  if (JSON.stringify(settings) === before) return { file, backup: null, removed: false };
  return { file, backup: write(file, settings), removed: true };
}

export function installed({ file = defaultSettingsPath() } = {}) {
  try {
    const hooks = read(file).hooks || {};
    return EVENTS.filter(ev => (hooks[ev] || []).some(g => (g.hooks || []).some(ours)));
  } catch { return []; }
}

// The optional desktop pane. Claude Code loads the mod folders named in this
// variable; folders that are not ours stay, in order.
const DIRS = 'CLAUDE_CODE_PLUGIN_DIRS';

function oursPane(dir) {
  const full = dir.replace(/^~(?=$|[\\/])/, os.homedir());
  try { return [MARK, OLD_MARK].includes(JSON.parse(fs.readFileSync(path.join(full, '.claude-plugin', 'plugin.json'), 'utf8')).name); } catch {}
  // A copy of Agent Arcadia that has since moved or been deleted.
  return !fs.existsSync(full) && /agent-?(arcadia|town)[^\\/]*[\\/]mod[\\/]?$/i.test(full);
}
const paneDirs = settings => String((settings.env && settings.env[DIRS]) || '').split(path.delimiter).filter(Boolean);

function setPane(file, dir) {
  const settings = read(file), before = paneDirs(settings);
  const after = before.filter(d => !oursPane(d));
  if (dir) after.push(dir);
  if (after.join() === before.join()) return { file, backup: null, changed: false };
  if (after.length) (settings.env ||= {})[DIRS] = after.join(path.delimiter);
  else {
    delete settings.env[DIRS];
    if (!Object.keys(settings.env).length) delete settings.env;
  }
  return { file, backup: write(file, settings), changed: true };
}
export const installPane = ({ file = defaultSettingsPath(), dir }) => setPane(file, dir);
export const uninstallPane = ({ file = defaultSettingsPath() }) => (fs.existsSync(file) ? setPane(file, null) : { file, backup: null, changed: false });

// The optional status line. It never replaces a status line someone else set up.
const oursStatus = s => s && marked(s.command) && s.command.endsWith(' statusline');

export function installStatusLine({ file = defaultSettingsPath(), command }) {
  const settings = read(file);
  if (settings.statusLine && !oursStatus(settings.statusLine)) return { file, backup: null, conflict: settings.statusLine };
  settings.statusLine = { type: 'command', command, padding: 0 };
  return { file, backup: write(file, settings) };
}

export function uninstallStatusLine({ file = defaultSettingsPath() }) {
  if (!fs.existsSync(file)) return { file, removed: false };
  const settings = read(file);
  if (!oursStatus(settings.statusLine)) return { file, removed: false };
  delete settings.statusLine;
  return { file, backup: write(file, settings), removed: true };
}
