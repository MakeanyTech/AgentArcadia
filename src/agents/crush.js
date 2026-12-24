// Crush. A command's exit code is only in the text of its result, and only when
// it is not 0.
import os from 'node:os';
import path from 'node:path';
import { guarded, hooked, number } from './shared.js';

const dir = () => process.env.CRUSH_GLOBAL_CONFIG || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'crush');
const IS = { SessionStart: 'start', TurnStart: 'prompt', PreToolUse: 'before', PostToolUse: 'after', PostToolUseFailure: 'after', PermissionRequest: 'needs', PermissionResult: 'answered', TurnEnd: 'done', StopFailure: 'failed', Interrupt: 'stopped', SessionEnd: 'end' };

export const crush = hooked({
  label: 'Crush',
  dir,
  file: () => path.join(dir(), 'crush.json'),
  events: Object.keys(IS),
  entry: (ev, command) => ({ name: 'agent-arcadia', command: guarded(command), timeout: 10 }),
  next: 'Restart Crush if it is open.',
  kinds: {
    read: ['view', 'grep', 'glob', 'ls', 'fetch', 'agentic_fetch', 'sourcegraph', 'job_output'],
    write: ['write', 'edit', 'multiedit'],
    run: ['bash'],
    delegate: ['agent'],
  },
  read(raw) {
    const said = String(raw.tool_response || ''), broke = raw.hook_event_name === 'PostToolUseFailure';
    const away = raw.tool_input?.run_in_background || /^Background shell started/.test(said);
    return {
      is: IS[raw.hook_event_name], sid: raw.session_id, cwd: raw.cwd, id: raw.tool_use_id, tool: raw.tool_name, input: raw.tool_input, said, broke,
      exit: broke || away ? undefined : number(/(?:^|\n)Exit code (\d+)\s*(?:<cwd>[^\n]*<\/cwd>)?\s*$/.exec(said)) ?? 0,
    };
  },
});
