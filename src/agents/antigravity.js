// Google's Antigravity, whose terminal agent is agy.
import os from 'node:os';
import path from 'node:path';
import { hooked, number } from './shared.js';

const IS = { SessionStart: 'start', PreInvocation: 'prompt', PreToolUse: 'before', PostToolUse: 'after', Stop: 'done' };
const GROUPED = new Set(['PreToolUse', 'PostToolUse']);

export const antigravity = hooked({
  label: 'Antigravity',
  dir: () => path.join(os.homedir(), '.gemini', 'antigravity-cli'),
  file: () => path.join(os.homedir(), '.gemini', 'config', 'hooks.json'),
  under: 'agent-arcadia',
  events: Object.keys(IS),
  // It reads the answer as JSON, so there has to be one.
  entry(ev, command) {
    const hook = { type: 'command', command: `${command} 2>/dev/null; echo '{}'`, timeout: 10 };
    return GROUPED.has(ev) ? { matcher: '*', hooks: [hook] } : hook;
  },
  next: 'Restart Antigravity if it is open.',
  kinds: {
    read: ['read_file', 'view_file', 'search_web', 'list_dir', 'grep_search', 'find_by_name', 'read_resource', 'list_resources'],
    write: ['write_file', 'edit_file', 'write_to_file', 'replace_file_content'],
    run: ['run_command'],
    delegate: ['invoke_subagent'],
  },
  read(raw) {
    const ev = raw.hookEventName, sid = raw.rootConversationId || raw.conversationId, call = raw.toolCall || {};
    if (sid !== raw.conversationId && !/ToolUse/.test(ev)) return null;
    // The first request to the model is the one your prompt made.
    if (ev === 'PreInvocation' && raw.invocationNum !== 0) return null;
    const e = { is: IS[ev], sid, cwd: raw.workspacePaths?.[0] || raw.cwd, prompt: raw.lastUserInput };
    if (ev === 'Stop') return { ...e, is: raw.terminationReason === 'USER_CANCELED' ? 'stopped' : raw.terminationReason === 'ERROR' ? 'failed' : 'done' };
    return { ...e, id: call.id, tool: call.name, input: call.args, broke: Boolean(raw.error), exit: number(/^Command exited with code (\d+)/.exec(raw.result || '') || /exit(?:ed with)? (?:code|status) (\d+)/.exec(raw.error || '')) };
  },
});
