// Runs inside Pi, as an extension.
import { reporter } from './sender.js';
import { textOf } from './shared.js';

const kinds = { read: ['read', 'grep', 'find', 'ls'], write: ['write', 'edit'], run: ['bash'], delegate: [] };

export function connect(node, script) {
  const { tell, idle } = reporter(node, script, 'pi', kinds);
  return pi => {
    const inputs = new Map();
    let trouble = null;
    const on = (name, fn) => pi.on(name, async (event, ctx) => {
      try { await fn(event || {}, { sid: ctx.sessionManager.getSessionId(), cwd: ctx.cwd }); } catch {}
    });
    on('session_start', (e, at) => { if (e.reason !== 'reload') tell({ ...at, is: 'start' }); });
    on('before_agent_start', (e, at) => { trouble = null; if (e.prompt) tell({ ...at, is: 'prompt', prompt: e.prompt }); });
    on('tool_execution_start', (e, at) => {
      inputs.set(e.toolCallId, e.args);
      tell({ ...at, is: 'before', id: e.toolCallId, tool: e.toolName, input: e.args, ms: 0 });
    });
    on('tool_execution_end', (e, at) => {
      const input = inputs.get(e.toolCallId), { content, structuredContent } = e.result || {};
      inputs.delete(e.toolCallId);
      tell({ ...at, is: 'after', id: e.toolCallId, tool: e.toolName, input, ms: e.durationMs || 0, said: textOf(content), broke: e.isError, exit: structuredContent?.exit_code });
    });
    // Another extension asks you something; Pi itself never asks for permission.
    on('ui_prompt_start', (e, at) => tell({ ...at, is: 'needs' }));
    on('ui_prompt_end', (e, at) => tell({ ...at, is: 'answered' }));
    on('agent_end', e => { trouble = e.messages?.at(-1)?.stopReason === 'error' ? 'failed' : null; });
    on('agent_settled', (e, at) => tell({ ...at, is: e.aborted ? 'stopped' : trouble || 'done' }));
    on('session_shutdown', async (e, at) => {
      if (e.reason === 'reload') return;
      tell({ ...at, is: 'end' });
      await idle();
    });
  };
}
