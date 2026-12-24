// The agents besides Claude Code, Codex and OpenCode. Payloads are cut down from
// real sessions, except for antigravity: those follow its docs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'at-agents-'));
for (const k of ['XDG_CONFIG_HOME', 'COPILOT_HOME', 'QWEN_HOME', 'GEMINI_CLI_HOME', 'KIMI_CODE_HOME', 'CRUSH_GLOBAL_CONFIG', 'GROK_HOME', 'PI_CODING_AGENT_DIR', 'CLINE_DIR', 'CODEX_HOME']) delete process.env[k];
process.env.HOME = HOME;
process.env.AGENT_ARCADIA_HOME = path.join(HOME, 'town');
process.on('exit', () => fs.rmSync(HOME, { recursive: true, force: true }));

const { AGENTS } = await import('../src/agents/index.js');
const { agentInstalled, installAgent, uninstallAgent } = await import('../src/install.js');
const { filesIn, payloads } = await import('../src/agents/shared.js');
const { exitIn } = await import('../src/agents/gemini.js');
const { connect, exitOf, promptOf } = await import('../src/agents/cline-plugin.js');

const CWD = '/w/shop', at = { node: '/usr/bin/node', script: '/opt/agent-arcadia/bin/agent-arcadia.js' };
const brief = list => list.map(p => [p.hook_event_name, p.tool_name, p.tool_input?.file_path || p.tool_input?.command, p.town_lines].filter(x => x !== undefined).join(' '));
const run = async (name, raw) => brief(await AGENTS[name].translate(raw));

// For each agent: a new file, an edit, a command that failed, one that worked, and the turn.
const claude = (ev, more) => ({ hook_event_name: ev, session_id: 's', cwd: CWD, ...more });
const cop = (tool_name, tool_input, text) => claude('PostToolUse', { tool_use_id: 'c', tool_name, tool_input, tool_result: { result_type: 'success', text_result_for_llm: text } });
const gem = (tool_name, tool_input, llmContent) => claude('AfterTool', { tool_name, tool_input, tool_response: { llmContent } });
const kim = (ev, tool_name, tool_input, more) => claude(ev, { agent_id: 'main', tool_call_id: 'c', tool_name, tool_input, ...more });
const cru = (tool_name, tool_input, tool_response) => claude('PostToolUse', { tool_use_id: 'c', tool_name, tool_input, tool_response });
const goo = (event, more) => ({ event, session_id: 's', working_dir: CWD, tool_call_id: 'c', ...more });
const gro = (ev, more) => ({ hookEventName: ev, hook_event_name: ev, sessionId: 's', cwd: CWD, workspaceRoot: CWD, toolUseId: 'c', ...more });
const ant = (hookEventName, more) => ({ hookEventName, conversationId: 's', rootConversationId: 's', workspacePaths: [CWD], ...more });

const MADE = ['PostToolUse Write /w/shop/a.js 2'], EDITED = ['PostToolUse Edit /w/shop/a.js 3'], FAILED = ['PostToolUseFailure Bash make test'], PASSED = ['PostToolUse Bash make test'];
const cases = {
  copilot: [
    [cop('Write', { path: '/w/shop/a.js', file_text: 'a\nb\n' }, 'Created file /w/shop/a.js with 4 characters'), MADE],
    [cop('Edit', { path: '/w/shop/a.js', old_str: 'a', new_str: 'x\ny\nz' }, 'File updated'), EDITED],
    [cop('Bash', { command: 'make test' }, 'no\n<shellId: 0 completed with exit code 2>'), FAILED],
    [cop('Bash', { command: 'make test' }, 'exit code 2\n<shellId: 0 completed with exit code 0>'), PASSED],
    [claude('Notification', { notification_type: 'permission_prompt' }), ['Notification']],
    [claude('Notification', { notification_type: 'agent_completed' }), []],
    [claude('Stop'), ['Stop']],
  ],
  qwen: [
    [claude('PostToolUse', { tool_name: 'write_file', tool_input: { file_path: 'a.js', content: 'a\nb\n' }, tool_response: { llmContent: 'Successfully created and wrote to new file: a.js' } }), MADE],
    [claude('PostToolUse', { tool_name: 'edit', tool_input: { file_path: 'a.js', old_string: 'a', new_string: 'x\ny\nz' } }), EDITED],
    [claude('PostToolUseFailure', { tool_name: 'run_shell_command', tool_input: { command: 'make test' }, error: 'no\nExit Code: 2\nSignal: (none)' }), FAILED],
    [claude('PostToolUse', { tool_name: 'run_shell_command', tool_input: { command: 'make test' }, duration_ms: 5 }), PASSED],
    [claude('Stop', { agent_id: 'helper' }), []],
    [claude('Notification', { notification_type: 'auth_success' }), []],
    [claude('Notification', { notification_type: 'idle_prompt' }), ['Notification']],
  ],
  gemini: [
    [gem('write_file', { file_path: 'a.js', content: 'a\nb\n' }, 'Successfully created and wrote to new file: a.js.'), MADE],
    [gem('replace', { file_path: 'a.js', old_string: 'a', new_string: 'x\ny\nz' }, 'Successfully modified file'), EDITED],
    [gem('run_shell_command', { command: 'make test' }, '<untrusted_context>\nOutput: no\nExit Code: 2\nProcess Group PGID: 7\n</untrusted_context>'), FAILED],
    [gem('run_shell_command', { command: 'make test' }, '<untrusted_context>\nOutput: \nExit Code: 2\nwas fixed\nProcess Group PGID: 7\n</untrusted_context>'), PASSED],
    [claude('BeforeAgent', { prompt: 'hi' }), ['UserPromptSubmit']],
    [claude('AfterAgent'), ['Stop']],
  ],
  kimi: [
    [kim('PostToolUse', 'Write', { path: 'a.js', content: 'a\nb\n' }), ['PostToolUse Edit /w/shop/a.js 2']], // it does not say the file is new
    [kim('PostToolUse', 'Edit', { path: 'a.js', old_string: 'a', new_string: 'x\ny\nz' }), EDITED],
    [kim('PostToolUseFailure', 'Bash', { command: 'make test' }, { error: { message: 'no\nCommand failed with exit code: 2.' } }), FAILED],
    [kim('PostToolUse', 'Bash', { command: 'make test' }), PASSED],
    [kim('PermissionRequest'), ['Notification']],
    [kim('PermissionResult'), ['PreToolUse answered']],
    [kim('Interrupt'), ['Interrupt']],
    [kim('Stop', undefined, undefined, { agent_id: 'helper-1' }), []],
  ],
  crush: [
    [cru('write', { file_path: 'a.js', content: 'a\nb\n' }, '<result>\nFile successfully written'), ['PostToolUse Edit /w/shop/a.js 2']],
    [cru('edit', { file_path: 'a.js', old_string: 'a', new_string: 'x\ny\nz' }, ''), EDITED],
    [cru('bash', { command: 'make test' }, 'no\nExit code 2\n\n<cwd>/w/shop</cwd>'), FAILED],
    [cru('bash', { command: 'make test' }, 'Exit code 2 is gone\n\n<cwd>/w/shop</cwd>'), PASSED],
    [claude('TurnStart'), ['UserPromptSubmit']],
    [claude('Interrupt'), ['Interrupt']],
  ],
  goose: [
    [goo('PostToolUse', { tool_name: 'write', tool_input: { path: 'a.js', content: 'a\nb\n' }, tool_output: { content: [{ type: 'text', text: 'Created a.js (2 lines)' }] } }), MADE],
    [goo('PostToolUse', { tool_name: 'edit', tool_input: { path: 'a.js', before: 'a', after: 'x\ny\nz' } }), EDITED],
    [goo('PostToolUseFailure', { tool_name: 'shell', tool_input: { command: 'make test' }, tool_output: { structuredContent: { exit_code: 2 } } }), FAILED],
    [goo('PostToolUse', { tool_name: 'shell', tool_input: { command: 'make test' }, tool_output: { structuredContent: { exit_code: 0 } } }), PASSED],
    [{ ...claude('Stop'), event: 'Stop' }, []], // another agent that looks in the same folder
  ],
  grok: [
    [gro('PostToolUse', { toolName: 'search_replace', toolInput: { file_path: 'a.js', old_string: '', new_string: 'a\nb\n' }, toolResult: { absolute_path: '/w/shop/a.js' } }), MADE],
    [gro('PostToolUse', { toolName: 'search_replace', toolInput: { file_path: 'a.js', old_string: 'a', new_string: 'x\ny\nz' }, toolResult: { absolute_path: '/w/shop/a.js' } }), EDITED],
    [gro('PostToolUse', { toolName: 'search_replace', toolInput: { file_path: 'a.js', old_string: 'q', new_string: 'x' }, toolResult: { error: 'not found' } }), []],
    [gro('PostToolUse', { toolName: 'run_terminal_command', toolInput: { command: 'make test' }, toolResult: { type: 'Bash', exit_code: 2 }, durationMs: 4 }), FAILED],
    [gro('PostToolUse', { toolName: 'run_terminal_command', toolInput: { command: 'make test' }, toolResult: { type: 'Bash', exit_code: 0 }, durationMs: 4 }), PASSED],
    [gro('Stop', { reason: 'end_turn' }), ['Stop']],
    [gro('Stop', { reason: 'end_turn', subagentType: 'x' }), []],
    [gro('StopCancelled', { reason: 'user_interrupt' }), ['Interrupt']],
    [gro('Notification', { notificationType: 'idle_prompt' }), ['Notification']],
    [gro('Notification', { notificationType: 'task_complete' }), []],
  ],
  droid: [
    [claude('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: 'a.js', old_str: 'a', new_str: 'x\ny\nz' } }), EDITED],
    [claude('PostToolUse', { tool_name: 'Execute', tool_input: { command: 'make test' } }), PASSED],
    [claude('Notification', { notification_type: 'idle_prompt' }), ['Notification']],
    [claude('SubagentStop'), ['SessionEnd']],
  ],
  antigravity: [
    [ant('PostToolUse', { toolCall: { id: 'c', name: 'edit_file', args: { Path: 'a.js', Target: 'a', Replacement: 'x\ny\nz' } } }), EDITED],
    [ant('PostToolUse', { toolCall: { id: 'c', name: 'run_command', args: { CommandLine: 'make test' } }, result: 'Command exited with code 2.\nno' }), FAILED],
    [ant('PostToolUse', { toolCall: { id: 'c', name: 'run_command', args: { CommandLine: 'make test' } }, result: 'Command exited with code 0.' }), PASSED],
    [ant('PreInvocation', { invocationNum: 0, lastUserInput: 'hi' }), ['UserPromptSubmit']],
    [ant('PreInvocation', { invocationNum: 3, lastUserInput: 'hi' }), []],
    [ant('Stop', { terminationReason: 'USER_CANCELED' }), ['Interrupt']],
    [ant('Stop', { conversationId: 'helper' }), []],
  ],
};

for (const [name, list] of Object.entries(cases)) {
  test(`${name}: its payloads become the town's`, async () => {
    for (const [raw, want] of list) assert.deepEqual(await run(name, raw), want, JSON.stringify(raw));
  });
}

test('nothing of a file, a result or a read command is passed on', async () => {
  const raw = [
    cop('Edit', { path: 'a.js', old_str: 'SECRET', new_str: 'SECRET2' }, 'SECRET'),
    gem('run_shell_command', { command: 'cat SECRET.txt' }, 'SECRET'),
    cru('bash', { command: 'make test' }, 'SECRET\nExit code 2'),
    kim('PostToolUseFailure', 'Bash', { command: 'make test' }, { error: { message: 'SECRET' } }),
  ];
  const names = ['copilot', 'gemini', 'crush', 'kimi'];
  for (const [i, r] of raw.entries()) assert.doesNotMatch(JSON.stringify(await AGENTS[names[i]].translate(r)), /SECRET/);
});

test('without a duration, the time since the command began is used, and its note goes', async () => {
  const notes = path.join(process.env.AGENT_ARCADIA_HOME, 'running'), call = { tool: 'x', input: { command: 'make SECRET' } }, kinds = { run: ['x'] };
  payloads({ is: 'before', sid: 's', cwd: CWD, ...call }, kinds, 1000);
  const [note, ...more] = fs.readdirSync(notes);
  assert.deepEqual(more, []);
  assert.match(note, /^[0-9a-f]{32}$/);
  assert.equal(fs.readFileSync(path.join(notes, note), 'utf8'), '1000');
  const [p] = payloads({ is: 'after', sid: 's', cwd: CWD, ...call, exit: 0 }, kinds, 4500);
  assert.equal(p.duration_ms, 3500);
  assert.deepEqual(fs.readdirSync(notes), []);
});

test('an unknown ending is neither a pass nor a failure', () => {
  assert.equal(exitIn('Command was cancelled.'), undefined);
  assert.equal(exitIn('x', { is_background: true }), undefined);
  const [p] = payloads({ is: 'after', sid: 's', cwd: CWD, tool: 'x', input: { command: 'make' } }, { run: ['x'] });
  assert.equal(p.town_unsure, true);
});

test('droid: a command that failed is read from its session file at the next hook', async () => {
  const log = path.join(HOME, 'droid.jsonl'), say = (s, ...content) => JSON.stringify({ type: 'message', timestamp: `2026-12-24T06:00:0${s}.000Z`, message: { content } });
  const call = (id, command) => ({ type: 'tool_use', id, name: 'Execute', input: { command } }), end = (id, is_error, content) => ({ type: 'tool_result', tool_use_id: id, is_error, content });
  const next = async (ev, ...lines) => { fs.writeFileSync(log, ['{"cut off', ...lines].join('\n')); return AGENTS.droid.translate(claude(ev, { transcript_path: log, tool_name: 'Read' })); };
  const failed = [say(1, call('a', 'make test')), say(3, end('a', true, 'Error: Command failed (exit code: 2)\nSECRET'))];
  const [p, own] = await next('PreToolUse', ...failed, say(4, { type: 'tool_use', id: 'b', name: 'Read' }));
  assert.deepEqual([p.hook_event_name, p.tool_use_id, p.duration_ms, p.ts, own.tool_name], ['PostToolUseFailure', 'a', 2000, Date.parse('2026-12-24T06:00:03Z'), 'Read']);
  assert.doesNotMatch(JSON.stringify(p), /SECRET/);
  assert.deepEqual(brief(await next('Stop', ...failed)), [...FAILED, 'Stop']);
  for (const last of [end('c', true, 'The user said no'), end('c', false, 'No matches found\n[Process exited with code 1]')])
    assert.deepEqual(brief(await next('Stop', ...failed, say(5, call('c', 'make x')), say(6, last))), ['Stop']);
});

test('patches and lists of edits name their files', () => {
  assert.deepEqual(filesIn('*** Begin Patch\n*** Add File: n.js\n+a\n*** End Patch'), [{ file: 'n.js', lines: 1, created: true }]);
  assert.equal(filesIn({ path: 'a.js', edits: [{ oldText: 'a', newText: 'b\nc' }, { oldText: 'x', newText: 'y' }] })[0].lines, 3);
});

test('cline: results of several commands, and what you said', () => {
  assert.equal(exitOf([{ success: true }, { success: false, error: 'Command exited with code 2' }]), 2);
  assert.equal(exitOf([{ success: true }]), 0);
  assert.equal(exitOf([{ success: false, error: 'timed out' }]), undefined);
  const say = text => promptOf({ role: 'user', content: [{ type: 'text', text }] });
  assert.equal(say('<user_input mode="act">fix it</user_input>'), 'fix it');
  assert.equal(say('[SYSTEM] go on'), '');
});

test('plugins never throw into their agent', async () => {
  const cline = connect('/nowhere/node', '/nowhere/x.js')({ cwd: CWD });
  await cline.onEvent({});
  await cline.onEvent({ type: 'tool-started', snapshot: {}, toolCall: { input: null } });
  for (const name of ['pi', 'amp']) {
    const on = {}, { connect: c } = await import(`../src/agents/${name}-plugin.js`);
    c('/nowhere/node', '/nowhere/x.js')({ on: (ev, fn) => { on[ev] = fn; } });
    for (const fn of Object.values(on)) await fn(undefined, undefined);
  }
});

test('amp: tool calls are not decided on', async () => {
  const on = [], { connect: c } = await import('../src/agents/amp-plugin.js');
  c('n', 's')({ on: ev => on.push(ev) });
  assert.ok(!on.includes('tool.call'));
});

// Settings a person might already have, in each agent's file.
const mine = { theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } };
const had = { codex: mine, gemini: mine, qwen: mine, droid: mine, crush: { theme: 'dark', hooks: { Stop: [{ command: 'say done' }] } }, antigravity: { other: { Stop: [{ type: 'command', command: 'say done' }] } } };

for (const [name, agent] of Object.entries(AGENTS)) {
  test(`${name}: install twice, then uninstall, leaves things as they were`, () => {
    const file = agent.file(), before = had[name] ? `${JSON.stringify(had[name], null, 2)}\n` : agent.toml ? 'model = "m"\n\n[[hooks]]\nevent = "Stop"\ncommand = "say done"\n' : null;
    assert.ok(file.startsWith(HOME));
    if (before) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, before); }
    assert.equal(agentInstalled(agent), false);
    installAgent(agent, name, at);
    const once = fs.readFileSync(file, 'utf8');
    installAgent(agent, name, at);
    assert.equal(fs.readFileSync(file, 'utf8'), once);
    assert.equal(agentInstalled(agent), true);
    assert.equal(uninstallAgent(agent).removed, true);
    assert.equal(agentInstalled(agent), false);
    assert.equal(before ? fs.readFileSync(file, 'utf8') : fs.existsSync(file), before ?? false);
    assert.equal(uninstallAgent(agent).removed, false);
  });
}

test('a hook whose program is gone still succeeds', async () => {
  const { execFileSync } = await import('node:child_process');
  for (const name of ['copilot', 'gemini', 'kimi', 'crush', 'goose', 'grok', 'droid', 'antigravity']) {
    const e = AGENTS[name].entry('PreToolUse', "'/nowhere/node' '/nowhere/agent-arcadia.js' hook --agent x"), h = e.hooks?.[0] || e;
    const out = execFileSync('/bin/sh', ['-c', h.command || h.bash], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(out, name === 'antigravity' ? '{}\n' : '');
  }
});

test('files that are not ours, or cannot be read, are left alone', () => {
  const { copilot, gemini, kimi } = AGENTS;
  fs.mkdirSync(path.dirname(copilot.file()), { recursive: true });
  fs.writeFileSync(copilot.file(), '{"version":1,"hooks":{"stop":[{"type":"command","bash":"say hi"}]}}');
  assert.equal(installAgent(copilot, 'copilot', at).conflict, true);
  fs.writeFileSync(gemini.file(), '{\n  // mine\n}');
  assert.throws(() => installAgent(gemini, 'gemini', at), SyntaxError);
  assert.equal(fs.readFileSync(gemini.file(), 'utf8'), '{\n  // mine\n}');
  fs.writeFileSync(kimi.file(), 'hooks = [{ event = "Stop", command = "x" }]\n');
  assert.equal(installAgent(kimi, 'kimi', at).conflict, true);
});
