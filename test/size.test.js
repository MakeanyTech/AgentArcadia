import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { changedFiles } from '../src/changes.js';
import { linesChanged, normalize } from '../src/normalize.js';
import { apply, emptyState } from '../src/town.js';

const text = (n, tag = 'l') => Array.from({ length: n }, (_, i) => `${tag}${i}\n`).join('');
let clock = 1e12;
const write = (file, lines) => ({ ts: (clock += 1000), ev: 'PostToolUse', kind: 'write', file, lines, sid: 'a', project: 'shop' });
const floors = (s, f) => s.projects.shop.buildings[f].floors;

test('lines changed are counted for every write tool, and only the number is kept', () => {
  assert.equal(linesChanged({ content: text(120) }, { type: 'create', structuredPatch: [] }), 120);
  assert.equal(linesChanged({ old_string: 'a\nb\nc', new_string: 'a\nB\nc' }), 1);
  assert.equal(linesChanged({ old_string: 'a\nc', new_string: 'a\nb1\nb2\nc' }), 2);
  assert.equal(linesChanged({ old_string: 'a\nb\nc', new_string: '' }), 3);
  // The patch is exact where there is one, such as for replace_all.
  assert.equal(linesChanged({ old_string: 'x', new_string: 'y' }, { structuredPatch: [{ lines: [' k', '-x', '+y'] }, { lines: ['-x', '+y', '+z'] }] }), 3);
  assert.equal(linesChanged({ edits: [{ old_string: 'a', new_string: 'b' }, { old_string: '', new_string: 'c\nd' }] }), 3);
  assert.equal(linesChanged({ new_source: 'a\nb' }), 2);
  assert.equal(linesChanged({ file_path: 'x' }), undefined);
  const e = normalize({ hook_event_name: 'PostToolUse', session_id: 's', cwd: '/tmp/x', tool_name: 'Write', tool_input: { file_path: '/tmp/x/a.js', content: 'hunter2\nb\n' } });
  assert.equal(e.lines, 2);
  assert.ok(!JSON.stringify(e).includes('hunter2'));
});

test('a big new file starts taller, a one-line fix adds a little, one huge file cannot top the skyline', () => {
  const s = emptyState(5);
  for (const [f, n] of [['tiny', 5], ['medium', 60], ['big', 200], ['generated', 50_000]]) apply(s, write(f, n));
  assert.deepEqual(['tiny', 'medium', 'big', 'generated'].map(f => floors(s, f)), [1, 2, 3, 3]);
  apply(s, write('medium', 1));
  assert.equal(floors(s, 'medium'), 2);
  for (let i = 0; i < 60; i++) apply(s, write('medium', 25));
  assert.equal(floors(s, 'medium'), 8);
});

test('buildings from before size counted never shrink, and keep growing', () => {
  const s = emptyState(5);
  apply(s, write('old', 1));
  Object.assign(s.projects.shop.buildings.old, { edits: 17, floors: 5, work: undefined });
  delete s.projects.shop.buildings.old.work;
  apply(s, write('old', 1));
  assert.equal(floors(s, 'old'), 5);
  apply(s, write('old', 300)); apply(s, write('old', 300));
  assert.equal(floors(s, 'old'), 6);
});

test('shell edits count only the lines each command added to the change', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-size-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'pipe' });
  const put = (f, t) => fs.writeFileSync(path.join(dir, f), t);
  git('init', '-q', '-b', 'main');
  const s = emptyState(5), edits = [];
  // Runs a "command", then tells the town, and returns the work it added per file.
  const step = async fn => {
    const had = Object.fromEntries(Object.entries(s.projects.shop?.buildings || {}).map(([f, b]) => [f, b.work]));
    await new Promise(r => setTimeout(r, 60));
    const since = Date.now() - 20; fn(); // Linux can date a file a few ms early
    apply(s, { ts: Date.now(), ev: 'PostToolUse', kind: 'run', sid: 'a', project: 'shop', files: await changedFiles(dir, since) });
    const added = Object.fromEntries(Object.entries(s.projects.shop.buildings).map(([f, b]) => [f, b.work - (had[f] || 0) - 10]).filter(([, n]) => n > -10));
    edits.push(added); return added;
  };
  const body = text(100).split('\n');
  assert.deepEqual(await step(() => put('a b.js', body.join('\n'))), { 'a b.js': 100 }); // new, no commits yet
  assert.deepEqual(await step(() => { body[3] = 'x'; body.splice(50, 0, 'p', 'q'); put('a b.js', body.join('\n')); }), { 'a b.js': 2 });
  assert.deepEqual(await step(() => { git('add', '-A'); git('commit', '-qm', 'one'); }), {}); // only commits
  assert.deepEqual(await step(() => { body[7] = 'y'; body[8] = 'z'; body[9] = 'w'; put('a b.js', body.join('\n')); }), { 'a b.js': 3 });
  assert.deepEqual(await step(() => { for (let i = 20; i < 40; i++) body[i] = `new${i}`; put('a b.js', body.join('\n')); put('c.js', text(30)); git('add', '-A'); git('commit', '-qm', 'two'); }), { 'a b.js': 20, 'c.js': 30 });
  assert.deepEqual(await step(() => { body[60] = 'last'; put('a b.js', body.join('\n')); }), { 'a b.js': 1 });
  assert.deepEqual(await step(() => put('pic.png', Buffer.from([1, 0, 2, 10, 10, 10]))), { 'pic.png': 1 });
});
