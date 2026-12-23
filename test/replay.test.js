import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTown } from '../src/server.js';
import { apply } from '../src/town.js';
import { plan, summarize } from '../src/replay.js';

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-')), NAME = path.basename(cwd);
let clock = 1.8e12;
const ev = (hook_event_name, more = {}) => ({ hook_event_name, session_id: 's', cwd, ts: (clock += 20000), ...more });
const write = (f, n = 40) => ev('PostToolUse', { tool_name: 'Write', tool_input: { file_path: path.join(cwd, f), content: 'x\n'.repeat(n) } });
const run = ok => ev(ok ? 'PostToolUse' : 'PostToolUseFailure', { tool_name: 'Bash', tool_input: { command: 'npm test' }, error: ok ? undefined : 'secret output' });
const listen = town => new Promise(r => town.server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${town.server.address().port}`)));
const work = town => [write('a/one.js', 300), write('b/new.js'), run(false), write('b/new.js', 900), run(true), ev('Stop')].forEach(town.ingest);
const get = async (base, q = '') => (await fetch(`${base}/api/replay?project=${encodeURIComponent(NAME)}${q}`)).json();
const see = base => fetch(`${base}/api/seen?project=${encodeURIComponent(NAME)}`, { method: 'POST' });

function check(town, r) {
  assert.equal(r.summary, '1 new building · 1 grew taller · 1 fire, now out · tests passed');
  assert.ok(!JSON.stringify(r.events).includes('secret output'));
  let s = r.town;
  for (const e of r.events) s = apply(s, e);
  assert.deepEqual(s.projects[NAME], JSON.parse(JSON.stringify(town.state.projects[NAME])));
}

for (const persist of [true, false]) test(`a replay starts at the last look and ends exactly at the town as it is (${persist ? 'saved' : 'in memory'})`, async () => {
  const had = process.env.AGENT_ARCADIA_HOME;
  process.env.AGENT_ARCADIA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'at-home-'));
  try {
    let town = createTown({ persist }), base = await listen(town);
    town.ingest(ev('UserPromptSubmit', { prompt: 'häuser 🏝' }));
    town.ingest(write('a/one.js', 5));
    assert.equal(await get(base), null, 'never seen, so nothing to compare with');
    assert.equal((await see(base)).status, 204);
    assert.equal(await get(base), null, 'nothing happened yet');
    work(town);
    town.ingest({ ...write('x.js'), cwd: os.tmpdir() }); // another island
    check(town, await get(base));
    if (persist) { // and after the town restarts
      await town.close();
      town = createTown({ persist }); base = await listen(town);
      check(town, await get(base));
    }
    await see(base);
    assert.equal(await get(base), null, 'seen now');
    assert.equal((await fetch(`${base}/api/seen?project=nope`, { method: 'POST' })).status, 404);
    await town.close();
    if (persist) { // a deleted history leaves nothing to compare with
      fs.rmSync(path.join(process.env.AGENT_ARCADIA_HOME, 'events.jsonl'));
      town = createTown({ persist }); base = await listen(town);
      assert.equal(await get(base), null);
      await town.close();
    }
  } finally { if (had === undefined) delete process.env.AGENT_ARCADIA_HOME; else process.env.AGENT_ARCADIA_HOME = had; }
});

test('the pane gets a summary once a longer run has stopped, until the next prompt', async () => {
  const town = createTown({ persist: false }), base = await listen(town);
  const recap = async () => (await (await fetch(`${base}/api/frame?pic=0&project=${encodeURIComponent(NAME)}`)).json()).recap;
  town.ingest(ev('UserPromptSubmit', { prompt: 'go' }));
  town.ingest(write('b/new.js'));
  town.ingest(ev('Stop'));
  assert.equal(await recap(), null, 'a short run');
  town.ingest(ev('UserPromptSubmit', { prompt: 'go on' }));
  clock += 6e5;
  town.ingest(write('c/two.js'));
  assert.equal(await recap(), null, 'still working');
  town.ingest(ev('Stop'));
  assert.equal(await recap(), '1 new building');
  assert.equal((await get(base, '&since=prompt')).summary, '1 new building');
  town.ingest(ev('UserPromptSubmit', { prompt: 'thanks' }));
  assert.equal(await recap(), null);
  await town.close();
});

test('any amount of work fits in 20 seconds, in order, with time for what matters', () => {
  for (const n of [1, 10, 300, 20000]) {
    const events = Array.from({ length: n }, (_, i) => (i % 10 === 9 ? { ev: 'PostToolUseFailure', kind: 'run' } : { ev: i % 2 ? 'PostToolUse' : 'PreToolUse', kind: 'write' }));
    const { steps, length } = plan(events);
    assert.equal(steps.length, n);
    assert.ok(length <= 20 && steps.at(-1).at < length, `${n}: ${length}`);
    assert.ok(steps.every((s, i) => !i || s.at >= steps[i - 1].at));
  }
  assert.equal(summarize(null, {}), null);
});
