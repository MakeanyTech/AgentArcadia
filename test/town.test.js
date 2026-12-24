import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, emptyState, districtOf, floorsFor, isRoad, rest, QUIET_MS } from '../src/town.js';

let clock = 1_000_000;
const ev = (ev, extra = {}) => ({ ts: (clock += 1000), ev, sid: 's1', project: 'shop', ...extra });
const write = (file, phase = 'PostToolUse') => ev(phase, { tool: 'Edit', kind: 'write', file });
const run = (ok, test = true) => ev(ok ? 'PostToolUse' : 'PostToolUseFailure', { tool: 'Bash', kind: 'run', test });
const play = (...events) => events.reduce((s, e) => apply(s, e), emptyState());

test('districts group files by their top folder', () => {
  assert.equal(districtOf('src/auth/session.ts'), 'src/auth');
  assert.equal(districtOf('db/migrations/014.sql'), 'db');
  assert.equal(districtOf('README.md'), '(root)');
  assert.equal(districtOf('src/index.ts'), 'src');
});

test('buildings grow with edits and stop at the floor cap', () => {
  assert.deepEqual([0, 39, 40, 159, 160, 360, 640, 1959, 1960].map(floorsFor), [1, 1, 2, 2, 3, 4, 5, 7, 8]);
  assert.equal(floorsFor(1e6), 8);
});

test('writing a file raises a building that grows', () => {
  const s = play(ev('UserPromptSubmit', { prompt: 'add reset' }), { ...write('src/auth/reset.ts'), lines: 12 }, { ...write('src/auth/reset.ts'), lines: 20 });
  const b = s.projects.shop.buildings['src/auth/reset.ts'];
  assert.equal(b.edits, 2);
  assert.equal(b.floors, 2);
  assert.equal(s.projects.shop.stats.edits, 2);
  assert.equal(s.sessions.s1.task, 'add reset');
});

test('buildings never sit on roads or the plaza, and never overlap', () => {
  const files = Array.from({ length: 120 }, (_, i) => `dir${i % 7}/f${i}.ts`);
  const s = play(...files.map(f => write(f)));
  const spots = new Set();
  for (const b of Object.values(s.projects.shop.buildings)) {
    assert.ok(!isRoad(b.x, b.y), `${b.file} on a road`);
    assert.ok(Math.abs(b.x) > 2 || Math.abs(b.y) > 2, `${b.file} on the plaza`);
    const k = `${b.x},${b.y}`;
    assert.ok(!spots.has(k), `${b.file} overlaps`);
    spots.add(k);
  }
  assert.equal(spots.size, 120);
});

test('the same events always build the same town', () => {
  const files = ['src/a/x.ts', 'src/b/y.ts', 'docs/z.md', 'src/a/w.ts'];
  const layout = s => Object.values(s.projects.shop.buildings).map(({ file, x, y, floors, district }) => ({ file, x, y, floors, district }));
  const a = play(...files.map(f => write(f)));
  const b = play(...files.map(f => write(f)));
  assert.deepEqual(layout(a), layout(b));
});

test('files in one folder cluster near their district', () => {
  const s = play(...['src/a/1.ts', 'src/b/1.ts', 'src/a/2.ts', 'src/a/3.ts'].map(f => write(f)));
  const p = s.projects.shop;
  const [ax, ay] = p.districts['src/a'].anchor;
  for (const f of ['src/a/1.ts', 'src/a/2.ts', 'src/a/3.ts']) {
    const b = p.buildings[f];
    assert.ok(Math.max(Math.abs(b.x - ax), Math.abs(b.y - ay)) <= 2, `${f} is far from its district`);
  }
});

test('a failing test starts a fire, and a passing one puts it out and lights the windows', () => {
  let s = play(ev('UserPromptSubmit'), write('src/auth/reset.ts'), run(false));
  const p = s.projects.shop;
  assert.equal(p.buildings['src/auth/reset.ts'].fire, true);
  assert.equal(p.stats.fires, 1);
  s = apply(s, run(true));
  assert.equal(p.buildings['src/auth/reset.ts'].fire, false);
  assert.equal(p.buildings['src/auth/reset.ts'].lit, true);
  assert.equal(p.stats.greens, 1);
});

test('a failure before any edit sets the forge on fire', () => {
  let s = play(ev('UserPromptSubmit'), run(false, false));
  assert.equal(s.projects.shop.forgeFire, true);
  s = apply(s, run(true, false));
  assert.equal(s.projects.shop.forgeFire, false);
});

test('tool use moves the worker around town', () => {
  let s = play(ev('PreToolUse', { tool: 'Read', kind: 'read' }));
  assert.equal(s.sessions.s1.at.type, 'library');
  s = apply(s, ev('PreToolUse', { tool: 'Bash', kind: 'run' }));
  assert.equal(s.sessions.s1.at.type, 'forge');
  s = apply(s, write('src/x.ts', 'PreToolUse'));
  assert.deepEqual(s.sessions.s1.at, { type: 'building', file: 'src/x.ts' });
});

test('permission prompts mark the agent as needing you, and Stop counts a finished run once', () => {
  let s = play(ev('UserPromptSubmit', { prompt: 'migrate' }), ev('Notification', { ntype: 'permission_prompt' }));
  assert.equal(s.sessions.s1.status, 'needs-you');
  s = apply(s, ev('Notification', { ntype: 'idle_prompt' }));
  assert.equal(s.sessions.s1.status, 'needs-you');
  s = apply(s, ev('Stop'));
  s = apply(s, ev('Stop'));
  assert.equal(s.sessions.s1.status, 'done');
  assert.equal(s.projects.shop.stats.runs, 1);
});

test('SessionEnd removes the worker and stale sessions are cleaned up', () => {
  let s = play(ev('SessionStart'), ev('SessionEnd'));
  assert.equal(s.sessions.s1, undefined);
  s = apply(emptyState(), { ts: 1, ev: 'SessionStart', sid: 'old', project: 'shop' });
  s = apply(s, { ts: 1 + 7 * 3600 * 1000, ev: 'SessionStart', sid: 'new', project: 'shop' });
  assert.equal(s.sessions.old, undefined);
  assert.ok(s.sessions.new);
});

test('the feed keeps only the latest entries', () => {
  const s = play(...Array.from({ length: 100 }, (_, i) => write(`f${i}.ts`)));
  assert.equal(s.feed.length, 60);
});

test('an answered question stops the waving, also when only the result is heard of', () => {
  const ask = ev('Notification', { ntype: 'permission_prompt' });
  let s = play(ev('UserPromptSubmit', { prompt: 'go' }), ev('PreToolUse', { tool: 'Bash', kind: 'run', test: true }), ask);
  assert.equal(apply(structuredClone(s), write('a.ts')).sessions.s1.status, 'needs-you', 'another tool ending is not an answer');
  assert.equal(apply(structuredClone(s), run(true)).sessions.s1.status, 'working');
  assert.equal(apply(s, run(false)).sessions.s1.status, 'working');
});

test('an agent that goes on by itself keeps its task', () => {
  const s = play(ev('UserPromptSubmit', { prompt: 'fix it' }), write('a.ts'), ev('Stop'), ev('UserPromptSubmit', { auto: true }));
  assert.deepEqual([s.sessions.s1.status, s.sessions.s1.task, s.sessions.s1.touched], ['working', 'fix it', ['a.ts']]);
  assert.equal(s.feed.filter(f => f.kind === 'task').length, 1);
});

test('a notice of being idle sends a worker home, but not one that was just done', () => {
  const idle = () => ev('Notification', { ntype: 'idle_prompt' });
  let s = play(ev('PreToolUse', { tool: 'Bash', kind: 'run' }), idle());
  assert.deepEqual([s.sessions.s1.status, s.sessions.s1.at], ['idle', { type: 'home' }]);
  s = apply(apply(s, ev('Stop')), idle());
  assert.equal(s.sessions.s1.status, 'done');
  clock += 60_000;
  assert.equal(apply(s, idle()).sessions.s1.status, 'idle');
});

test('a worker nobody hears from goes home, later when a command may still be running', () => {
  const s = play(ev('UserPromptSubmit', { prompt: 'think' })), last = s.sessions.s1.last;
  assert.equal(rest(s, last + QUIET_MS.thinking - 1), false);
  assert.equal(rest(s, last + QUIET_MS.thinking), true);
  assert.deepEqual([s.sessions.s1.status, s.sessions.s1.at], ['idle', { type: 'home' }]);
  apply(s, ev('PreToolUse', { tool: 'Bash', kind: 'run' }));
  const at = s.sessions.s1.last;
  assert.equal(rest(s, at + QUIET_MS.thinking), false);
  assert.equal(rest(s, at + QUIET_MS.tool), true);
  apply(s, ev('Notification', { ntype: 'permission_prompt' }));
  assert.equal(rest(s, clock + 5 * QUIET_MS.tool), false, 'it still waits for you');
});

test('a fire whose session is gone goes out with the next success, but not one another agent still has', () => {
  const other = e => ({ ...e, sid: 's2' });
  let s = play(write('a.ts'), run(false), other(write('b.ts')), other(run(false)), ev('SessionEnd'));
  const burning = () => Object.values(s.projects.shop.buildings).filter(b => b.fire).map(b => b.file);
  assert.deepEqual(burning(), ['a.ts', 'b.ts']);
  s = apply(s, { ...run(true, false), sid: 's3' });
  assert.deepEqual(burning(), ['b.ts']);
  assert.equal(s.feed.at(-1).text, 'Fire is out');
  s = apply(s, other(run(true)));
  assert.deepEqual(burning(), []);
  // Forgotten after hours of silence, though the same session goes on.
  s = play(run(false));
  clock += 7 * 3600_000;
  s = apply(s, run(true));
  assert.equal(s.projects.shop.forgeFire, false);
});
