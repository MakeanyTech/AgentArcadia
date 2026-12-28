// Agent Arcadia was called Agent Town before 0.2.0. What people set up then must go on working.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install, installed, installPane, installStatusLine, uninstall, uninstallPane, uninstallStatusLine } from '../src/install.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'arcadia-'));
const clean = extra => { const e = { ...process.env, ...extra }; for (const k of ['AGENT_ARCADIA_HOME', 'AGENT_TOWN_HOME', 'AGENT_ARCADIA_PORT', 'AGENT_TOWN_PORT']) if (!(k in extra)) delete e[k]; return e; };

test('islands made before the rename stay where they are, and new ones get the new folder', () => {
  const at = (make, extra = {}) => {
    const home = temp();
    for (const d of make) fs.mkdirSync(path.join(home, d));
    const js = `import(${JSON.stringify(new URL('../src/paths.js', import.meta.url).href)}).then(m => console.log(m.homeDir() + ' ' + m.port()))`;
    const r = spawnSync(process.execPath, ['-e', js], { env: clean({ HOME: home, USERPROFILE: home, ...extra }), encoding: 'utf8' });
    fs.rmSync(home, { recursive: true, force: true });
    return r.stdout.trim().replace(home + path.sep, '');
  };
  assert.equal(at([]), '.agent-arcadia 4917');
  assert.equal(at(['.agent-town']), '.agent-town 4917');
  assert.equal(at(['.agent-town', '.agent-arcadia']), '.agent-arcadia 4917');
  assert.equal(at(['.agent-arcadia'], { AGENT_TOWN_HOME: '/old', AGENT_TOWN_PORT: '5001' }), '/old 5001');
  assert.equal(at([], { AGENT_TOWN_HOME: '/old', AGENT_ARCADIA_HOME: '/new' }), '/new 4917');
});

test('installing again replaces the hooks, pane and status line set up before the rename', () => {
  const dir = temp(), file = path.join(dir, 'settings.json');
  const old = "'/usr/bin/node' '/x/agent-town/bin/agent-town.js'", now = "'/usr/bin/node' '/x/agent-arcadia/bin/agent-arcadia.js'";
  const pane = name => { const d = path.join(dir, name, 'mod'); fs.mkdirSync(path.join(d, '.claude-plugin'), { recursive: true }); fs.writeFileSync(path.join(d, '.claude-plugin', 'plugin.json'), JSON.stringify({ name })); return d; };
  const [oldPane, newPane] = [pane('agent-town'), pane('agent-arcadia')];
  install({ file, command: `${old} hook` }); installPane({ file, dir: oldPane }); installStatusLine({ file, command: `${old} statusline` });
  install({ file, command: `${now} hook` }); installPane({ file, dir: newPane }); assert.ok(!installStatusLine({ file, command: `${now} statusline` }).conflict);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes('agent-town'), text);
  assert.ok(installed({ file }).length > 0);
  uninstall({ file }); uninstallPane({ file }); uninstallStatusLine({ file });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the old command file still runs, and the plugin says what it was called', () => {
  // As npm packs it: the files that settings made up to 0.2.5 run are made then.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-pack-'));
  for (const f of ['cli', 'src', 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  spawnSync(process.execPath, [path.join(dir, 'cli/old-paths.mjs'), 'make']);
  for (const f of ['agent-town.js', 'agent-arcadia.js']) {
    const r = spawnSync(process.execPath, [path.join(dir, 'bin', f), 'version'], { encoding: 'utf8' });
    assert.equal(r.stdout.trim(), JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8')).renames, { 'agent-town': 'agent-arcadia' });
});
