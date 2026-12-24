// Gemini CLI. A command's exit code is only in the text of its result, and only
// when it is not 0.
import os from 'node:os';
import path from 'node:path';
import { guarded, hooked, number, textOf } from './shared.js';

const dir = () => path.join(process.env.GEMINI_CLI_HOME || os.homedir(), '.gemini');
const IS = { SessionStart: 'start', BeforeAgent: 'prompt', BeforeTool: 'before', AfterTool: 'after', Notification: 'needs', AfterAgent: 'done', SessionEnd: 'end' };

export function exitIn(text, input = {}) {
  if (input.is_background || /^Command (was cancelled|moved to background)|\n(Signal|Background PIDs): /.test(text)) return undefined;
  return number(/\nExit Code: (\d+)(\nProcess Group PGID: \d+)?(\n<\/untrusted_context>)?\s*$/.exec(text)) ?? 0;
}

export const gemini = hooked({
  label: 'Gemini CLI',
  dir,
  file: () => path.join(dir(), 'settings.json'),
  events: Object.keys(IS),
  entry: (ev, command) => ({ hooks: [{ type: 'command', command: guarded(command), timeout: 10_000 }] }), // here in milliseconds
  next: 'Restart Gemini CLI if it is open.',
  kinds: {
    read: ['read_file', 'read_many_files', 'grep_search', 'glob', 'list_directory', 'web_fetch', 'google_web_search', 'read_background_output'],
    write: ['write_file', 'replace'],
    run: ['run_shell_command'],
    delegate: ['invoke_agent'],
  },
  read(raw) {
    const r = raw.tool_response || {}, said = textOf(r).replace(/^<untrusted_context>\n/, ''), broke = Boolean(r.error);
    return { is: IS[raw.hook_event_name], sid: raw.session_id, cwd: raw.cwd, prompt: raw.prompt, tool: raw.tool_name, input: raw.tool_input, said, broke, exit: exitIn(said, raw.tool_input) };
  },
});
