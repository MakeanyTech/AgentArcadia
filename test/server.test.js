import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createTown } from '../src/server.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'agent-arcadia.js');
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-'));

function listen(town) {
  return new Promise(r => town.server.listen(0, '127.0.0.1', () => r(town.server.address().port)));
}

function runHook(payload, env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [BIN, 'hook'], { env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', d => (out += d));
    child.stderr.on('data', d => (out += d));
    child.on('close', code => resolve({ code, out }));
    child.stdin.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  });
}

test('the server applies posted events and serves state and the page', async () => {
  const town = createTown({ persist: false });
  const port = await listen(town);
  const post = raw => fetch(`http://127.0.0.1:${port}/api/hook`, { method: 'POST', body: JSON.stringify(raw) });
  assert.equal((await post({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd, prompt: 'hi' })).status, 204);
  assert.equal((await post({ hook_event_name: 'PostToolUse', session_id: 's', cwd, tool_name: 'Write', tool_input: { file_path: path.join(cwd, 'src/a.ts') } })).status, 204);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/hook`, { method: 'POST', body: 'nope' })).status, 400);
  const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
  const proj = state.projects[path.basename(cwd)];
  assert.ok(proj.buildings['src/a.ts']);
  const page = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Agent Arcadia/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/../package.json`)).status, 404);
  await town.close();
});

test('the hook command posts to the town, prints nothing and exits 0', async () => {
  const town = createTown({ persist: false });
  const port = await listen(town);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'at-home-'));
  const r = await runHook({ hook_event_name: 'UserPromptSubmit', session_id: 'h1', cwd, prompt: 'from the hook' }, { AGENT_ARCADIA_PORT: String(port), AGENT_ARCADIA_HOME: home });
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
  assert.equal(town.state.sessions.h1.task, 'from the hook');
  await town.close();
});

test('when the town is down the hook saves the event, and the town picks it up on start', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'at-home-'));
  const env = { AGENT_ARCADIA_PORT: '1', AGENT_ARCADIA_HOME: home };
  const r = await runHook({ hook_event_name: 'UserPromptSubmit', session_id: 'q1', cwd, prompt: 'queued' }, env);
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
  assert.ok(fs.existsSync(path.join(home, 'inbox.jsonl')));
  process.env.AGENT_ARCADIA_HOME = home;
  try {
    const town = createTown();
    assert.equal(town.state.sessions.q1.task, 'queued');
    assert.equal(fs.existsSync(path.join(home, 'inbox.jsonl')), false);
    await town.close();
  } finally { delete process.env.AGENT_ARCADIA_HOME; }
});

test('an event that came while the town was starting is picked up too', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'at-home-'));
  process.env.AGENT_ARCADIA_HOME = home;
  try {
    const town = createTown();
    await runHook({ hook_event_name: 'UserPromptSubmit', session_id: 'q2', cwd, prompt: 'early' }, { AGENT_ARCADIA_PORT: '1', AGENT_ARCADIA_HOME: home });
    for (let i = 0; i < 100 && !town.state.sessions.q2; i++) await new Promise(r => setTimeout(r, 100));
    assert.equal(town.state.sessions.q2?.task, 'early');
    await town.close();
  } finally { delete process.env.AGENT_ARCADIA_HOME; }
});

test('the hook survives garbage input', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'at-home-'));
  const r = await runHook('{not json', { AGENT_ARCADIA_PORT: '1', AGENT_ARCADIA_HOME: home });
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
});

test('serves rendered frames with alerts for the desktop pane', async () => {
  const { createTown } = await import('../src/server.js');
  const town = createTown({ persist: false });
  await new Promise(r => town.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${town.server.address().port}`;
  try {
    let f = await (await fetch(`${base}/api/frame?w=320&h=200`)).json();
    assert.equal(f.project, null);
    assert.ok(f.png && f.png.length > 100);
    const s = { session_id: 'f1', cwd: '/tmp/frameproj' };
    town.ingest({ ...s, hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    town.ingest({ ...s, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: '/tmp/frameproj/a.js' } });
    town.ingest({ ...s, hook_event_name: 'Stop' });
    f = await (await fetch(`${base}/api/frame?w=320&h=200&after=0`)).json();
    assert.equal(f.project, 'frameproj');
    assert.equal(f.stats.buildings, 1);
    assert.equal(f.alerts.length, 1);
    assert.equal(f.alerts[0].kind, 'done');
    assert.match(f.status, /frameproj/);
    assert.ok(!/\x1b/.test(f.status));
    const png = Buffer.from(f.png, 'base64');
    assert.equal(png.readUInt32BE(16), f.w);
    const again = await (await fetch(`${base}/api/frame?w=320&h=200&since=${f.id}&after=${f.seq}`)).json();
    assert.equal(again.alerts.length, 0);
    if (again.id === f.id) assert.equal(again.png, null);
  } finally { await town.close(); }
});
