import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { changedFiles, commandChanges, foldersIn } from '../src/changes.js';
import { normalize } from '../src/normalize.js';
import { apply, emptyState } from '../src/town.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'agent-arcadia.js');
const OLD = new Date(Date.now() - 3600e3);
const git = (dir, args, env = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe', env: { ...process.env, ...env } });
const put = (dir, file, text = 'x', when) => { const f = path.join(dir, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); if (when) fs.utimesSync(f, when, when); };
const names = async (dir, since) => (await changedFiles(dir, since)).map(c => c.file).sort();
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-changes-'));
  git(dir, ['init', '-q', '-b', 'main']);
  for (const f of ['src/a.js', 'src/b.js', 'gone.js']) put(dir, f, 'one', OLD);
  put(dir, '.gitignore', 'secret/\n', OLD);
  git(dir, ['add', '.']);
  const past = OLD.toISOString();
  git(dir, ['commit', '-qm', 'start'], { GIT_AUTHOR_DATE: past, GIT_COMMITTER_DATE: past });
  return dir;
}

test('finds files a command edited, created or already committed, and nothing else', async () => {
  const dir = repo(), since = Date.now() - 1500;
  put(dir, 'src/b.js', 'dirty from before', OLD);
  put(dir, 'src/a.js', 'two');
  put(dir, 'docs/naïve plan.md');
  put(dir, 'secret/key.txt'); put(dir, 'node_modules/x/i.js'); put(dir, 'package-lock.json');
  fs.rmSync(path.join(dir, 'gone.js'));
  assert.deepEqual(await names(dir, since), ['docs/naïve plan.md', 'src/a.js']);
  git(dir, ['add', 'src/a.js', 'docs']); git(dir, ['commit', '-qm', 'work']);
  assert.deepEqual(await names(dir, since), ['docs/naïve plan.md', 'src/a.js']);
});

test('switching branches and pulling older work do not count', async () => {
  const dir = repo();
  git(dir, ['checkout', '-qb', 'other']);
  put(dir, 'src/a.js', 'other'); put(dir, 'src/new.js');
  const past = new Date(Date.now() - 60e3).toISOString();
  git(dir, ['add', '-A']); git(dir, ['commit', '-qm', 'older'], { GIT_AUTHOR_DATE: past, GIT_COMMITTER_DATE: past });
  git(dir, ['checkout', '-q', 'main']);
  const since = Date.now() - 1500;
  git(dir, ['checkout', '-q', 'other']);
  assert.deepEqual(await names(dir, since), []);
  git(dir, ['checkout', '-q', 'main']);
  git(dir, ['cherry-pick', 'other']); // a new commit now, of work done earlier
  assert.deepEqual(await names(dir, since), []);
});

test('unpacking a big folder does not flood the town', async () => {
  const dir = repo(), since = Date.now() - 1500;
  for (let i = 0; i < 80; i++) put(dir, `pack/f${i}.js`);
  assert.deepEqual(await names(dir, since), []);
});

test('works in a folder without git, but never searches a home folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-plain-'));
  put(dir, 'old.txt', 'x', OLD); put(dir, 'app/new.py'); put(dir, '.cache/x'); put(dir, 'venv/lib.py');
  assert.deepEqual(await names(dir, Date.now() - 1500), ['app/new.py']);
  const home = process.env.HOME;
  process.env.HOME = dir;
  try { assert.deepEqual(await names(dir, Date.now() - 1500), []); } finally { process.env.HOME = home; }
});

test('finds the folders a command goes to, and leaves alone what it cannot know', () => {
  const at = c => foldersIn(c, '/w/shop');
  assert.deepEqual(at('cd /w/shop-b; ls'), ['/w/shop-b']);
  assert.deepEqual(at('cd ../shop-b && cd src && make'), ['/w/shop-b', '/w/shop-b/src']);
  assert.deepEqual(at(`cd "/w/a b" && (cd '/w/c d'; x); cd /w/e\\ f`), ['/w/a b', '/w/c d', '/w/e f']);
  assert.deepEqual(at('git -C ../shop-b commit -m x; cd src'), ['/w/shop-b', '/w/shop/src']);
  assert.deepEqual(at('cd ~/x; cd $HOME/y'), [path.join(os.homedir(), 'x'), path.join(os.homedir(), 'y')]);
  assert.deepEqual(at('cd $DIR; cd `pwd`; cd -; cd; abcd /x; echo hi'), []);
  assert.deepEqual([foldersIn(undefined, '/w'), foldersIn('cd /x', undefined)], [[], ['/x']]);
});

test('work in another worktree of the same repository counts, and in another repository does not', async () => {
  const dir = repo(), wt = `${dir}-feature`, other = repo();
  git(dir, ['worktree', 'add', '-q', wt]);
  for (const f of ['src/a.js', 'src/b.js', 'gone.js', '.gitignore']) fs.utimesSync(path.join(wt, f), OLD, OLD);
  put(wt, 'src/new.js', 'a\nb\n'); put(other, 'src/other.js');
  // A long command, so that a slow machine does not leave the files behind.
  const after = async command => (await commandChanges({ cwd: dir, ts: Date.now(), duration_ms: 60_000, tool_input: { command } })).map(c => [c.file, c.diff]);
  assert.deepEqual(await after(`cd ${wt} && ./make-it`), [['src/new.js', 2]]);
  assert.deepEqual(await after(`git -C ${wt} status`), [['src/new.js', 2]]);
  assert.deepEqual(await after('./make-it'), []);
  assert.deepEqual(await after(`cd ${other} && ./make-it`), []);
  assert.deepEqual(await after('cd /no/such/folder && ./make-it'), []);
  // The same file in both is one building: the last change counts.
  put(dir, 'src/new.js', 'a\n', new Date(fs.statSync(path.join(wt, 'src/new.js')).mtimeMs - 1000));
  assert.deepEqual(await after(`cd ${wt} && ./make-it`), [['src/new.js', 2]]);
});

let clock = 1e12;
const run = (files, { ok = true, test: isTest = false } = {}) => ({ ts: (clock += 1000), ev: ok ? 'PostToolUse' : 'PostToolUseFailure', kind: 'run', test: isTest, sid: 'a', project: 'shop', files: files.map(file => ({ file, at: clock - 100 })) });

test('a command builds what it changed, then its result lights or burns it', () => {
  const s = emptyState(3);
  apply(s, run(['src/a.js', 'src/b.js'], { test: true }));
  const { buildings: b, stats } = s.projects.shop;
  assert.deepEqual([b['src/a.js'].floors, b['src/a.js'].lit, stats.edits], [1, true, 2]);
  apply(s, run(['src/b.js'], { ok: false, test: true }));
  assert.deepEqual([b['src/b.js'].edits, b['src/b.js'].fire, b['src/a.js'].fire], [2, true, false]);
});

test('an edit is not counted again by the command that follows it', () => {
  const s = emptyState(3), ts = (clock += 1000);
  apply(s, { ts, ev: 'PostToolUse', kind: 'write', file: 'a.js', sid: 'a', project: 'shop' });
  const again = { ...run([]), files: [{ file: 'a.js', at: ts - 50 }] };
  apply(s, again); apply(s, { ...again, ts: ts + 5000 });
  assert.equal(s.projects.shop.buildings['a.js'].edits, 1);
});

test('paths that leave the project are refused, and the command is not kept', () => {
  const e = normalize({ hook_event_name: 'PostToolUse', session_id: 's', cwd: '/tmp/x', tool_name: 'Bash', tool_input: { command: 'echo hunter2 > ok.txt' }, town_changed: [{ file: '../etc/passwd', at: 1 }, { file: '/abs', at: 1 }, { file: 'ok.txt', at: 1, extra: 'no' }, null] });
  assert.deepEqual(e.files, [{ file: 'ok.txt', at: 1 }]);
  assert.ok(!JSON.stringify(e).includes('hunter2'));
});

test('the hook reports changed files even while the town is closed', async () => {
  const dir = repo(), home = fs.mkdtempSync(path.join(os.tmpdir(), 'at-home-'));
  put(dir, 'src/a.js', 'from a script');
  const out = await new Promise(resolve => {
    const c = spawn(process.execPath, [BIN, 'hook'], { env: { ...process.env, AGENT_ARCADIA_PORT: '1', AGENT_ARCADIA_HOME: home } });
    let o = ''; c.stdout.on('data', d => (o += d)); c.stderr.on('data', d => (o += d)); c.on('close', code => resolve([code, o]));
    c.stdin.end(JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's', cwd: path.join(dir, 'src'), tool_name: 'Bash', tool_input: { command: 'x' }, duration_ms: 100 }));
  });
  assert.deepEqual(out, [0, '']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'inbox.jsonl'), 'utf8')).town_event.files.map(c => c.file), ['src/a.js']);
});
