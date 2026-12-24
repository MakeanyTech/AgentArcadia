// Adds or removes Agent Arcadia's hooks in a Claude Code settings file, or in
// another agent's hooks file of the same shape (see agents/).
// Other settings and other hooks are left untouched, and a backup is kept.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Notification', 'Stop', 'StopFailure', 'SessionEnd'];
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure']);
// End-of-turn events run in the foreground so they are not cut off when the
// agent exits right after. The hook is quick (a ~400 ms local post at most).
const SYNC_EVENTS = new Set(['Stop', 'StopFailure', 'SessionEnd', 'Interrupt']);
const MARK = 'agent-arcadia', OLD_MARK = 'agent-town'; // its name before 0.2.0
const marked = command => typeof command === 'string' && (command.includes(MARK) || command.includes(OLD_MARK));

const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
export const defaultSettingsPath = () => path.join(claudeDir(), 'settings.json');

const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
export const hookCommand = (node, script, agent) => `${q(node)} ${q(script)} hook${agent ? ` --agent ${agent}` : ''}`;

const ours = h => h && marked(h.command || h.bash) && / hook( --agent \w+)?( 2>\/dev\/null( \|\| true|; echo '\{\}'))?$/.test(h.command || h.bash);

function read(file) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8');
  if (!text.trim()) return {};
  return JSON.parse(text);
}

// Hooks come in groups, { matcher, hooks: [hook] }, or in some agents one by one.
function strip(settings, under = 'hooks') {
  const hooks = settings[under] || {};
  for (const ev of Object.keys(hooks)) {
    if (!Array.isArray(hooks[ev])) continue;
    hooks[ev] = hooks[ev]
      .map(g => (g && Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter(h => !ours(h)) } : g))
      .filter(g => (g && Array.isArray(g.hooks) ? g.hooks.length > 0 : !ours(g)));
    if (hooks[ev].length === 0) delete hooks[ev];
  }
  if (settings[under] && Object.keys(settings[under]).length === 0) delete settings[under];
  return settings;
}

const write = (file, settings) => writeText(file, JSON.stringify(settings, null, 2) + '\n');

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let backup = null;
  if (fs.existsSync(file)) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    backup = `${file}.agent-arcadia-backup-${stamp}`;
    for (let n = 2; fs.existsSync(backup); n++) backup = `${file}.agent-arcadia-backup-${stamp}-${n}`;
    fs.copyFileSync(file, backup);
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return backup;
}

function asClaude(ev, command, timeout) {
  const hook = { type: 'command', command, timeout: timeout(ev) };
  if (!SYNC_EVENTS.has(ev)) hook.async = true;
  const group = { hooks: [hook] };
  if (TOOL_EVENTS.has(ev)) group.matcher = '*';
  return group;
}

export function install({ file = defaultSettingsPath(), command, events = EVENTS, timeout = () => 10, entry = (ev, c) => asClaude(ev, c, timeout), under = 'hooks' }) {
  const settings = strip(read(file), under);
  settings[under] ||= {};
  for (const ev of events) (settings[under][ev] ||= []).push(entry(ev, command));
  return { file, backup: write(file, settings), events: events.length };
}

export function uninstall({ file = defaultSettingsPath(), under }) {
  if (!fs.existsSync(file)) return { file, backup: null, removed: false };
  const before = JSON.stringify(read(file));
  const settings = strip(read(file), under);
  if (JSON.stringify(settings) === before) return { file, backup: null, removed: false };
  return { file, backup: write(file, settings), removed: true };
}

export function installed({ file = defaultSettingsPath(), events = EVENTS, under = 'hooks' } = {}) {
  try {
    const hooks = read(file)[under] || {};
    return events.filter(ev => (hooks[ev] || []).some(g => ours(g) || (g.hooks || []).some(ours)));
  } catch { return []; }
}

// The version of the Claude Code plugin, which brings the same hooks, or null
// when it is not there or turned off.
export function pluginVersion() {
  try {
    const on = Object.entries(read(defaultSettingsPath()).enabledPlugins || {}).find(([id, v]) => v === true && [MARK, OLD_MARK].includes(id.split('@')[0]));
    const at = on && read(path.join(claudeDir(), 'plugins', 'installed_plugins.json')).plugins?.[on[0]];
    return at ? (Array.isArray(at) ? at[0] : at)?.version || 'unknown' : null;
  } catch { return null; }
}

// Hooks in a TOML file, as [[hooks]] tables. The rest of the file is not read,
// only carried over: a table ends where the next one starts.
function tables(text) {
  const out = [[]];
  for (const l of text.split('\n')) { if (/^\s*\[/.test(l)) out.push([]); out.at(-1).push(l); }
  return out.map(t => t.join('\n'));
}
const oursTable = t => {
  if (!/^\s*\[\[\s*hooks\s*\]\]/.test(t)) return false;
  const m = /^\s*command\s*=\s*("(?:\\.|[^"\\])*"|'[^']*')\s*$/m.exec(t);
  try { return Boolean(m) && ours({ command: m[1][0] === '"' ? JSON.parse(m[1]) : m[1].slice(1, -1) }); } catch { return false; }
};
const text = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
// A comment below our last hook belongs to what comes after it.
const stripToml = t => tables(t).flatMap(x => (oursTable(x) ? x.split('\n').filter(l => /^\s*#/.test(l)) : [x])).join('\n').trimEnd();

function installToml({ file, command, events, entry }) {
  const rest = stripToml(text(file));
  // A list written as one value cannot be added to from below.
  if (/^\s*hooks\s*=\s*\[\s*[^\]\s]/m.test(rest)) return { file, conflict: true };
  const mine = events.map(ev => `[[hooks]]\n${Object.entries(entry(ev, command)).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join('\n')}\n`);
  const kept = rest.replace(/^\s*hooks\s*=\s*\[\s*\]\s*$/m, '');
  return { file, backup: writeText(file, [...(kept.trim() ? [`${kept}\n`] : []), ...mine].join('\n')), events: events.length };
}

function uninstallToml({ file }) {
  if (!tables(text(file)).some(oursTable)) return { file, backup: null, removed: false };
  return { file, backup: writeText(file, `${stripToml(text(file))}\n`), removed: true };
}

// Agents that take a plugin instead: a file of our own in their plugins folder.
const oursFile = file => { try { return fs.readFileSync(file, 'utf8').split('\n', 1)[0].includes('Added by agent-arcadia install'); } catch { return false; } };

export function installPlugin({ file, text }) {
  if (fs.existsSync(file) && !oursFile(file)) return { file, conflict: true };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return { file };
}

export function uninstallPlugin({ file }) {
  if (!oursFile(file)) return { file, removed: false };
  fs.rmSync(file);
  return { file, removed: true };
}

// Sets up any agent in agents/: → { file, backup, conflict }.
export function installAgent(a, name, { file = a.file(), node, script }) {
  if (a.plugin) return installPlugin({ file, text: a.plugin(node, script) });
  const command = hookCommand(node, script, name);
  if (a.toml) return installToml({ ...a, file, command });
  if (!a.own) return install({ ...a, file, command });
  const settings = { ...a.own, hooks: Object.fromEntries(a.events.map(ev => [ev, [a.entry(ev, command)]])) };
  if (fs.existsSync(file) && !onlyOurs(a, file)) return { file, conflict: true };
  fs.rmSync(file, { force: true });
  write(file, settings);
  if (a.manifest) { fs.rmSync(a.manifest.file(), { force: true }); write(a.manifest.file(), a.manifest.json); }
  return { file };
}

const onlyOurs = (a, file) => { try { return JSON.stringify(strip(read(file))) === JSON.stringify(a.own); } catch { return false; } };

export function agentInstalled(a) {
  if (a.plugin) return oursFile(a.file());
  if (a.toml) return tables(text(a.file())).some(oursTable);
  return installed({ file: a.file(), events: a.events, under: a.under }).length > 0;
}

export function uninstallAgent(a, file = a.file()) {
  if (a.plugin) return uninstallPlugin({ file });
  if (a.toml) return uninstallToml({ file });
  if (!a.own || !fs.existsSync(file) || !onlyOurs(a, file)) return uninstall({ file, under: a.under });
  fs.rmSync(file);
  if (a.manifest && file === a.file()) {
    const extra = a.manifest.file();
    if (JSON.stringify(read(extra)) === JSON.stringify(a.manifest.json)) fs.rmSync(extra, { force: true });
    for (const dir of [path.dirname(file), path.dirname(extra)]) try { fs.rmdirSync(dir); } catch {} // only when empty
  }
  return { file, removed: true };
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
