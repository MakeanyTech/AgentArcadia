import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterrupts, interruptIn } from '../src/interrupts.js';
import { apply, emptyState } from '../src/town.js';
import { normalize } from '../src/normalize.js';

const T = Date.parse('2026-12-24T06:00:00Z');
const line = (secs, text, more) => JSON.stringify({ type: 'user', isSidechain: false, timestamp: new Date(T + secs * 1000).toISOString(), message: { role: 'user', content: [{ type: 'text', text }] }, ...more });
const STOP = '[Request interrupted by user for tool use]';

test('an interruption is read from the end of a session file', () => {
  assert.equal(interruptIn(['{"cut off', line(1, STOP), line(2, '[Request interrupted by user]'), line(3, 'go on'), '{"type":"mode"}'].join('\n')), T + 2000);
  assert.equal(interruptIn(line(1, `what does "${STOP}" mean?`)), 0, 'words of yours that mention it');
  assert.equal(interruptIn(line(1, STOP, { isSidechain: true })), 0, 'a helper');
  assert.equal(interruptIn(''), 0);
});

test('stopping Claude Code, or saying no, ends the work it was doing, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-int-')), file = path.join(dir, 's.jsonl'), watch = createInterrupts();
  let state = emptyState();
  const go = raw => { watch.note(raw); state = apply(state, normalize(raw, () => dir)); return state.sessions.s?.status; };
  const ev = (hook_event_name, secs, more) => ({ hook_event_name, session_id: 's', cwd: dir, transcript_path: file, ts: T + secs * 1000, ...more });
  assert.deepEqual(watch.find(state), []);
  go(ev('PreToolUse', 1, { tool_name: 'Bash', tool_input: { command: 'sleep 40' } }));
  assert.deepEqual(watch.find(state), [], 'no file yet');
  fs.writeFileSync(file, `${line(0, STOP)}\n`);
  assert.deepEqual(watch.find(state), [], 'one from before');
  fs.appendFileSync(file, `${line(5, STOP)}\n`);
  const [found, ...more] = watch.find(state);
  assert.deepEqual([found.hook_event_name, found.ts, more], ['Interrupt', T + 5000, []]);
  assert.equal(go(found), 'idle');
  assert.deepEqual(watch.find(state), []);
  assert.equal(go(ev('Notification', 6, { notification_type: 'permission_prompt' })), 'needs-you');
  fs.appendFileSync(file, `${line(9, STOP)}\n`);
  assert.equal(go(watch.find(state)[0]), 'idle');
});
