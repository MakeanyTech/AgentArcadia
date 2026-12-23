import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createTown } from '../src/server.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'agent-arcadia.js');
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-')), NAME = path.basename(cwd);
const everything = dir => fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
const within = async (home, run) => {
  const had = process.env.AGENT_ARCADIA_HOME;
  process.env.AGENT_ARCADIA_HOME = home;
  try { await run(); } finally { if (had === undefined) delete process.env.AGENT_ARCADIA_HOME; else process.env.AGENT_ARCADIA_HOME = had; }
};

test('contents, commands, output and errors never reach the disk, with the town down or up', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'at-home-'));
  const base = { session_id: 's', cwd };
  const events = [
    { ...base, hook_event_name: 'UserPromptSubmit', prompt: `hello ${'long '.repeat(60)}SECRET` },
    { ...base, hook_event_name: 'PostToolUse', tool_use_id: 't1', tool_name: 'Write', tool_input: { file_path: path.join(cwd, 'a.js'), content: 'SECRET\nSECRET' }, tool_response: { type: 'create', content: 'SECRET' } },
    { ...base, hook_event_name: 'PostToolUseFailure', tool_use_id: 't2', tool_name: 'Bash', tool_input: { command: 'npm test SECRET' }, error: 'SECRET' },
    { ...base, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'SECRET' },
    { ...base, hook_event_name: 'Stop', last_assistant_message: 'SECRET' },
  ];
  for (const e of [...events, events[1]]) spawnSync(process.execPath, [BIN, 'hook'], { input: JSON.stringify(e), env: { ...process.env, AGENT_ARCADIA_HOME: home, AGENT_ARCADIA_PORT: '1' } });
  assert.match(everything(home), /a\.js/);
  assert.doesNotMatch(everything(home), /SECRET/);
  await within(home, async () => {
    const town = createTown(), p = town.state.projects[NAME];
    assert.equal(p.buildings['a.js'].edits, 1, 'counted once though it was reported twice');
    assert.equal(p.stats.fires, 1);
    assert.match(town.state.sessions.s.task, /^hello long/);
    for (const e of events) town.ingest({ ...e, tool_use_id: e.tool_use_id && `${e.tool_use_id}-live` });
    town.server.listen(0); await town.close();
    assert.doesNotMatch(everything(home), /SECRET/);
  });
});

test('error messages an older version saved are removed when the town starts', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'at-home-')), f = path.join(home, 'events.jsonl');
  const one = '{"ts":1,"ev":"Stop","sid":"s","project":"p"}', cut = '{"ts":3,"ev":"St';
  fs.writeFileSync(f, `${one}\n{"ts":2,"ev":"PostToolUseFailure","sid":"s","project":"p","kind":"run","error":"SECRET"}\n${cut}`);
  await within(home, async () => { createTown(); });
  assert.equal(fs.readFileSync(f, 'utf8'), `${one}\n{"ts":2,"ev":"PostToolUseFailure","sid":"s","project":"p","kind":"run"}\n${cut}`);
});
