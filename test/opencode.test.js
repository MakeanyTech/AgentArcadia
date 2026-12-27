import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { connect, filesOf, toolEvents, watcher } from '../src/agents/opencode-plugin.js';
import { opencode } from '../src/agents/opencode.js';
import { createTown } from '../src/server.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'agent-arcadia.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'at-opencode-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// The plugin's middle part, wired to a town: `kid` is a helper's session.
function wired() {
  const cwd = path.join(tmp(), 'shop'), town = createTown({ persist: false }), sent = [];
  fs.mkdirSync(cwd);
  const w = watcher(l => { for (const e of l) { sent.push(e); town.ingest(structuredClone(e)); } }, async id => (id === 'far' ? null : { parent: id === 'kid' ? 'top' : undefined, cwd }), 10);
  let n = 0;
  const use = async (tool, input, done, id = 'top') => { const call = `c${n++}`; w.begin(id, call, tool, input); w.finish(id, call, done); await w.settled(); };
  return { w, sent, use, town, project: () => town.state.projects.shop, status: async () => { await sleep(20); await w.settled(); return town.state.sessions.top?.status; } };
}

test('files and line counts are read from what both versions report', () => {
  const list = (...a) => filesOf(...a).map(f => [f.file, f.lines, f.created]);
  assert.deepEqual(list('write', { filePath: '/a', content: 'x\ny\n' }, { metadata: { exists: false } }), [['/a', 2, true]]);
  assert.deepEqual(list('write', { path: 'a', content: 'x' }, { output: 'Wrote file successfully: a' }), [['a', 1, false]]);
  assert.deepEqual(list('write', { path: 'a', content: '' }, { output: 'Created file successfully: a' }), [['a', 0, true]]);
  assert.deepEqual(list('edit', { oldString: 'x' }, { metadata: { filediff: { file: '/a', additions: 1, deletions: 4 } } }), [['/a', 4, false]]);
  assert.deepEqual(list('edit', { oldString: 'x' }, { metadata: { files: [{ file: 'a', status: 'modified', additions: 3, deletions: 1 }] } }), [['a', 3, false]]);
  assert.deepEqual(list('apply_patch', {}, { metadata: { files: [{ filePath: '/a', type: 'move', movePath: '/b', additions: 1, deletions: 0 }, { filePath: '/c', type: 'delete', additions: 0, deletions: 9 }, { filePath: '/d', type: 'add', additions: 2, deletions: 0 }] } }), [['/b', 1, false], ['/d', 2, true]]);
  assert.deepEqual(list('patch', {}, { metadata: { files: [{ file: 'c', status: 'deleted', additions: 0, deletions: 9 }, { file: 'd', status: 'added', additions: 2, deletions: 0 }] } }), [['d', 2, true]]);
});

test('no file contents, output or helper instructions leave OpenCode', () => {
  const all = [['write', { path: 'a', content: 'SECRET' }], ['edit', { path: 'a', oldString: 'SECRET', newString: 'SECRET' }], ['patch', { patchText: '*** Begin Patch\n*** Add File: n.js\n+SECRET' }], ['read', { path: 'SECRET' }], ['subagent', { prompt: 'SECRET' }], ['question', { q: 'SECRET' }]]
    .flatMap(([tool, input]) => [undefined, { output: 'SECRET', content: 'SECRET', metadata: { exit: 0, diff: 'SECRET', files: [{ file: 'n.js', patch: 'SECRET', additions: 1, deletions: 0 }] } }].flatMap(done => toolEvents({ id: 'c', tool, input, cwd: '/p' }, done, 1)));
  assert.equal(all.length, 12);
  assert.doesNotMatch(JSON.stringify(all), /SECRET/);
  assert.equal(all.find(e => e.tool_name === 'Edit' && e.tool_use_id === 'c:0').tool_input.file_path, path.resolve('/p', 'a'));
});

test('exit codes light and burn; no exit code does neither', async () => {
  const t = wired(), b = () => t.project().buildings['src/new.js'];
  t.w.prompt('top', 'go');
  await t.use('write', { path: 'src/new.js', content: 'a\nb\n' }, { output: 'Created file successfully: src/new.js' });
  await t.use('shell', { command: 'npm test' }, { metadata: { status: 'running' } });
  assert.deepEqual([!!b().lit, !!b().fire], [false, false]);
  await t.use('bash', { command: 'npm test' }, { metadata: { exit: 1 } });
  assert.deepEqual([!!b().lit, !!b().fire], [false, true]);
  await t.use('shell', { command: 'rg nothing' }, { metadata: { exit: 1 } });
  await t.use('shell', { command: 'npm run x' }); // refused, so it never ran
  assert.equal(t.project().stats.fires, 1);
  await t.use('shell', { command: 'npm test' }, { metadata: { exit: 0 } });
  assert.deepEqual([!!b().lit, !!b().fire], [true, false]);
});

test('a helper works as its parent, and other folders are left to their own plugin', async () => {
  const t = wired();
  t.w.prompt('top', 'go');
  t.w.prompt('kid', 'SECRET');
  await t.use('write', { path: 'kid.js', content: 'a' }, {}, 'kid');
  await t.use('write', { path: 'far.js', content: 'a' }, {}, 'far');
  t.w.stopped('kid');
  assert.equal(await t.status(), 'working');
  assert.deepEqual(Object.keys(t.project().buildings), ['kid.js']);
  assert.deepEqual(Object.keys(t.town.state.sessions), ['top']);
  assert.doesNotMatch(JSON.stringify(t.sent), /SECRET/);
});

test('it waves until answered, and ends as it ended', async () => {
  const t = wired();
  t.w.prompt('top', 'go');
  t.w.begin('kid', 'c', 'shell', { command: 'make' });
  t.w.needsYou('kid', 'permission_prompt');
  assert.equal(await t.status(), 'needs-you');
  t.w.answered('kid', 'c');
  assert.equal(await t.status(), 'working');
  t.w.needsYou('top', 'permission_prompt');
  assert.equal(await t.status(), 'needs-you', 'asking again right away still waves');
  t.w.answered('top');
  assert.equal(await t.status(), 'working');
  t.w.needsYou('top', 'permission_prompt'); t.w.answered('top');
  assert.equal(await t.status(), 'working');
  assert.equal(t.sent.filter(e => e.hook_event_name === 'Notification').length, 2, 'it answered that one itself');
  t.w.trouble('top', 'Interrupt'); t.w.stopped('top');
  assert.equal(await t.status(), 'idle');
  t.w.stopped('top');
  assert.equal(await t.status(), 'idle', 'nothing was running');
  t.w.prompt('top', 'again'); t.w.trouble('top', 'StopFailure'); t.w.begin('top', 'd', 'read', {}); t.w.stopped('top');
  assert.equal(await t.status(), 'done', 'it got over the error');
  t.w.ended('top');
  assert.equal(await t.status(), undefined);
});

test('the plugin sends through the hook, which saves no contents while the town is closed', async () => {
  const home = tmp(), cwd = path.join(home, 'shop');
  fs.mkdirSync(cwd);
  Object.assign(process.env, { AGENT_ARCADIA_HOME: path.join(home, 'town'), AGENT_ARCADIA_PORT: '1' });
  try {
    const p = connect(process.execPath, BIN).server({ directory: cwd, client: { session: { get: async () => ({ data: { directory: cwd } }) } } });
    const part = (callID, state) => p.event({ event: { type: 'message.part.updated', properties: { part: { type: 'tool', sessionID: 's', callID, state } } } });
    await p['chat.message']({ sessionID: 's' }, { parts: [{ type: 'text', text: 'hi' }, { type: 'text', text: 'HIDDEN', synthetic: true }] });
    await p['tool.execute.before']({ tool: 'bash', sessionID: 's', callID: 'c' }, { args: { command: 'echo HIDDEN > made.txt' } });
    fs.writeFileSync(path.join(cwd, 'made.txt'), 'HIDDEN');
    await part('c', { status: 'completed', input: { command: 'echo HIDDEN > made.txt' }, output: 'HIDDEN', metadata: { exit: 0 } });
    await part('mine', { status: 'completed', input: { command: 'false' }, metadata: { exit: 1 } }); // typed by you, not the agent
    await p.event({ event: { type: 'session.idle', properties: { sessionID: 's' } } });
    await p.dispose();
  } finally { delete process.env.AGENT_ARCADIA_HOME; delete process.env.AGENT_ARCADIA_PORT; }
  const saved = fs.readFileSync(path.join(home, 'town', 'inbox.jsonl'), 'utf8');
  assert.deepEqual(saved.trim().split('\n').map(l => JSON.parse(l).hook_event_name), ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd']);
  assert.match(saved, /made\.txt/);
  assert.doesNotMatch(saved, /HIDDEN/);
});

test('OpenCode 2: hooks and events are wired up, and stop when it unloads', async () => {
  const hooks = {}, hook = area => async (name, fn) => { hooks[`${area}.${name}`] = fn; };
  let signal, types;
  const stop = await connect('/no/such/node', BIN).setup({
    location: { directory: '/p' }, tool: { hook: hook('tool') }, session: { hook: hook('session'), get: async () => ({ location: { directory: '/p' } }) },
    event: { async *subscribe(o) { ({ signal, types } = o); yield { type: 'permission.asked', data: { id: 'p', sessionID: 's' } }; await new Promise(r => signal.addEventListener('abort', r)); } },
  });
  assert.deepEqual(Object.keys(hooks).sort(), ['session.prompt', 'tool.execute.after', 'tool.execute.before']);
  hooks['tool.execute.after']({ sessionID: 's', id: 'unknown', status: 'error' });
  await sleep(5);
  assert.ok(types.includes('session.execution.succeeded'));
  await stop();
  assert.equal(signal.aborted, true);
});

test('install --agent opencode adds one plugin file, which outlives its program quietly', async () => {
  const home = tmp(), conf = path.join(home, 'conf'), file = path.join(conf, 'opencode', 'plugins', 'agent-arcadia.js');
  const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: conf, CODEX_HOME: path.join(home, 'none'), AGENT_ARCADIA_PORT: '1' } });
  fs.mkdirSync(path.join(conf, 'opencode'), { recursive: true });
  assert.match(cli('install').stdout, /install --agent opencode/);
  assert.equal(cli('install', '--agent', 'opencode').status, 0);
  assert.equal(cli('install', '--agent', 'opencode').status, 0, 'again, as after an update');
  assert.match(cli('status').stdout, /OpenCode: installed/);
  assert.doesNotMatch(cli('install').stdout, /--agent opencode/);
  fs.writeFileSync(path.join(home, 'package.json'), '{"type":"module"}'); // OpenCode knows it is a module; Node 18 has to be told
  const mod = (await import(pathToFileURL(file).href)).default;
  assert.equal(typeof mod.setup, 'function');
  assert.ok((await mod.server({ client: {}, directory: home }))['chat.message']);
  const gone = path.join(home, 'gone.mjs');
  fs.writeFileSync(gone, opencode.plugin('node', 'x').replace(/const from = .*/, 'const from = "file:///no/such/file.js";'));
  const left = (await import(pathToFileURL(gone).href)).default;
  assert.deepEqual([await left.server({}), await left.setup({})], [{}, undefined]);
  cli('uninstall');
  assert.equal(fs.existsSync(file), false);
  fs.writeFileSync(file, '// mine\n');
  assert.equal(cli('install', '--agent', 'opencode').status, 1);
  cli('uninstall', '--agent', 'opencode');
  assert.equal(fs.readFileSync(file, 'utf8'), '// mine\n');
});
