import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoScript } from '../src/demo.js';
import { normalize } from '../src/normalize.js';
import { apply, emptyState } from '../src/town.js';
import { Canvas, rgb } from '../src/tui/pixels.js';
import { drawTown, layout, SEA } from '../src/tui/scene.js';
import { Grid, serialize, Screen, colorMode } from '../src/tui/screen.js';
import { composeFrame } from '../src/tui/frame.js';
import { createModel, update, step, switchProject } from '../src/tui/app.js';
import { statusLine } from '../src/statusline.js';

function demoState(project = 'shop') {
  let st = emptyState();
  for (const s of demoScript(project)) st = apply(st, normalize(s.raw, { rootOf: () => `/tmp/${project}` }));
  return st;
}
const plain = s => s.replace(/\x1b\[[0-9;]*m/g, '');

test('the town draws its buildings in their district color', () => {
  const st = demoState();
  const p = st.projects.shop;
  const cv = new Canvas(120, 80, SEA);
  drawTown(cv, { project: p, workers: [], effects: [], t: 1 });
  for (const d of Object.values(p.districts)) assert.ok(cv.buf.includes(rgb(d.color)), `no ${d.name} roof`);
});

test('every terminal size renders without errors and fills the screen exactly', () => {
  const model = createModel();
  update(model, demoState(), null);
  for (const [cols, rows] of [[40, 12], [80, 24], [120, 34], [200, 60], [96, 30]]) {
    const lines = serialize(composeFrame(model, cols, rows), 'true');
    assert.equal(lines.length, rows);
    for (const l of lines) assert.equal([...plain(l)].length, cols, `${cols}x${rows}`);
  }
});

test('an empty town shows how to get started', () => {
  const text = serialize(composeFrame(createModel(), 100, 28)).map(plain).join('\n');
  assert.match(text, /Your town is waiting/);
  assert.match(text, /agent-arcadia demo/);
});

test('tiles stay readable on big islands: the view crops instead of shrinking', () => {
  const p = demoState().projects.shop;
  const L = layout(p, 40, 30, [0, 0]);
  assert.ok(L.T >= 6);
});

test('workers walk to where their agent is, and Stop sets off fireworks', () => {
  const model = createModel();
  let st = emptyState();
  const feed = raw => { const e = normalize(raw, { rootOf: () => '/tmp/shop' }); st = apply(st, e); return update(model, structuredClone(st), e); };
  feed({ hook_event_name: 'UserPromptSubmit', session_id: 'a', cwd: '/tmp/shop', prompt: 'x' });
  feed({ hook_event_name: 'PreToolUse', session_id: 'a', cwd: '/tmp/shop', tool_name: 'Bash', tool_input: { command: 'ls' } });
  const w = model.workers.a;
  for (let i = 0; i < 50; i++) step(model, 0.1);
  assert.deepEqual([w.x, w.y], w.goal);
  feed({ hook_event_name: 'Stop', session_id: 'a', cwd: '/tmp/shop' });
  assert.equal(model.effects.length, 3);
  const r = feed({ hook_event_name: 'Notification', session_id: 'a', cwd: '/tmp/shop', notification_type: 'permission_prompt' });
  assert.equal(r.asked, true);
  assert.equal(model.current, 'shop');
});

test('switching islands cycles through projects', () => {
  const model = createModel();
  const st = demoState('one');
  const two = demoState('two');
  st.projects.two = two.projects.two;
  update(model, st, null);
  const first = model.current;
  switchProject(model, 1);
  assert.notEqual(model.current, first);
  switchProject(model, 1);
  assert.equal(model.current, first);
});

test('the screen only rewrites rows that changed', () => {
  const writes = [];
  const screen = new Screen({ write: s => writes.push(s) });
  screen.draw(['a', 'b', 'c']);
  screen.draw(['a', 'X', 'c']);
  assert.match(writes[1], /\x1b\[2;1HX/);
  assert.doesNotMatch(writes[1], /\x1b\[1;1H/);
  screen.draw(['a', 'X', 'c']);
  assert.equal(writes.length, 2);
});

test('256-color fallback when the terminal does not advertise true color', () => {
  assert.equal(colorMode({ COLORTERM: 'truecolor' }), 'true');
  assert.equal(colorMode({ TERM_PROGRAM: 'Apple_Terminal' }), '256');
  const g = new Grid(2, 1);
  g.put(0, 0, '▀', rgb('#ff0000'), rgb('#0000ff'));
  assert.match(serialize(g, '256')[0], /38;5;196m/);
});

test('the status line describes this session in its town', () => {
  const st = demoState();
  st.sessions.s = { sid: 's', project: 'shop', status: 'working', at: { type: 'forge' }, touched: [], fires: [], last: Date.now() };
  const line = plain(statusLine(st, { session_id: 's' }));
  assert.match(line, /🏝 shop · 5 buildings · at the forge/);
  assert.match(plain(statusLine(st, { cwd: '/nowhere/newproj' })), /newproj · no buildings yet/);
});
