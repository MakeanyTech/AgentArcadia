// What the agents that run a command for each event have in common. Each says,
// in read(), what one of its payloads means: { is, sid, cwd, … }, where `is` is
//   start  prompt  done  stopped  failed  end    the session and its turns
//   needs  answered                              it waits for you, and no longer
//   idle                                         nothing has gone on for a while
//   before after                                 a tool call: { tool, input, id }
//                                                and after it { exit, said, ms, broke }
// This turns that into the payloads Claude Code would have sent.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { homeDir } from '../paths.js';
import { linesChanged } from '../normalize.js';
import { onlyReads, patchFiles } from './codex.js';

const NAMES = { start: 'SessionStart', prompt: 'UserPromptSubmit', done: 'Stop', stopped: 'Interrupt', failed: 'StopFailure', end: 'SessionEnd' };

const pick = (o, names) => { for (const n of names) if (typeof o[n] === 'string') return o[n]; };
const before = o => pick(o, ['old_string', 'old_str', 'oldString', 'old_text', 'oldText', 'before', 'Target']);
const after = o => pick(o, ['new_string', 'new_str', 'newString', 'new_text', 'newText', 'after', 'Replacement']);
const pair = o => ({ old_string: before(o), new_string: after(o) });

// The files a write tool's input names, with line counts: { file, lines, created }.
export function filesIn(input, said) {
  const patch = [input, ...Object.values(input || {})].find(v => typeof v === 'string' && v.includes('*** Begin Patch'));
  if (patch) return patchFiles(patch).map(f => ({ file: f.file, lines: Math.max(f.add, f.del), created: f.created }));
  const file = input && pick(input, ['file_path', 'path', 'filePath', 'Path']);
  if (!file) return [];
  const old = before(input), content = pick(input, ['content', 'file_text', 'Content']) ?? (old === undefined ? after(input) : undefined);
  const lines = linesChanged(Array.isArray(input.edits) ? { edits: input.edits.filter(Boolean).map(pair) } : content !== undefined ? { content } : pair(input));
  return [{ file, lines, created: old === '' || (content !== undefined && /^(<result>\s*)?(file )?(successfully )?created\b/i.test(said || '')) }];
}

// Most agents do not say how long a command ran, which is needed to find the files
// it changed. So its start is noted, under a name that gives nothing away.
const note = e => path.join(homeDir(), 'running', crypto.createHash('sha256').update(JSON.stringify([e.sid, e.id || e.input])).digest('hex').slice(0, 32));
function started(e, now) {
  try {
    const file = note(e), dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (now - fs.statSync(path.join(dir, f)).mtimeMs > 86400_000) fs.rmSync(path.join(dir, f)); // never finished
    fs.writeFileSync(file, String(now));
  } catch {}
}
function ran(e, now) {
  try {
    const file = note(e), at = Number(fs.readFileSync(file, 'utf8'));
    fs.rmSync(file);
    return at > 0 && at <= now ? now - at : 0;
  } catch { return 0; }
}

// A tool call → payloads. `kinds` lists the agent's own tool names.
export function toolCall(base, e, kinds) {
  const done = e.is === 'after', input = e.input || {}, is = k => (kinds[k] || []).includes(e.tool);
  const call = { ...base, hook_event_name: done ? 'PostToolUse' : 'PreToolUse', tool_name: e.tool, ...(e.id ? { tool_use_id: e.id } : {}) };
  if (is('read')) return [{ ...call, tool_name: 'Read' }];
  if (is('delegate')) return [{ ...call, tool_name: 'Agent' }];
  if (is('write')) {
    if (done && e.broke) return [];
    const list = filesIn(input, e.said);
    // The worker can only walk to one of them.
    return (done ? list : list.slice(0, 1)).map((f, i) => ({
      ...call,
      tool_name: f.created ? 'Write' : 'Edit',
      ...(e.id ? { tool_use_id: `${e.id}:${i}` } : {}),
      tool_input: { file_path: path.resolve(base.cwd, f.file) },
      ...(done && f.lines !== undefined ? { town_lines: f.lines } : {}),
      ...(f.created ? { tool_response: { type: 'create' } } : {}),
    }));
  }
  if (is('run')) {
    const command = typeof input.command === 'string' ? input.command : pick(input, ['CommandLine']) || '';
    // Searching and finding nothing also exits 1, so how a read ended says nothing.
    if (onlyReads(command)) return [{ ...call, tool_name: 'Read' }];
    const run = { ...call, tool_name: 'Bash', tool_input: { command } };
    if (!done) { if (e.ms === undefined) started(e, base.ts); return [run]; }
    const noted = ran(e, base.ts);
    run.duration_ms = e.ms ?? noted;
    // Not known: still running in the background, stopped, or refused.
    if (!Number.isInteger(e.exit)) return [{ ...run, town_unsure: true }];
    return [e.exit ? { ...run, hook_event_name: 'PostToolUseFailure' } : run];
  }
  return [call];
}

export function payloads(e, kinds, ts = Date.now()) {
  if (!e || !e.sid) return [];
  const base = { session_id: String(e.sid), cwd: e.cwd || process.cwd(), ts };
  if (e.is === 'before' || e.is === 'after') return toolCall(base, e, kinds);
  if (e.is === 'needs') return [{ ...base, hook_event_name: 'Notification', notification_type: 'permission_prompt' }];
  if (e.is === 'idle') return [{ ...base, hook_event_name: 'Notification', notification_type: 'idle_prompt' }];
  if (e.is === 'answered') return [{ ...base, hook_event_name: 'PreToolUse', tool_name: 'answered' }];
  if (!NAMES[e.is]) return [];
  return [{ ...base, hook_event_name: NAMES[e.is], ...(typeof e.prompt === 'string' ? { prompt: e.prompt.slice(0, 500) } : {}) }];
}

// The text of a tool's result, whatever it is wrapped in.
export const textOf = r => (typeof r === 'string' ? r : Array.isArray(r) ? r.map(textOf).join('') : r && typeof r === 'object' ? textOf(r.text ?? r.llmContent ?? r.content ?? r.text_result_for_llm ?? '') : '');

export const number = m => (m ? Number(m[1]) : undefined);

// An agent that runs a command for each event, set up in a settings file.
export function hooked({ kinds, read, ...agent }) {
  return { ...agent, translate: async raw => payloads(read(raw), kinds, raw.ts) };
}

// Hooks run while the agent waits, and some agents take a hook that fails for a
// refusal. If this copy of Agent Arcadia is gone, nothing should come of it.
export const guarded = command => `${command} 2>/dev/null || true`;
