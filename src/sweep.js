// Finds changed files however they came to be: by a command that never said
// where it went, a program left running, or a tool of the agent's own. While a
// session is open on a project, every checkout of it is looked at now and then. What the hooks already told of is not counted again.
import fs from 'node:fs';
import path from 'node:path';
import { git, tryChangedFiles } from './changes.js';
import { findRoot, mainRepo } from './normalize.js';

const EVERY_MS = 60_000; // often enough to see the island grow
const AFTER_MS = 1000; // once an agent is done
const LINGER_MS = 10 * 60_000; // how long to go on once every session has ended
// A session says nothing while a program it left running goes on, maybe for
// hours. Not all say when they end, so there is a limit.
const OPEN_MS = 3 * 3600_000;
const QUIET_EVERY_MS = 5 * 60_000; // how often to look by then
const AT_ONCE = 4;
const SHARE = 40; // a slow look is taken less often: at most 1/40 of the time

// Every checkout of the repository a folder is in: itself and all worktrees.
export async function checkouts(root) {
  const own = fs.existsSync(path.join(root, '.git'));
  const list = own ? await git(root, ['worktree', 'list', '--porcelain']) : null;
  const all = (list || '').split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice(9));
  const there = all.filter(dir => fs.existsSync(path.join(dir, '.git')));
  return there.length ? there : [root];
}

// `missed` keeps from when to look in a checkout where git could not tell.
export async function changedAnywhere(root, since, missed = new Map()) {
  const todo = await checkouts(root), files = new Map();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (todo.length) {
      const dir = todo.shift(), from = missed.get(dir) ?? since, list = await tryChangedFiles(dir, from);
      if (list) missed.delete(dir); else missed.set(dir, from);
      // A file changed in two checkouts is one building: the last change counts.
      for (const c of list || []) if (!(files.get(c.file)?.at > c.at)) files.set(c.file, c);
    }
  }));
  return [...files.values()].sort((a, b) => a.at - b.at);
}

// `found` gets an event with the files. The folders are only kept in memory.
export function createSweeper(found, { every = EVERY_MS, after = AFTER_MS, linger = LINGER_MS, open = OPEN_MS, quiet = QUIET_EVERY_MS, share = SHARE } = {}) {
  const projects = new Map(); // repository → what is known of it
  let looking = null, closed = false;
  const isOver = (p, now) => now - p.last > (p.sessions.size ? open : linger);

  // Tell it about every event as it comes in.
  function note(raw, e, now = Date.now()) {
    if (typeof raw.cwd !== 'string' || !path.isAbsolute(raw.cwd)) return;
    const root = findRoot(raw.cwd), repo = mainRepo(root);
    let p = projects.get(repo);
    // After a quiet time, what changed meanwhile was not an agent's work.
    if (!p || isOver(p, now)) projects.set(repo, (p = { from: now, due: now + every, missed: new Map(), sessions: new Set() }));
    if (now - p.last > linger) p.due = Math.min(p.due, now + every); // quiet until now
    Object.assign(p, { root, project: e.project, sid: e.sid, last: now });
    if (e.ev === 'SessionEnd') p.sessions.delete(e.sid); else p.sessions.add(e.sid);
    if (/^(Stop|StopFailure|Interrupt|SessionEnd)$/.test(e.ev)) p.due = Math.min(p.due, now + after);
  }

  async function look(p, now) {
    const start = Date.now();
    const files = await changedAnywhere(p.root, p.from, p.missed).catch(() => null);
    const took = Date.now() - start;
    p.due = now + took + Math.max(now - p.last > linger ? quiet : every, took * share);
    if (!files || closed) return;
    p.from = start - 50; // a clock may be a little behind for files
    if (files.length) found({ ts: Math.max(start, ...files.map(c => c.at)), ev: 'Changed', sid: p.sid, project: p.project, files });
  }

  // Call this every few seconds. `busy` says whether an agent works on a project,
  // as a long command says nothing until it ends.
  function tick(busy = () => false, now = Date.now()) {
    if (looking || closed) return looking;
    for (const [repo, p] of projects) {
      if (busy(p.project)) p.last = now;
      if (isOver(p, now)) { projects.delete(repo); continue; }
      if (now < p.due) continue;
      looking = look(p, now).finally(() => { looking = null; });
      return looking;
    }
    return null;
  }

  return { note, tick, close: () => { closed = true; } };
}
