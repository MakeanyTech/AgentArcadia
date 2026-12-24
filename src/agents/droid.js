// Factory's Droid. It runs no hook for a command that failed, but by the next
// hook its session file says so.
import os from 'node:os';
import path from 'node:path';
import { tail } from './codex.js';
import { guarded, hooked, payloads, textOf } from './shared.js';

const dir = () => path.join(os.homedir(), '.factory');
const IS = { SessionStart: 'start', UserPromptSubmit: 'prompt', PreToolUse: 'before', PostToolUse: 'after', Notification: 'needs', Stop: 'done', SubagentStop: 'end', SessionEnd: 'end' };

const kinds = {
  read: ['Read', 'LS', 'Glob', 'Grep', 'FetchUrl', 'WebSearch'],
  write: ['Create', 'Edit', 'MultiEdit', 'ApplyPatch'],
  run: ['Execute'],
  delegate: ['Task', 'SpawnAgent'],
};

// The commands that failed among the last tool results in a session file.
export function failedIn(text) {
  const calls = new Map();
  let last = [];
  for (const l of text.split('\n')) {
    let m;
    try { m = JSON.parse(l); } catch { continue; } // cut off, or half written
    const parts = m.message && Array.isArray(m.message.content) ? m.message.content : [], at = Date.parse(m.timestamp);
    for (const p of parts) if (p.type === 'tool_use') calls.set(p.id, { ...p, at });
    const results = parts.filter(p => p.type === 'tool_result');
    if (results.length) last = results.map(p => ({ ...p, at }));
  }
  return last.flatMap(p => {
    const call = calls.get(p.tool_use_id), code = p.is_error && /exit(?:ed with)? code:? (\d+)/.exec(textOf(p.content));
    if (!call || !kinds.run.includes(call.name) || !code || !Number(code[1])) return [];
    return [{ is: 'after', id: p.tool_use_id, tool: call.name, input: call.input, exit: Number(code[1]), ms: Math.max(0, p.at - call.at) || 0, at: p.at || Date.now() }];
  });
}

// The town takes a call it has heard of before, by its id, for the same one.
function failures(raw) {
  if (!/^(PreToolUse|Stop)$/.test(raw.hook_event_name) || !raw.transcript_path) return [];
  try { return failedIn(tail(raw.transcript_path)).flatMap(({ at, ...e }) => payloads({ ...e, sid: raw.session_id, cwd: raw.cwd }, kinds, at)); } catch { return []; }
}

const hooks = hooked({
  label: 'Droid',
  dir,
  file: () => path.join(dir(), 'settings.json'),
  // An event set up in this file hides the same event in settings.json.
  hidden: () => path.join(dir(), 'hooks.json'),
  events: Object.keys(IS),
  entry: (ev, command) => ({ hooks: [{ type: 'command', command: guarded(command), timeout: 10 }] }),
  next: 'Sessions that are open pick it up by themselves.',
  kinds,
  read(raw) {
    const ev = raw.hook_event_name;
    if (ev === 'Notification' && !/^(permission_prompt|elicitation_dialog|idle_prompt)$/.test(raw.notification_type)) return null;
    return { is: raw.notification_type === 'idle_prompt' ? 'idle' : IS[ev], sid: raw.session_id, cwd: raw.cwd, prompt: raw.prompt, id: raw.tool_use_id, tool: raw.tool_name, input: raw.tool_input, said: textOf(raw.tool_response), exit: 0 };
  },
});

export const droid = { ...hooks, translate: async raw => [...failures(raw), ...(await hooks.translate(raw))] };
