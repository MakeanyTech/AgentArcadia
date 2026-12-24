// Kimi Code. Hooks are [[hooks]] tables in its config.toml.
import os from 'node:os';
import path from 'node:path';
import { guarded, hooked, number, textOf } from './shared.js';

const dir = () => process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code');
const IS = { SessionStart: 'start', UserPromptSubmit: 'prompt', PreToolUse: 'before', PostToolUse: 'after', PostToolUseFailure: 'after', PermissionRequest: 'needs', PermissionResult: 'answered', Stop: 'done', StopFailure: 'failed', Interrupt: 'stopped', SessionEnd: 'end' };

export const kimi = hooked({
  label: 'Kimi Code',
  dir,
  file: () => path.join(dir(), 'config.toml'),
  toml: true,
  events: Object.keys(IS),
  entry: (ev, command) => ({ event: ev, command: guarded(command), timeout: 10 }),
  next: 'Sessions that are open pick it up by themselves.',
  kinds: {
    read: ['Read', 'Grep', 'Glob', 'FetchURL', 'WebSearch', 'ReadMediaFile'],
    write: ['Write', 'Edit'],
    run: ['Bash'],
    delegate: ['Agent', 'AgentSwarm'],
  },
  read(raw) {
    const ev = raw.hook_event_name, broke = ev === 'PostToolUseFailure', input = raw.tool_input || {};
    if (raw.agent_id && raw.agent_id !== 'main' && !/ToolUse|Permission/.test(ev)) return null;
    return {
      is: IS[ev], sid: raw.session_id, cwd: raw.cwd, prompt: textOf(raw.prompt), id: raw.tool_call_id, tool: raw.tool_name, input, broke,
      exit: input.run_in_background ? undefined : broke ? number(/Command failed with exit code: (\d+)\.?\s*$/.exec(raw.error?.message || '')) : 0,
    };
  },
});
