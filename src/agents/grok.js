// Grok Build, which Cursor's terminal agent has become part of.
import os from 'node:os';
import path from 'node:path';
import { guarded, hooked } from './shared.js';

const dir = () => process.env.GROK_HOME || path.join(os.homedir(), '.grok');
const IS = { SessionStart: 'start', UserPromptSubmit: 'prompt', PreToolUse: 'before', PostToolUse: 'after', PostToolUseFailure: 'after', Notification: 'needs', Stop: 'done', StopFailure: 'failed', StopCancelled: 'stopped', SessionEnd: 'end' };

export const grok = hooked({
  label: 'Grok Build',
  dir,
  file: () => path.join(dir(), 'hooks', 'agent-arcadia.json'),
  own: {},
  events: Object.keys(IS),
  entry: (ev, command) => ({ hooks: [{ type: 'command', command: guarded(command), timeout: ev === 'SessionEnd' ? 3 : 10 }] }),
  next: 'Restart Grok if it is open.',
  kinds: {
    read: ['read_file', 'grep', 'list_dir', 'web_search', 'web_fetch', 'lsp', 'get_task_output'],
    write: ['search_replace', 'write', 'apply_patch'],
    run: ['run_terminal_command', 'bash'],
    delegate: ['spawn_subagent', 'task'],
  },
  read(raw) {
    const ev = raw.hook_event_name, out = raw.toolResult || {}, type = raw.notificationType;
    if (ev === 'Notification' && !/^(permission_prompt|elicitation_dialog|idle_prompt)$/.test(type)) return null;
    // Helpers have sessions of their own, in which only the work matters.
    if (raw.subagentType && !/ToolUse|SessionEnd/.test(ev)) return null;
    // At the end of a session it says Stop once more, for no turn.
    if (ev === 'Stop' && raw.reason !== 'end_turn') return null;
    return {
      // All it says when you stop a turn before the first answer, a minute later.
      is: type === 'idle_prompt' ? 'idle' : IS[ev], sid: raw.sessionId, cwd: raw.cwd || raw.workspaceRoot, prompt: raw.prompt, id: raw.toolUseId, tool: raw.toolName, input: raw.toolInput, ms: raw.durationMs,
      // An edit that did not find its place still counts as a tool that ran.
      broke: ev === 'PostToolUseFailure' || (raw.toolName === 'search_replace' && Boolean(raw.toolResult) && !raw.toolResultTruncated && !JSON.stringify(out).includes('"absolute_path"')),
      exit: raw.isBackgrounded || out.signal ? undefined : out.exit_code,
    };
  },
});
