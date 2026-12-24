// Goose. It takes hooks from plugins, which are folders in ~/.agents/plugins.
import os from 'node:os';
import path from 'node:path';
import { guarded, hooked, textOf } from './shared.js';

const plugin = () => path.join(os.homedir(), '.agents', 'plugins', 'agent-arcadia');
const IS = { SessionStart: 'start', UserPromptSubmit: 'prompt', PreToolUse: 'before', PostToolUse: 'after', PostToolUseFailure: 'after', Stop: 'done', SessionEnd: 'end' };

export const goose = hooked({
  label: 'Goose',
  dir: () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'goose'),
  file: () => path.join(plugin(), 'hooks', 'hooks.json'),
  own: {},
  manifest: { file: () => path.join(plugin(), 'plugin.json'), json: { name: 'agent-arcadia', version: '1.0.0', description: "Shows Goose's work in Agent Arcadia" } },
  events: Object.keys(IS),
  entry: (ev, command) => ({ hooks: [{ type: 'command', command: guarded(command), timeout: 10 }] }),
  next: 'Restart Goose if it is open.',
  kinds: {
    read: ['tree', 'read_image', 'analyze', 'load', 'load_skill'],
    write: ['write', 'edit'],
    run: ['shell'],
    delegate: ['delegate'],
  },
  read(raw) {
    // Other agents may look in this folder too. Only Goose names events this way.
    if (typeof raw.event !== 'string' || raw.hook_event_name) return null;
    const out = raw.tool_output || {};
    return { is: IS[raw.event], sid: raw.session_id, cwd: raw.working_dir, prompt: raw.message, id: raw.tool_call_id, tool: raw.tool_name, input: raw.tool_input, said: textOf(out), broke: raw.event === 'PostToolUseFailure', exit: out.structuredContent?.exit_code };
  },
});
