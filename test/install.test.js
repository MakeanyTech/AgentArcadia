import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { install, uninstall, installed, hookCommand, pluginVersion, EVENTS } from '../src/install.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-arcadia-')), 'settings.json');
const cmd = hookCommand('/usr/local/bin/node', '/opt/agent-arcadia/bin/agent-arcadia.js');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));

test('install adds hooks for every event and keeps other settings', () => {
  const file = tmp();
  const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  fs.writeFileSync(file, JSON.stringify({ theme: 'dark', hooks: { PreToolUse: [other] } }));
  const r = install({ file, command: cmd });
  const s = read(file);
  assert.equal(s.theme, 'dark');
  assert.deepEqual(s.hooks.PreToolUse[0], other);
  for (const ev of EVENTS) {
    const h = s.hooks[ev].at(-1).hooks[0];
    assert.equal(h.command, cmd);
    assert.equal(h.async, ['Stop', 'StopFailure', 'SessionEnd'].includes(ev) ? undefined : true);
  }
  assert.equal(s.hooks.PreToolUse.at(-1).matcher, '*');
  assert.equal(s.hooks.Stop.at(-1).matcher, undefined);
  assert.ok(fs.existsSync(r.backup));
  assert.deepEqual(installed({ file }), EVENTS);
});

test('installing twice does not duplicate hooks', () => {
  const file = tmp();
  install({ file, command: cmd });
  install({ file, command: cmd });
  const s = read(file);
  for (const ev of EVENTS) assert.equal(s.hooks[ev].length, 1, ev);
});

test('uninstall removes only Agent Arcadia hooks', () => {
  const file = tmp();
  const other = { hooks: [{ type: 'command', command: 'say done' }] };
  fs.writeFileSync(file, JSON.stringify({ hooks: { Stop: [other] } }));
  install({ file, command: cmd });
  const r = uninstall({ file });
  assert.equal(r.removed, true);
  assert.deepEqual(read(file), { hooks: { Stop: [other] } });
  assert.deepEqual(installed({ file }), []);
  assert.equal(uninstall({ file }).removed, false);
});

test('install creates the settings file if it does not exist', () => {
  const file = path.join(path.dirname(tmp()), 'nested', 'settings.json');
  const r = install({ file, command: cmd });
  assert.equal(r.backup, null);
  assert.equal(Object.keys(read(file).hooks).length, EVENTS.length);
});

test('paths with spaces and quotes are quoted safely', () => {
  const c = hookCommand('/Apps/My Node/node', "/Users/o'neil/agent-arcadia/bin/agent-arcadia.js");
  assert.equal(c, `'/Apps/My Node/node' '/Users/o'\\''neil/agent-arcadia/bin/agent-arcadia.js' hook`);
});

import { installStatusLine, uninstallStatusLine } from '../src/install.js';

test('the status line is added, never replaces someone else\'s, and is removed cleanly', () => {
  const file = tmp();
  const cmdS = cmd.replace(/ hook$/, ' statusline');
  installStatusLine({ file, command: cmdS });
  assert.equal(read(file).statusLine.command, cmdS);
  assert.equal(uninstallStatusLine({ file }).removed, true);
  assert.equal(read(file).statusLine, undefined);
  fs.writeFileSync(file, JSON.stringify({ statusLine: { type: 'command', command: 'my-line' } }));
  assert.ok(installStatusLine({ file, command: cmdS }).conflict);
  assert.equal(read(file).statusLine.command, 'my-line');
  assert.equal(uninstallStatusLine({ file }).removed, false);
});

import { installPane, uninstallPane } from '../src/install.js';

test('the pane is added once, keeps other mods, replaces an old copy, and is removed cleanly', () => {
  const file = tmp(), mod = path.resolve('mod'), D = path.delimiter;
  fs.writeFileSync(file, JSON.stringify({ env: { KEEP: '1', CLAUDE_CODE_PLUGIN_DIRS: ['/mods/other', '/gone/AgentTown/mod'].join(D) } }));
  installPane({ file, dir: mod });
  assert.equal(read(file).env.CLAUDE_CODE_PLUGIN_DIRS, ['/mods/other', mod].join(D));
  assert.equal(installPane({ file, dir: mod }).changed, false);
  assert.equal(uninstallPane({ file }).changed, true);
  assert.deepEqual(read(file).env, { KEEP: '1', CLAUDE_CODE_PLUGIN_DIRS: '/mods/other' });
  assert.equal(uninstallPane({ file }).changed, false);
  const fresh = path.join(path.dirname(tmp()), 'settings.json');
  installPane({ file: fresh, dir: mod });
  uninstallPane({ file: fresh });
  assert.deepEqual(read(fresh), {});
});

test('the plugin is found where Claude Code keeps its list, unless it is turned off', () => {
  const dir = path.dirname(tmp()), was = process.env.CLAUDE_CONFIG_DIR, id = 'agent-arcadia@agent-arcadia';
  const put = (f, o) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), JSON.stringify(o)); };
  process.env.CLAUDE_CONFIG_DIR = dir;
  try {
    assert.equal(pluginVersion(), null);
    put('plugins/installed_plugins.json', { plugins: { [id]: [{ version: '1.2.3' }] } });
    put('settings.json', { enabledPlugins: { [id]: true } });
    assert.equal(pluginVersion(), '1.2.3');
    put('settings.json', { enabledPlugins: { [id]: false } });
    assert.equal(pluginVersion(), null);
  } finally { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; }
});
