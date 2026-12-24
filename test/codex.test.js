import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { asksYou, codex, patchFiles, onlyReads, outcomeIn, translate } from '../src/agents/codex.js';
import { createTown } from '../src/server.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'agent-arcadia.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'at-codex-'));
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const PATCH = '*** Begin Patch\n*** Add File: src/new.js\n+SECRET\n+b\n*** Update File: old.js\n*** Move to: moved.js\n@@ x\n ctx\n-a\n-b\n+c\n*** Delete File: gone.js\n*** End Patch';

// Lines as Codex 0.174 writes them to its session file.
const item = (id, code, secs = 0) => JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id, status: code ? 'failed' : 'completed', aggregated_output: 'SECRET', exit_code: code, duration: { secs, nanos: 5e8 } } } });
const told = (id, code) => JSON.stringify({ type: 'response_item', payload: { type: 'function_call_output', call_id: id, output: `Chunk ID: 1\nWall time: 1.2500 seconds\nProcess exited with code ${code}\nOutput:\nProcess exited with code 9\n` } });

function session(lines = []) {
  const dir = tmp(), cwd = path.join(dir, 'shop'), log = path.join(dir, 'rollout.jsonl');
  fs.mkdirSync(cwd);
  fs.writeFileSync(log, lines.join('\n') + '\n');
  const base = { session_id: 's', turn_id: 't', transcript_path: log, cwd, model: 'm', permission_mode: 'default', ts: Date.now() };
  return { dir, cwd, log, ev: (hook_event_name, more) => ({ ...base, hook_event_name, ...more }), sh: (id, command, ev = 'PostToolUse') => ({ ...base, hook_event_name: ev, tool_name: 'Bash', tool_use_id: id, tool_input: { command }, tool_response: 'SECRET' }) };
}

test('a patch becomes one edit per file, with its lines counted and its text dropped', async () => {
  assert.deepEqual(patchFiles(PATCH), [{ file: 'src/new.js', created: true, add: 2, del: 0 }, { file: 'moved.js', created: false, add: 1, del: 2 }]);
  const s = session(), raw = ev => s.ev(ev, { tool_name: 'apply_patch', tool_use_id: 'p', tool_input: { command: PATCH }, tool_response: 'SECRET' });
  const town = createTown({ persist: false });
  assert.equal((await translate(raw('PreToolUse'))).length, 1);
  const done = await translate(raw('PostToolUse'));
  assert.doesNotMatch(JSON.stringify(done), /SECRET/);
  const events = [...done, ...done].map(e => town.ingest(e));
  assert.deepEqual(events.slice(0, 2).map(e => [e.file, e.lines, e.created]), [['src/new.js', 2, true], ['moved.js', 2, undefined]]);
  assert.deepEqual(Object.values(town.state.projects.shop.buildings).map(b => b.edits), [1, 1], 'counted once though reported twice');
});

test('commands that only look are reading; anything that might write is not', () => {
  for (const c of ['cat a.js', 'rg -n "a|b > c" src | head -5', "sed -n '1,80p' x.js", 'cd src && ls -la', 'git diff --stat 2>/dev/null', 'find . -name "*.js" 2>&1 | sort']) assert.equal(onlyReads(c), true, c);
  for (const c of ['echo hi', 'cat a > b', 'sed -i s/a/b/ x', "sed -n -i p x", 'find . -delete', 'find . -exec rm {} +', 'ls && npm test', 'cat $(make)', "cat <<'E' | apply_patch", 'git commit -m x', 'sort -o a a', 'xargs rm', '', undefined]) assert.equal(onlyReads(c), false, String(c));
});

test('how a command ended is read from the session file, in both of its formats', () => {
  assert.deepEqual(outcomeIn([item('a', 0, 2), item('b', 3)].join('\n'), 'a'), { code: 0, ms: 2500 });
  assert.deepEqual(outcomeIn(told('a', 4), 'a'), { code: 4, ms: 1250 });
  assert.equal(outcomeIn([item('b', 3), item('a', 1).slice(0, -9)].join('\n'), 'a'), null);
});

test('passing tests light up, failing ones burn, and an unknown end does neither', async () => {
  const s = session([item('ok', 0), item('bad', 1), item('none', 1)]), town = createTown({ persist: false });
  const go = async raw => { for (const e of await translate(raw, { waitMs: 60 })) town.ingest(e); };
  const b = () => town.state.projects.shop.buildings['src/new.js'];
  await go(s.ev('UserPromptSubmit', { prompt: 'go' }));
  await go(s.ev('PostToolUse', { tool_name: 'apply_patch', tool_use_id: 'p', tool_input: { command: PATCH.split('*** Update')[0] } }));
  await go(s.sh('lost', 'npm test'));
  assert.deepEqual([!!b().lit, !!b().fire], [false, false]);
  await go(s.sh('bad', 'npm test'));
  assert.deepEqual([!!b().lit, !!b().fire], [false, true]);
  await go(s.sh('lost2', 'npm test'));
  assert.equal(b().fire, true, 'a fire is not put out by a guess');
  await go(s.sh('none', 'rg nothing')); // finds nothing, exits 1
  assert.equal(town.state.projects.shop.stats.fires, 1);
  assert.equal(town.state.projects.shop.center.reads, 1);
  await go(s.sh('ok', 'npm test'));
  assert.deepEqual([!!b().lit, !!b().fire], [true, false]);
});

test('an exit code that is written a moment later is waited for', async () => {
  const s = session();
  setTimeout(() => fs.appendFileSync(s.log, item('late', 2) + '\n'), 120);
  assert.equal((await translate(s.sh('late', 'make')))[0].hook_event_name, 'PostToolUseFailure');
});

test('asking for permission waves, and stopping Codex yourself just goes quiet', async () => {
  const s = session(), town = createTown({ persist: false });
  const go = async raw => { for (const e of await translate(raw, { waitMs: 0 })) town.ingest(e); return town.state.sessions.s.status; };
  assert.equal(await go(s.sh('x', 'make', 'PreToolUse')), 'working');
  assert.equal(await go(s.ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'SECRET' } })), 'needs-you');
  assert.equal(await go(s.ev('Interrupt')), 'idle');
  assert.equal(town.state.projects.shop.stats.runs, 0);
  assert.equal(await go(s.ev('Stop')), 'done');
});

test('the hook says nothing and saves no contents while the town is closed', () => {
  const s = session([item('c', 0)]), home = path.join(s.dir, 'home');
  const run = raw => spawnSync(process.execPath, [BIN, 'hook', '--agent', 'codex'], { input: typeof raw === 'string' ? raw : JSON.stringify(raw), encoding: 'utf8', env: { ...process.env, AGENT_ARCADIA_HOME: home, AGENT_ARCADIA_PORT: '1' } });
  fs.writeFileSync(path.join(s.cwd, 'made.txt'), 'x');
  for (const raw of [s.sh('c', 'echo SECRET > made.txt'), s.ev('PostToolUse', { tool_name: 'apply_patch', tool_use_id: 'p', tool_input: { command: PATCH } }), s.ev('Stop', { last_assistant_message: 'SECRET' }), 'not json']) {
    const r = run(raw);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  }
  const saved = fs.readFileSync(path.join(home, 'inbox.jsonl'), 'utf8');
  assert.match(saved, /made\.txt/);
  assert.match(saved, /moved\.js/);
  assert.doesNotMatch(saved, /SECRET/);
});

test('install --agent codex sets up its hooks file, and uninstall clears every agent', () => {
  const home = tmp(), dir = path.join(home, '.codex'), file = path.join(dir, 'hooks.json');
  const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: dir, AGENT_ARCADIA_PORT: '1' } });
  const mine = { hooks: [{ type: 'command', command: 'echo mine' }] };
  fs.mkdirSync(dir);
  fs.writeFileSync(file, JSON.stringify({ hooks: { Stop: [mine] } }));
  assert.match(cli('install').stdout, /install --agent codex/);
  assert.match(cli('install', '--agent', 'codex').stdout, /\/hooks/);
  cli('install', '--agent', 'codex');
  const { hooks } = read(file);
  assert.deepEqual(Object.keys(hooks).sort(), [...codex.events].sort());
  assert.deepEqual([hooks.Stop.length, hooks.PreToolUse.length, hooks.SessionEnd[0].hooks[0].timeout], [2, 1, 3]);
  assert.match(hooks.PreToolUse[0].hooks[0].command, / hook --agent codex$/);
  assert.match(cli('status').stdout, /Codex: installed/);
  assert.equal(cli('install', '--agent', 'nope').status, 1);
  cli('uninstall');
  assert.deepEqual(read(file), { hooks: { Stop: [mine] } });
  assert.equal(read(path.join(home, '.claude/settings.json')).hooks, undefined);
});

test('questions a model answers for you, and prompts of the app itself, are left out', async () => {
  const turn = who => JSON.stringify({ type: 'turn_context', payload: { approvals_reviewer: who } });
  assert.equal(asksYou(''), true);
  assert.equal(asksYou(turn('auto_review') + turn('user')), true);
  const s = session([turn('user'), turn('auto_review')]), ask = s.ev('PermissionRequest', { tool_name: 'Bash', tool_input: {} });
  assert.deepEqual(await translate(ask, { waitMs: 0 }), []);
  fs.appendFileSync(s.log, turn('user') + '\n');
  assert.equal((await translate(ask, { waitMs: 0 })).length, 1);
  assert.deepEqual(await translate(s.ev('UserPromptSubmit', { prompt: 'This is an app-generated request. Suggest…' })), []);
  assert.equal((await translate(s.ev('UserPromptSubmit', { prompt: 'hi' }))).length, 1);
});
