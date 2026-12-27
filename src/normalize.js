// Turns a raw Claude Code hook payload into a small town event. Other agents'
// payloads are put in this shape first (see agents/).
// Everything stays on this machine; this only trims what the town needs.
import fs from 'node:fs';
import path from 'node:path';

const READ = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'NotebookRead']);
const WRITE = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const RUN = new Set(['Bash', 'PowerShell']);
const DELEGATE = new Set(['Task', 'Agent']);

const TEST_CMD = /(^|[\s;&|(])(npm|pnpm|yarn|bun)\s+(run\s+)?test\b|\bnpm\s+t\b|\b(jest|vitest|mocha|pytest|rspec|phpunit|ctest)\b|\b(go|cargo|swift|dotnet|mix|deno)\s+test\b|\bxcodebuild\b.*\btest\b|\bmake\s+(test|check)\b|\bgradlew?\s+\S*test/i;

// Match additional runners at a command boundary, not in arguments like "echo node --test".
const RUNNERS = [
  /^(?:node\s+--test|npx\s+(?:playwright\s+test|cypress\s+run|ava))(?=\s|$)/i,
  /^(?:python(?:3(?:\.\d+)?)?\s+(?:-m\s+unittest|manage\.py\s+test)|tox|nox)(?=\s|$)/i,
  /^(?:mvn\s+(?:test|verify)|(?:\.\/)?gradlew?\s+check|cargo\s+nextest\s+run|zig\s+build\s+test)(?=\s|$)/i,
  /^(?:sbt|lein|rails|rake|composer|flutter|dart|stack|cabal|bazel|just|task)\s+test(?=\s|$)/i,
  /^(?:(?:\.\/)?vendor\/bin\/pest|bats)(?=\s|$)/i,
];

export function toolKind(name) {
  if (READ.has(name)) return 'read';
  if (WRITE.has(name)) return 'write';
  if (RUN.has(name)) return 'run';
  if (DELEGATE.has(name)) return 'delegate';
  // The Claude desktop app keeps its own task list and the like with these: no work.
  if (typeof name === 'string' && name.startsWith('mcp__ccd_')) return 'other';
  if (typeof name === 'string' && name.startsWith('mcp__')) return 'read';
  return 'other';
}

export function isTestCommand(cmd) {
  if (typeof cmd !== 'string') return false;
  if (TEST_CMD.test(cmd)) return true;
  return cmd.split(/[;&|\n(]/).some(part => {
    const command = part.trimStart();
    return RUNNERS.some(pattern => pattern.test(command));
  });
}

export function findRoot(dir, exists = fs.existsSync) {
  if (!dir) return '';
  let cur = path.resolve(dir);
  for (;;) {
    if (exists(path.join(cur, '.git'))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return path.resolve(dir);
    cur = parent;
  }
}

// The repository a checkout belongs to. A git worktree has a `.git` file
// pointing into the main repository, so all its worktrees share one island.
// Submodules and plain folders are their own repository.
export function mainRepo(root) {
  try {
    const link = path.join(root, '.git');
    if (!fs.statSync(link).isFile()) return root;
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(link, 'utf8'));
    if (!m) return root;
    const dir = path.resolve(root, m[1]);
    if (path.basename(path.dirname(dir)) !== 'worktrees') return root;
    const common = path.dirname(path.dirname(dir));
    // Usually <repo>/.git; a bare repository can be <name>.git or <repo>/.bare.
    return path.basename(common).startsWith('.') ? path.dirname(common) : common.replace(/\.git$/, '');
  } catch { return root; }
}

export const projectName = dir => path.basename(mainRepo(findRoot(dir))) || 'home';

const clip = (s, n) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');

// Claude Code also sends messages of its own as prompts: a helper finished, a
// reminder, word from another agent. They come wrapped in tags like these.
const INNER = /^\s*<(system-reminder|task-notification|agent-message|cross-session-message|relay|wake|[a-z]+(?:-[a-z]+)*-event)(?=[\s>])[^>]*>/;

// What the person wrote in a prompt, or null when all of it is such a message.
export function ownWords(prompt) {
  let rest = prompt;
  for (let m; (m = INNER.exec(rest));) {
    const close = `</${m[1]}>`, end = rest.indexOf(close, m[0].length);
    if (end < 0) return null;
    rest = rest.slice(end + close.length);
  }
  return rest.trim() ? rest : null;
}

// Files seen to have changed (see changes.js), checked.
export const changed = list => (Array.isArray(list) ? list : [])
  .filter(c => c && typeof c.file === 'string' && c.file && c.file.length < 1024 && !c.file.startsWith('/') && !c.file.split('/').includes('..') && Number.isFinite(c.at))
  .slice(0, 100)
  .map(({ file, at, diff, committed }) => ({ file, at, ...(Number.isFinite(diff) && diff >= 0 ? { diff } : {}), ...(committed === true ? { committed } : {}) }));

const linesOf = s => (typeof s === 'string' && s ? s.replace(/\n$/, '').split('\n') : []);

// Lines that differ between two texts, ignoring what they share at each end.
function replaced(before, after) {
  const a = linesOf(before), b = linesOf(after);
  let i = 0, j = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j;
}

// How many lines a write tool changed: a number only, the text is not kept.
export function linesChanged(input = {}, response) {
  const patch = response && response.structuredPatch;
  if (Array.isArray(patch) && patch.length) {
    let add = 0, del = 0;
    for (const h of patch) for (const l of (h && Array.isArray(h.lines) ? h.lines : [])) if (l[0] === '+') add++; else if (l[0] === '-') del++;
    return Math.max(add, del);
  }
  if (Array.isArray(input.edits)) return input.edits.reduce((n, e) => n + (e ? replaced(e.old_string, e.new_string) : 0), 0);
  if (typeof input.new_string === 'string') return replaced(input.old_string, input.new_string);
  const whole = input.content ?? input.new_source;
  return typeof whole === 'string' ? linesOf(whole).length : undefined;
}

// The same event as it may wait on disk for a town that is not running: what the
// town needs, and what tells a repeat, without contents, commands or output.
export function slim(raw) {
  const event = normalize(raw);
  if (!event) return null;
  const { hook_event_name, session_id, tool_use_id, notification_type, source, reason } = raw;
  return { hook_event_name, session_id, tool_use_id, notification_type, source, reason, prompt: event.prompt, ts: event.ts, town_event: event };
}

export function normalize(raw, { now = Date.now(), rootOf = findRoot, repoOf = mainRepo } = {}) {
  if (!raw || typeof raw !== 'object' || typeof raw.hook_event_name !== 'string') return null;
  const root = rootOf(raw.cwd || '');
  const repo = repoOf(root);
  const e = {
    ts: typeof raw.ts === 'number' ? raw.ts : now,
    ev: raw.hook_event_name,
    sid: String(raw.session_id || 'unknown'),
    project: path.basename(repo) || 'home',
  };
  if (raw.tool_name) {
    e.tool = raw.tool_name;
    e.kind = toolKind(raw.tool_name);
    const input = raw.tool_input || {};
    const file = input.file_path || input.notebook_path;
    if (e.kind === 'write' && typeof file === 'string') {
      const full = path.resolve(root, file);
      // The file may sit in another checkout of the same repository.
      const own = rootOf(path.dirname(full));
      const base = own !== root && repoOf(own) === repo ? own : root;
      let rel = path.relative(base, full);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) rel = path.join('(outside)', path.basename(file));
      e.file = rel.split(path.sep).join('/');
      const counted = Number.isInteger(raw.town_lines) && raw.town_lines >= 0 ? raw.town_lines : undefined;
      const lines = e.ev === 'PostToolUse' ? counted ?? linesChanged(input, raw.tool_response) : undefined;
      if (lines !== undefined) e.lines = lines;
    }
    if (e.kind === 'run') {
      e.test = isTestCommand(input.command);
      if (raw.town_unsure === true) e.unsure = true; // it ended, but not known how
      const files = changed(raw.town_changed);
      if (files.length) e.files = files;
    }
    if (raw.tool_response && raw.tool_response.type === 'create') e.created = true;
  }
  if (typeof raw.prompt === 'string' && raw.prompt) {
    const words = ownWords(raw.prompt);
    if (words) e.prompt = clip(words, 120); else e.auto = true;
  }
  if (raw.notification_type) e.ntype = String(raw.notification_type);
  return e;
}
