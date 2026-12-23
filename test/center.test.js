import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, creditPast, emptyState, stagesOf } from '../src/town.js';
import { summarize, snapshot } from '../src/replay.js';
import { plazaOf } from '../src/style.js';

const DAY = 24 * 60 * 60 * 1000, NOON = new Date(2026, 0, 5, 12).getTime();
let clock = NOON;
const at = (ev, more = {}) => ({ ts: (clock += 1000), ev, sid: 's1', project: 'shop', ...more });
const ask = () => at('UserPromptSubmit', { prompt: 'hi' });
const used = kind => at('PostToolUse', { tool: 'X', kind });
const reply = (reads = 0, runs = 0) => [ask(), ...Array.from({ length: reads }, () => used('read')), ...Array.from({ length: runs }, () => used('run')), at('Stop')];
const play = (events, s = emptyState(7)) => events.reduce((q, e) => apply(q, e), s);
const shop = s => s.projects.shop;

test('reading grows the library, commands the forge and replies the tree, but not buildings', () => {
  const s = play([...reply(10), ...reply(0, 10), ...reply(), ...reply(), ...reply()]);
  assert.deepEqual(stagesOf(shop(s)), { library: 2, forge: 2, tree: 2 });
  assert.equal(Object.keys(shop(s).buildings).length, 0);
  const news = s.feed.map(f => f.text);
  for (const text of ['The library grew', 'The forge grew', 'A tree was planted in the square']) assert.equal(news.filter(n => n === text).length, 1, text);
});

test('one long reply, or a day of many, counts for only so much', () => {
  const s = play([...reply(300, 300), at('Stop')]);
  assert.deepEqual([shop(s).center.reads, shop(s).center.commands, shop(s).center.replies], [10, 10, 1]);
  for (let i = 0; i < 40; i++) play(reply(), s);
  assert.equal(shop(s).center.replies, 10);
  clock += DAY;
  play(reply(), s);
  assert.equal(shop(s).center.replies, 11);
});

test('failed commands, edits and starting a session do not count', () => {
  const s = play([at('SessionStart'), ask(), at('PreToolUse', { kind: 'read' }), at('PostToolUseFailure', { kind: 'run' }), at('PostToolUse', { kind: 'write', file: 'a.js' })]);
  assert.deepEqual([shop(s).center.reads, shop(s).center.commands, shop(s).center.replies], [0, 0, 0]);
});

test('an older town gets credit for its past, once, and keeps everything else', () => {
  clock = NOON;
  const events = [...reply(10, 10), ...reply(10), ...reply(), { ...ask(), project: 'gone', sid: 's2' }];
  const now = play(events), old = JSON.parse(JSON.stringify(now));
  for (const p of Object.values(old.projects)) delete p.center;
  delete old.projects.gone;
  const before = JSON.stringify({ ...old.projects.shop, center: 0 });
  assert.equal(creditPast(old, () => events), true);
  assert.deepEqual(shop(old).center, shop(now).center);
  assert.equal(JSON.stringify({ ...old.projects.shop, center: 0 }), before);
  assert.equal(old.projects.gone, undefined);
  assert.equal(creditPast(old, () => assert.fail('read the history again')), false);
});

test('the server credits the past when it starts, without counting waiting events twice', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-')), was = process.env.AGENT_ARCADIA_HOME;
  process.env.AGENT_ARCADIA_HOME = dir;
  try {
    clock = NOON;
    const events = reply(4), s = play(events);
    delete shop(s).center;
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(s));
    fs.writeFileSync(path.join(dir, 'events.jsonl'), events.map(e => JSON.stringify(e) + '\n').join('') + 'broken\n');
    const { appendInbox } = await import('../src/store.js'), { createTown } = await import('../src/server.js');
    appendInbox({ hook_event_name: 'PostToolUse', session_id: 's1', tool_use_id: 'w1', town_event: used('read') });
    await createTown().close();
    const read = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).projects.shop.center;
    assert.equal(read().reads, 5);
    await createTown().close();
    assert.equal(read().reads, 5);
  } finally {
    if (was === undefined) delete process.env.AGENT_ARCADIA_HOME; else process.env.AGENT_ARCADIA_HOME = was;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a replay tells what grew in the middle of town', () => {
  clock = NOON;
  const s = play(reply()), was = snapshot(s, 'shop').projects.shop;
  for (let i = 0; i < 4; i++) play(reply(10), s);
  assert.equal(summarize(was, shop(s)).text, 'the library grew · a tree was planted');
});

test('nothing tall stands in front of the town tree', () => {
  for (let seed = 1; seed < 300; seed++) {
    const { home, library, forge, park } = plazaOf({ seed });
    assert.deepEqual(park, [1, 1]);
    assert.equal(new Set([home, library, forge, park].map(String)).size, 4);
  }
});
