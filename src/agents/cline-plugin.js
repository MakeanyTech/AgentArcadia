// Runs inside Cline, as a plugin with a copy for each session. It only listens to
// events: with a hook around each tool, Cline prints a warning of its own.
import { reporter } from './sender.js';

const kinds = { read: ['read_files', 'search_codebase', 'fetch_web_content', 'list_files'], write: ['editor', 'apply_patch'], run: ['run_commands', 'bash'], delegate: ['spawn_agent', 'use_subagents'] };

// One call can run several commands, each with a result of its own.
const command = c => (typeof c === 'string' ? c : c && typeof c.command === 'string' ? [c.command, ...(Array.isArray(c.args) ? c.args : [])].join(' ') : '');
const commands = input => (Array.isArray(input?.commands) ? { command: input.commands.map(command).join('\n') } : input);
export function exitOf(output) {
  const codes = (Array.isArray(output) ? output : [output]).map(r => (r?.success === true ? 0 : Number(/^Command exited with code (\d+)/.exec(r?.error || '')?.[1] ?? NaN)));
  return codes.find(c => c > 0) ?? (codes.length && codes.every(c => c === 0) ? 0 : undefined);
}

// What you said, without what Cline adds for the model.
export function promptOf(message) {
  if (message?.role !== 'user') return '';
  const text = (message.content || []).filter(p => p?.type === 'text').map(p => p.text).join(' ').replace(/<\/?user_input[^>]*>/g, '').trim();
  return text.startsWith('[SYSTEM]') ? '' : text;
}

export function connect(node, script) {
  const { tell, idle } = reporter(node, script, 'cline', kinds);
  // One session: `of` is { cwd, sid }, though the id may only come with an event.
  return of => {
    const running = new Map();
    let begun = false;
    const at = s => ({ cwd: of.cwd, sid: of.sid ||= s.conversationId || s.agentId });
    return {
      async end() {
        if (begun) tell({ ...at({}), is: 'end' });
        await idle();
      },
      async onEvent({ type, snapshot, toolCall, message, result }) {
        try {
          if (!snapshot) return;
          const me = at(snapshot), call = toolCall && { ...me, id: toolCall.toolCallId, tool: toolCall.toolName, input: commands(toolCall.input) };
          if (type === 'tool-started') {
            running.set(call.id, Date.now());
            tell({ ...call, is: 'before', ms: 0 });
          }
          if (type === 'tool-finished') {
            const part = (message?.content || []).find(p => p?.type === 'tool-result') || {}, out = part.output;
            const ms = Date.now() - (running.get(call.id) ?? Date.now());
            running.delete(call.id);
            tell({ ...call, is: 'after', ms, said: typeof out?.result === 'string' ? out.result : '', broke: Boolean(part.isError) || out?.success === false, exit: exitOf(out) });
          }
          // A helper's own prompt and end are not the session's.
          if (snapshot.parentAgentId) return;
          if (type === 'run-started') {
            if (!begun) tell({ ...me, is: 'start' });
            begun = true;
            const prompt = (snapshot.messages || []).map(promptOf).filter(Boolean).at(-1);
            tell({ ...me, is: 'prompt', prompt });
          }
          if (type === 'run-finished') tell({ ...me, is: { aborted: 'stopped', failed: 'failed' }[result?.status] || 'done' });
          if (type === 'run-failed') tell({ ...me, is: 'failed' });
          if (type === 'run-finished' || type === 'run-failed') await idle();
        } catch {}
      },
    };
  };
}
