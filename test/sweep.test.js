// However an agent changes a file of the project, its building goes up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createTown } from '../src/server.js';
import { changedAnywhere, checkouts, createSweeper } from '../src/sweep.js';

const OLD = new Date(Date.now() - 3600e3), wait = ms => new Promise(r => setTimeout(r, ms));
const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_DATE: OLD.toISOString(), GIT_COMMITTER_DATE: OLD.toISOString() } });
const put = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };

// A project with a worktree beside it, and a town that looks every moment.
function setUp(sweep = { every: 60, after: 10, tick: 15, share: 1 }) {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'town-sweep-'))), dir = path.join(top, 'shop'), wt = path.join(top, 'elsewhere', 'feature');
  fs.mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  put(dir, 'a.js', 'one\n'); put(dir, '.gitignore', 'secret.txt\n');
  git(dir, 'add', '.'); git(dir, 'commit', '-qm', 'start'); git(dir, 'worktree', 'add', '-q', wt);
  const town = createTown({ persist: false, sweep });
  const tell = (hook_event_name, more = {}) => town.ingest({ hook_event_name, session_id: 's', cwd: dir, ...more });
  const has = async file => { for (let i = 0; i < 150; i++) { const b = town.state.projects.shop?.buildings[file]; if (b?.edits) return b; await wait(20); } return null; };
  return { dir, wt, town, tell, has };
}

test('every checkout of a repository is found, from any of them; a plain folder is just itself', async () => {
  const { dir, wt, town } = setUp();
  assert.deepEqual([(await checkouts(dir)).sort(), (await checkouts(wt)).sort()], [[wt, dir].sort(), [wt, dir].sort()]);
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'town-plain-'));
  assert.deepEqual(await checkouts(plain), [plain]);
  await town.close();
});

test('work counts whichever way it is done, in any worktree', async () => {
  const { dir, wt, town, tell, has } = setUp();
  tell('UserPromptSubmit', { prompt: 'go' });
  await wait(40);
  put(wt, 'by-full-path.js', 'a\nb\n'); // no command said a word about the worktree
  assert.ok(await has('by-full-path.js'));
  put(dir, 'src/by-a-tool.js', 'a\n');
  assert.ok(await has('src/by-a-tool.js'));
  tell('Stop');
  spawn(process.execPath, ['-e', `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(path.join(wt, 'left-running.js'))}, 'x'), 150)`]);
  assert.ok(await has('left-running.js'), 'after the reply was done');
  assert.equal(town.state.sessions.s.status, 'done', 'and the worker stays home');
  put(dir, 'secret.txt', 'x'); put(dir, 'last.js', 'x');
  assert.ok(await has('last.js'));
  assert.equal(town.state.projects.shop.buildings['secret.txt'], undefined);
  assert.equal(town.state.projects.shop.buildings['a.js'], undefined, 'a file nobody changed');
  await town.close();
});

test('nothing counts twice, and a second change counts again', async () => {
  const { dir, town, tell, has } = setUp();
  tell('UserPromptSubmit', { prompt: 'go' });
  await wait(40);
  put(dir, 'new.js', 'a\nb\n');
  tell('PostToolUse', { tool_name: 'Write', tool_use_id: '1', tool_input: { file_path: path.join(dir, 'new.js'), content: 'a\nb\n' } });
  await wait(400);
  assert.equal((await has('new.js')).edits, 1);
  put(dir, 'new.js', 'a\nb\nc\n');
  for (let i = 0; i < 100 && town.state.projects.shop.buildings['new.js'].edits < 2; i++) await wait(20);
  await wait(300);
  assert.equal(town.state.projects.shop.buildings['new.js'].edits, 2);
  await town.close();
});

test('a checkout git could not read for a moment is looked at again from then on', async () => {
  const { dir, wt, town } = setUp(), missed = new Map(), since = Date.now() - 20;
  put(wt, 'late.js', 'x'); put(dir, 'now.js', 'x');
  const index = git(wt, 'rev-parse', '--git-path', 'index').toString().trim(), good = fs.readFileSync(index);
  fs.writeFileSync(index, 'broken');
  assert.deepEqual((await changedAnywhere(dir, since, missed)).map(c => c.file), ['now.js']);
  fs.writeFileSync(index, good);
  assert.deepEqual((await changedAnywhere(dir, Date.now() + 1000, missed)).map(c => c.file), ['late.js']);
  assert.equal(missed.size, 0);
  await town.close();
});

test('it looks once a minute while there is work, soon after a reply, and stops in quiet times', async () => {
  const { dir, town } = setUp(), seen = [], s = createSweeper(e => seen.push(e)), t = Date.now(), e = ev => ({ ev, sid: 's', project: 'shop' });
  s.note({ cwd: dir }, e('UserPromptSubmit'), t);
  assert.equal(s.tick(() => true, t + 59_000), null);
  assert.ok(s.tick(() => true, t + 61_000));
  await s.tick();
  s.note({ cwd: dir }, e('Stop'), t + 62_000);
  assert.equal(s.tick(() => false, t + 62_500), null);
  assert.ok(await s.tick(() => false, t + 63_100) !== null);
  s.note({ cwd: dir }, e('SessionEnd'), t + 64_000);
  assert.equal(s.tick(() => false, t + 64_000 + 11 * 60_000), null, 'nobody has worked here for long');
  assert.deepEqual(seen, []);
  await town.close();
});

test('a program left running for long still counts, though its session says nothing', async () => {
  const { dir, wt, town } = setUp(), seen = [], s = createSweeper(e => seen.push(...e.files.map(c => c.file))), t = Date.now(), min = 60_000;
  const e = ev => ({ ev, sid: 's', project: 'shop' });
  s.note({ cwd: dir }, e('Stop'), t);
  await s.tick(undefined, t + 2000);
  await wait(80);
  put(wt, 'an-hour-later.js', 'x');
  await s.tick(undefined, t + 60 * min);
  assert.deepEqual(seen, ['an-hour-later.js']);
  assert.equal(s.tick(undefined, t + 62 * min), null, 'less often when it is quiet');
  assert.ok(s.tick(undefined, t + 66 * min));
  await s.tick();
  s.note({ cwd: dir }, e('UserPromptSubmit'), t + 67 * min);
  assert.ok(s.tick(undefined, t + 68.5 * min), 'and as often as before once it goes on');
  await s.tick();
  assert.equal(s.tick(undefined, t + 67 * min + 181 * min), null, 'but not for ever');
  await town.close();
});

test('what you change yourself between sessions is not the work of an agent', async () => {
  const { dir, town } = setUp(), seen = [], s = createSweeper(e => seen.push(e), { every: 0 });
  put(dir, 'mine.js', 'x');
  await wait(80);
  s.note({ cwd: dir }, { ev: 'UserPromptSubmit', sid: 's', project: 'shop' });
  await s.tick(() => true);
  assert.deepEqual(seen, []);
  await town.close();
});
