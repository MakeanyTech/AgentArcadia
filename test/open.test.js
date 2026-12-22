import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openers, openPage } from '../src/open.js';

const PAGE = 'http://127.0.0.1:4917/?island=a%26b';

test('inside Orca the page opens beside the terminal, and elsewhere in the usual browser', () => {
  const orca = { TERM_PROGRAM: 'Orca' }, beside = ['tab', 'create', '--url', PAGE, '--split', 'right'];
  assert.deepEqual(openers(PAGE, orca, 'win32'), [['orca', ...beside], ['rundll32', 'url.dll,FileProtocolHandler', PAGE]]);
  assert.deepEqual(openers(PAGE, { ORCA_TAB_ID: 't', ORCA_CLI_COMMAND: '/opt/orca' }, 'linux'), [['/opt/orca', ...beside], ['orca-ide', ...beside], ['xdg-open', PAGE]]);
  assert.deepEqual(openers(PAGE, { TERM_PROGRAM: 'iTerm.app' }, 'darwin'), [['open', PAGE]]);
});

test('when Orca cannot open it, the usual browser does', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-')), log = path.join(dir, 'log');
  const put = (name, code) => fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\nexit ${code}\n`, { mode: 0o755 });
  const env = { PATH: `${dir}:/bin`, TERM_PROGRAM: 'Orca' }, ran = () => { const t = fs.readFileSync(log, 'utf8').trim().split('\n'); fs.rmSync(log); return t; };
  put('orca', 0); put('open', 0);
  assert.equal(await openPage(PAGE, env, 'darwin'), true);
  assert.deepEqual(ran(), [`orca tab create --url ${PAGE} --split right`]);
  put('orca', 1);
  assert.equal(await openPage(PAGE, env, 'darwin'), true);
  assert.deepEqual(ran().map(l => l.split(' ')[0]), ['orca', 'open']);
  fs.rmSync(path.join(dir, 'orca')); put('open', 1);
  assert.equal(await openPage(PAGE, env, 'darwin'), false);
});
