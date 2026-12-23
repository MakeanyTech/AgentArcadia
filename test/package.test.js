import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createSeen } from '../src/seen.js';
import { createTown } from '../src/server.js';
import { isNewer, VERSION } from '../src/version.js';
import { install, EVENTS } from '../src/install.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'at-pkg-'));

test('the npm package is scoped, and the command people type is not', () => {
  const pkg = json('package.json');
  // `agent-town` on npm has been someone else's since 2026-03, their 0.2.0 is
  // above every version we have, so unscoped install and update fetch them.
  assert.equal(pkg.name, '@makeanytech/agent-town');
  assert.deepEqual(Object.keys(pkg.bin), ['agent-town']);
  // A scoped package publishes as private unless the manifest says otherwise.
  assert.equal(pkg.publishConfig.access, 'public');
});

test('every manifest has the same version, and the plugins the same name', () => {
  const pkg = json('package.json');
  const plugins = ['.claude-plugin/plugin.json', 'mod/.claude-plugin/plugin.json'].map(json);
  assert.deepEqual(new Set(plugins.map(m => m.name)), new Set(['agent-town']));
  assert.equal(json('.claude-plugin/marketplace.json').plugins[0].name, plugins[0].name);
  assert.deepEqual(new Set([pkg, ...plugins].map(m => m.version)), new Set([pkg.version]));
});

test('the plugin listens to the same events, in the same way, as the installer', () => {
  const file = path.join(tmp(), 'settings.json');
  install({ file, command: 'X' });
  const shape = hooks => Object.fromEntries(EVENTS.map(ev => { const g = hooks[ev][0], h = g.hooks[0]; return [ev, [g.matcher, h.async, h.timeout]]; }));
  const plugin = json('hooks/hooks.json');
  assert.deepEqual(shape(plugin.hooks), shape(JSON.parse(fs.readFileSync(file, 'utf8')).hooks));
  assert.ok(fs.existsSync(path.join(ROOT, 'hooks', plugin.modules[0])));
});

test('an event reported twice counts once, and a real repeat still counts', () => {
  const seen = createSeen(), e = (hook_event_name, more) => ({ session_id: 's', hook_event_name, ts: 1000, ...more });
  const call = e('PostToolUse', { tool_use_id: 't1' });
  assert.deepEqual([seen(call), seen({ ...call, ts: 90_000 }), seen({ ...call, tool_use_id: 't2' }), seen({ ...call, session_id: 'other' })], [false, true, false, false]);
  assert.equal(seen(e('PreToolUse', { tool_use_id: 't1' })), false);
  const ask = e('UserPromptSubmit', { prompt: 'go' });
  assert.deepEqual([seen(ask), seen({ ...ask, ts: 1200 }), seen({ ...ask, prompt: 'stop' }), seen({ ...ask, ts: 60_000 })], [false, true, false, false]);
  assert.deepEqual([seen(e('PostToolUse')), seen(e('PostToolUse'))], [false, false]);
});

test('with both installed, an edit adds to its building once', () => {
  const town = createTown({ persist: false }), cwd = tmp();
  const raw = { session_id: 's', cwd, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_use_id: 't', tool_input: { file_path: path.join(cwd, 'a.js'), content: 'x' } };
  town.ingest(raw); town.ingest(raw);
  assert.equal(town.state.projects[path.basename(cwd)].buildings['a.js'].edits, 1);
});

test('versions compare by number', () => {
  assert.deepEqual([['0.2.0', '0.1.9'], ['0.10.0', '0.9.0'], ['1.0.0', '1.0.0'], ['0.1.0', '0.2.0']].map(([a, b]) => isNewer(a, b)), [true, true, false, false]);
});

test('a town says its version, and quits only for another copy of itself', async () => {
  let quit = 0;
  const town = createTown({ persist: false, onQuit: () => quit++ });
  await new Promise(r => town.server.listen(0, '127.0.0.1', r));
  const u = `http://127.0.0.1:${town.server.address().port}`;
  assert.equal(await (await fetch(`${u}/api/version`)).text(), VERSION);
  assert.notEqual((await fetch(`${u}/api/quit`, { method: 'POST' })).status, 200);
  assert.equal(quit, 0);
  assert.equal((await fetch(`${u}/api/quit`, { method: 'POST', headers: { 'x-agent-town': '1' } })).status, 200);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(quit, 1);
  await town.close();
});

test('run.sh finds Node, and without any it is silent as a hook but says so otherwise', { skip: process.platform === 'win32' }, () => {
  const home = tmp(), sh = path.join(ROOT, 'hooks/run.sh');
  const run = (args, env) => spawnSync('/bin/sh', [sh, ...args], { env: { HOME: home, PATH: '/usr/bin:/bin', AGENT_TOWN_PORT: '1', ...env }, input: '', encoding: 'utf8' });
  fs.mkdirSync(path.join(home, '.agent-town'));
  fs.writeFileSync(path.join(home, '.agent-town/node'), process.execPath);
  assert.equal(run(['version']).stdout.trim(), VERSION);
  fs.writeFileSync(path.join(home, '.agent-town/node'), '/gone/node');
  const nvm = path.join(home, '.nvm/versions/node/v20.0.0/bin');
  fs.mkdirSync(nvm, { recursive: true });
  fs.symlinkSync(process.execPath, path.join(nvm, 'node'));
  assert.equal(run(['version']).stdout.trim(), VERSION);
  fs.rmSync(nvm, { recursive: true });
  if (['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'].some(f => fs.existsSync(f))) return;
  const hook = run(['hook']), start = run(['start']);
  assert.deepEqual([hook.status, hook.stdout, hook.stderr], [0, '', '']);
  assert.equal(start.status, 127);
  assert.match(start.stderr, /Node\.js 18/);
});

test('a newer copy takes over from an older running town and keeps its data', async () => {
  const dir = tmp(), home = path.join(dir, 'data');
  const copy = (name, version) => {
    const to = path.join(dir, name);
    for (const f of ['bin', 'src', 'web']) fs.cpSync(path.join(ROOT, f), path.join(to, f), { recursive: true });
    fs.writeFileSync(path.join(to, 'package.json'), JSON.stringify({ type: 'module', version }));
    return path.join(to, 'bin/agent-town.js');
  };
  const probe = createTown({ persist: false });
  await new Promise(r => probe.server.listen(0, '127.0.0.1', r));
  const port = probe.server.address().port;
  await probe.close();
  const env = { ...process.env, AGENT_TOWN_PORT: String(port), AGENT_TOWN_HOME: home };
  const version = async () => { try { return await (await fetch(`http://127.0.0.1:${port}/api/version`)).text(); } catch { return null; } };
  const until = async v => { for (let i = 0; i < 60 && (await version()) !== v; i++) await new Promise(r => setTimeout(r, 100)); return version(); };
  const oldCli = copy('old', '0.1.0'), newCli = copy('new', '0.2.0');
  try {
    spawnSync(process.execPath, [oldCli, 'start', '--background'], { env });
    assert.equal(await until('0.1.0'), '0.1.0');
    const seed = (await (await fetch(`http://127.0.0.1:${port}/api/state`)).json()).seed;
    const c = spawn(process.execPath, [newCli, 'hook'], { env });
    c.stdin.end(JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's', cwd: dir }));
    assert.equal(await until('0.2.0'), '0.2.0');
    assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/state`)).json()).seed, seed);
    spawnSync(process.execPath, [oldCli, 'start', '--background'], { env });
    assert.equal(await version(), '0.2.0');
  } finally { await fetch(`http://127.0.0.1:${port}/api/quit`, { method: 'POST', headers: { 'x-agent-town': '1' } }).catch(() => {}); }
});
