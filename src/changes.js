// Which project files a shell command just changed, so work done with scripts,
// sed or generators builds the town too. Only names, times and line counts
// leave this file, never the command or what is in the files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const SLACK_MS = 2000; // the hook starts a moment after the command ends
const BULK = 60; // more files than this is an unpack or a reformat, not building work
const MAX_WALK = 3000;
const NOISE_DIR = /(^|\/)(node_modules|vendor|dist|build|out|target|coverage|venv|__pycache__|\.[^/]+)\//;
const NOISE_FILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb?|go\.sum|\.DS_Store|[^/]+\.(lock|log|tmp|swp|pyc|map))$/;
const wanted = f => !NOISE_FILE.test(f) && !NOISE_DIR.test(f.replace(/^\.(github|claude|vscode)\//, ''));

export function git(root, args) {
  return new Promise(resolve => {
    execFile('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd: root, timeout: 3000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => resolve(err ? null : out));
  });
}

async function fromGit(root, since) {
  const [status, log] = await Promise.all([
    git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all']),
    // Files the same command already committed. Author dates, so that pulled or
    // rebased work, which is older, does not count.
    git(root, ['log', '-n', '20', '--no-merges', '--no-renames', '--no-ext-diff', '--no-textconv', '--numstat', '-z', '--format=%x01%at%x00', `--since=${Math.floor(since / 1000)}`]),
  ]);
  const files = new Map(); // file → lines changed by its newest commit just now
  if (status === null) return null;
  for (const l of status.split('\0').filter(Boolean)) files.set(l.slice(3), 0);
  for (const commit of (log || '').split('\x01').slice(1)) {
    const at = commit.slice(0, commit.indexOf('\0'));
    if (Number(at) * 1000 >= since - 1000) for (const [file, n] of numstat(commit.slice(at.length + 1))) if (!files.get(file)) files.set(file, n); // newest first
  }
  return files;
}

// `git --numstat -z` output → [file, lines changed]. A changed line shows up as
// one added and one removed, so the larger of the two is the count.
function numstat(out) {
  return (out || '').split('\0').map(l => /^\n?(\d+|-)\t(\d+|-)\t([^]+)$/.exec(l)).filter(Boolean)
    .map(([, a, d, file]) => [file, Math.max(Number(a) || 0, Number(d) || 0)]);
}

function countLines(file, size) {
  if (size > 1024 * 1024) return 0;
  try {
    const buf = fs.readFileSync(file);
    if (buf.includes(0)) return 0; // an image or other binary
    let n = buf.length && buf[buf.length - 1] !== 10 ? 1 : 0;
    for (const c of buf) if (c === 10) n++;
    return n;
  } catch { return 0; }
}

// A plain folder: look around, but not far, and never through someone's home.
function fromFolder(root) {
  const home = os.homedir();
  if (home === root || home.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) return [];
  const out = [], todo = [''];
  let seen = 0;
  while (todo.length) {
    const dir = todo.shift();
    let entries = [];
    try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch {}
    for (const e of entries) {
      if (++seen > MAX_WALK) return out;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (wanted(`${rel}/x`)) todo.push(rel); } else if (e.isFile()) out.push(rel);
    }
  }
  return out;
}

// Returns [{ file, at, diff, committed }]: the path relative to root, when it was
// changed, and how many lines differ from the last commit (or, if the command
// committed it, from the one before; all lines, for a file git does not track). The town compares `diff` with
// the last one it saw to tell how much is new.
export const changedFiles = async (root, since) => (await tryChangedFiles(root, since)) || [];

// The same, or null when git could not tell just now.
export async function tryChangedFiles(root, since) {
  const tracked = fs.existsSync(path.join(root, '.git'));
  const names = tracked ? await fromGit(root, since) : new Map(fromFolder(root).map(f => [f, 0]));
  if (!names) return null;
  const out = [];
  for (const [file, committed] of names) {
    if (!wanted(file)) continue;
    try {
      const st = fs.lstatSync(path.join(root, file));
      if (st.isFile() && st.mtimeMs >= since) out.push({ file, at: Math.floor(st.mtimeMs), diff: committed, committed: committed > 0, size: st.size });
    } catch {} // deleted
  }
  if (!out.length || out.length > BULK) return [];
  const known = new Map(tracked ? numstat(await git(root, ['--literal-pathspecs', 'diff', 'HEAD', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--', ...out.map(c => c.file)])) : []);
  for (const c of out) {
    // Uncommitted lines are what is new; a commit moments ago was already counted.
    if (known.has(c.file)) { c.diff = known.get(c.file); c.committed = false; }
    else if (!c.committed) c.diff = countLines(path.join(root, c.file), c.size);
    delete c.size;
  }
  return out.sort((a, b) => a.at - b.at || (a.file < b.file ? -1 : 1));
}

// The folders a command moves into or points git at, as far as its text tells.
// One named with a variable is not known here, except your home folder.
const GOES = /(?:^|[\s;&|(])(?:cd|pushd|git\s+-C)\s+(?:--\s+)?("[^"\n]+"|'[^'\n]+'|(?:\\.|[^\s;&|()<>"'\\])+)/g;
export function foldersIn(command, cwd) {
  const out = new Set();
  let at = cwd;
  for (const [all, word] of String(command || '').matchAll(GOES)) {
    const plain = /^["']/.test(word) ? word.slice(1, -1) : word.replace(/\\(.)/g, '$1');
    const dir = plain.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, () => os.homedir());
    if (/[$`]/.test(dir) || dir === '-') continue;
    const to = path.resolve(at, dir);
    if (!/git\s+-C/.test(all)) at = to;
    out.add(to);
  }
  return [...out];
}

// Where to look: the checkout the session is in, and others of the same
// repository that the command went to. Work in any of them builds one island.
const MAX_ROOTS = 4;
function rootsOf(raw, { findRoot, mainRepo }) {
  // git notes real paths; a session may have come through a link.
  const repoOf = root => { const r = mainRepo(root); try { return fs.realpathSync(r); } catch { return r; } };
  const own = findRoot(raw.cwd), repo = repoOf(own), roots = new Set([own]);
  for (const dir of foldersIn(raw.tool_input?.command, raw.cwd)) {
    if (roots.size >= MAX_ROOTS) break;
    const root = findRoot(dir);
    if (fs.existsSync(path.join(root, '.git')) && repoOf(root) === repo) roots.add(root);
  }
  return [...roots];
}

// For a hook payload: the files its command changed, or nothing.
export async function commandChanges(raw) {
  if (!Number.isFinite(raw.duration_ms) || !raw.cwd) return [];
  const since = raw.ts - raw.duration_ms - SLACK_MS;
  const found = await Promise.all(rootsOf(raw, await import('./normalize.js')).map(root => changedFiles(root, since)));
  // A file changed in two checkouts is one building: the last change counts.
  const files = new Map();
  for (const c of found.flat().sort((a, b) => a.at - b.at)) { files.delete(c.file); files.set(c.file, c); }
  return [...files.values()];
}
