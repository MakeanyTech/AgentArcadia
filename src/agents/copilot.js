// GitHub Copilot CLI. It says a command that ran was a success whatever came of
// it; the exit code is only in the last line of the result.
import os from 'node:os';
import path from 'node:path';
import { guarded, hooked, number, textOf } from './shared.js';

const dir = () => process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
const IS = { SessionStart: 'start', UserPromptSubmit: 'prompt', PreToolUse: 'before', PostToolUse: 'after', PostToolUseFailure: 'after', Stop: 'done', SessionEnd: 'end' };

export const copilot = hooked({
  label: 'Copilot CLI',
  dir,
  file: () => path.join(dir(), 'hooks', 'agent-arcadia.json'),
  own: { version: 1 },
  // With these names it sends what Claude Code would, but for the last, which has only this one.
  events: [...Object.keys(IS), 'ErrorOccurred', 'notification'],
  entry: (ev, command) => ({ type: 'command', bash: guarded(command), timeoutSec: 10 }),
  next: 'Restart Copilot if it is open.',
  kinds: {
    read: ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'view', 'grep', 'rg', 'glob', 'web_fetch', 'web_search', 'read_bash', 'read_agent'],
    write: ['Write', 'Edit', 'create', 'edit', 'str_replace_editor', 'apply_patch'],
    run: ['Bash', 'bash'],
    delegate: ['Agent', 'Task', 'task'],
  },
  read(raw) {
    const ev = raw.hook_event_name, e = { is: IS[ev], sid: raw.session_id || raw.sessionId, cwd: raw.cwd, prompt: raw.prompt };
    if (ev === 'Notification') return /^(permission_prompt|elicitation_dialog)$/.test(raw.notification_type) ? { ...e, is: 'needs' } : null;
    if (ev === 'ErrorOccurred') return raw.recoverable === false ? { ...e, is: 'failed' } : null;
    const said = textOf(raw.tool_result);
    return { ...e, id: raw.tool_use_id, tool: raw.tool_name, input: raw.tool_input, said, broke: ev === 'PostToolUseFailure', exit: number(/<shellId: \S+ completed with exit code (\d+)>\s*$/.exec(said)) };
  },
});
