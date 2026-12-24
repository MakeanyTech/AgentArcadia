// Runs inside Amp, as a plugin. Amp has plugins decide on every tool call they
// hear of beforehand, and does not say whether "allow" skips its own rules. The
// town must not decide anything, so tool calls are only heard of once they end.
import { reporter } from './sender.js';

const kinds = { read: ['Read', 'Grep', 'glob', 'finder', 'web_search', 'read_web_page', 'librarian', 'oracle'], write: ['create_file', 'edit_file', 'apply_patch'], run: ['Bash', 'shell_command'], delegate: ['Task'] };

export function connect(node, script) {
  const { tell } = reporter(node, script, 'amp', kinds);
  return amp => {
    const last = new Map(); // thread → when it was last heard of
    const cwd = () => { const root = amp.system?.workspaceRoot; return root ? amp.helpers.filePathFromURI(root) : process.cwd(); };
    const on = (name, fn) => amp.on(name, async e => { try { fn(e, { sid: e.thread.id, cwd: cwd() }); last.set(e.thread.id, Date.now()); } catch {} });
    on('session.start', (e, at) => tell({ ...at, is: 'start' }));
    on('agent.start', (e, at) => tell({ ...at, is: 'prompt', prompt: e.message }));
    on('agent.end', (e, at) => tell({ ...at, is: e.status === 'cancelled' ? 'stopped' : e.status === 'error' ? 'failed' : 'done' }));
    on('tool.result', (e, at) => {
      const ms = last.has(at.sid) ? Date.now() - last.get(at.sid) : 0, out = e.output, call = { ...at, id: e.toolUseID, tool: e.tool, input: e.input, ms };
      tell({ ...call, is: 'before' });
      tell({ ...call, is: 'after', said: typeof out === 'string' ? out : '', broke: e.status !== 'done', exit: e.status === 'cancelled' ? undefined : out?.exitCode ?? out?.exit_code });
    });
  };
}
