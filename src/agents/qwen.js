// Qwen Code. Its hooks are close to Claude Code's; the tools have other names.
import os from 'node:os';
import path from 'node:path';
import { guarded, hooked, textOf } from './shared.js';

const dir = () => process.env.QWEN_HOME || path.join(os.homedir(), '.qwen');
const IS = { SessionStart: 'start', UserPromptSubmit: 'prompt', PreToolUse: 'before', PostToolUse: 'after', PostToolUseFailure: 'after', Notification: 'needs', Stop: 'done', StopFailure: 'failed', SessionEnd: 'end' };

export const qwen = hooked({
  label: 'Qwen Code',
  dir,
  file: () => path.join(dir(), 'settings.json'),
  events: Object.keys(IS),
  entry: (ev, command) => ({ hooks: [{ type: 'command', command: guarded(command), timeout: 10 }] }),
  next: 'Restart Qwen Code if it is open.',
  kinds: {
    read: ['read_file', 'read_many_files', 'grep_search', 'glob', 'list_directory', 'web_fetch', 'web_search'],
    write: ['write_file', 'edit', 'notebook_edit'],
    run: ['run_shell_command'],
    delegate: ['agent', 'task'],
  },
  read(raw) {
    const ev = raw.hook_event_name, broke = ev === 'PostToolUseFailure', input = raw.tool_input || {};
    if (ev === 'Notification' && !/^(permission_prompt|idle_prompt)$/.test(raw.notification_type)) return null;
    // A helper's own prompt and end are not the session's.
    if (raw.agent_id && !/ToolUse|Notification/.test(ev)) return null;
    return {
      is: raw.notification_type === 'idle_prompt' ? 'idle' : IS[ev], sid: raw.session_id, cwd: raw.cwd, prompt: raw.submitted_prompt || raw.prompt,
      id: raw.tool_use_id, tool: raw.tool_name, input, ms: raw.duration_ms, said: textOf(raw.tool_response), broke,
      exit: input.is_background || raw.is_interrupt ? undefined : broke ? (/\bExit Code: [1-9]/.test(raw.error) ? 1 : undefined) : 0,
    };
  },
});
