// Runs inside OpenCode, in both of its plugin systems (1 and 2), and inside Kilo,
// which is built on OpenCode 1. Turns what it sees into the events the town
// already knows, shaped as Claude Code's are.
// OpenCode waits for its plugins, so nothing here may be slow or throw: events
// line up and go out in the background, through `agent-arcadia hook`.
import path from 'node:path';
import { onlyReads } from './codex.js';
import { atMost, sender } from './sender.js';

const READ = new Set(['read', 'grep', 'glob', 'list', 'lsp', 'codesearch', 'webfetch', 'websearch', 'session_search', 'read_mcp_resource']);
const WRITE = new Set(['write', 'edit', 'multiedit', 'patch', 'apply_patch']);
const RUN = new Set(['bash', 'shell']);
const DELEGATE = new Set(['task', 'subagent']);

const countLines = s => (typeof s === 'string' && s ? s.replace(/\n$/, '').split('\n').length : 0);

// The files a finished write tool changed: names and line counts only.
export function filesOf(tool, input = {}, { metadata = {}, output } = {}) {
  if (tool === 'write') return [{ file: input.path || input.filePath, lines: countLines(input.content), created: metadata.exists === false || /^Created /.test(output) }];
  const list = metadata.files || (metadata.filediff ? [{ ...metadata.filediff, status: input.oldString === '' ? 'added' : 'modified' }] : []);
  return list
    .filter(f => ![f.status, f.type].some(s => s === 'deleted' || s === 'delete')) // buildings never shrink
    .map(f => ({ file: f.movePath || f.filePath || f.file, lines: Math.max(f.additions || 0, f.deletions || 0), created: f.status === 'added' || f.type === 'add' }));
}

// Where a write tool is about to work. The worker can only walk to one file.
const headedFor = input => input.path || input.filePath || (/^\*\*\* (?:Add|Update) File: (.+?)\s*$/m.exec(input.patchText || '') || [])[1];

// A tool call → payloads. `done` is its result, or nothing when it is starting.
export function toolEvents({ id, tool, input, cwd }, done, ms) {
  input ||= {};
  const base = { hook_event_name: done ? 'PostToolUse' : 'PreToolUse', tool_name: tool, tool_use_id: id };
  if (READ.has(tool)) return [{ ...base, tool_name: 'Read' }];
  if (DELEGATE.has(tool)) return [{ ...base, tool_name: 'Agent' }];
  if (WRITE.has(tool)) {
    const files = done ? filesOf(tool, input, done) : [{ file: headedFor(input) }];
    return files.filter(f => typeof f.file === 'string' && f.file).map((f, i) => ({
      ...base,
      tool_name: f.created ? 'Write' : 'Edit',
      tool_use_id: `${id}:${i}`,
      tool_input: { file_path: path.resolve(cwd, f.file) },
      ...(done ? { town_lines: f.lines } : {}),
      ...(f.created ? { tool_response: { type: 'create' } } : {}),
    }));
  }
  if (RUN.has(tool)) {
    // Searching and finding nothing also exits 1, so how a read ended says nothing.
    if (onlyReads(input.command)) return [{ ...base, tool_name: 'Read' }];
    const run = { ...base, tool_name: 'Bash', tool_input: { command: input.command } };
    if (!done) return [run];
    const { exit } = done.metadata || {};
    // No exit code: still running in the background, stopped, or out of time.
    if (!Number.isInteger(exit)) return [{ ...run, duration_ms: ms, town_unsure: true }];
    return [{ ...run, duration_ms: ms, ...(exit ? { hook_event_name: 'PostToolUseFailure' } : {}) }];
  }
  return [base];
}

// What both plugin systems share. `find(id)` looks up a session: { parent, cwd },
// or null when it is not one for this copy of the plugin to report.
export function watcher(send, find, patience = 400) {
  const known = new Map(), calls = new Map(), working = new Set(), seen = new Set(), trouble = new Map();
  const asking = new Map(); // session → questions not yet passed on
  let line = Promise.resolve(), count = 0;

  const session = id => {
    if (!known.has(id)) known.set(id, Promise.resolve().then(() => find(id)).catch(() => undefined).then(s => { if (s === undefined) known.delete(id); return s || null; }));
    return known.get(id);
  };
  // Helpers work in sessions of their own; in town they are their parent.
  const rootOf = async id => {
    for (let n = 0; n < 10; n++) {
      const s = await session(id);
      if (!s) return null;
      if (!s.parent) return { id, cwd: s.cwd };
      id = s.parent;
    }
    return null;
  };
  // Runs in the order things happened, though looking a session up takes a moment.
  const later = (id, make) => {
    const ts = Date.now();
    line = line.then(async () => {
      const root = id && (await rootOf(id));
      if (!root) return;
      const own = root.id === id;
      // Each gets an id, or the town takes two alike within seconds for one told twice.
      send((make({ own, cwd: root.cwd, root: root.id }) || []).map(e => ({ session_id: root.id, cwd: root.cwd, ts, tool_use_id: `${id}:${ts}:${count++}`, ...e })));
    }).catch(() => {});
  };

  const hush = id => { for (const t of asking.get(id) || []) clearTimeout(t); asking.delete(id); };
  const ended = id => later(id, () => (seen.delete(id) ? [{ hook_event_name: 'SessionEnd' }] : []));

  return {
    prompt: (id, text) => later(id, ({ own }) => {
      if (!own) return;
      working.add(id);
      trouble.delete(id);
      const first = !seen.has(id);
      seen.add(id);
      return [...(first ? [{ hook_event_name: 'SessionStart' }] : []), { hook_event_name: 'UserPromptSubmit', prompt: String(text || '').slice(0, 500) }];
    }),
    begin: (id, call, tool, input) => {
      const c = { tool, input, start: Date.now() };
      calls.set(call, c);
      later(id, ({ root, cwd }) => { working.add(root); trouble.delete(root); return toolEvents({ id: call, tool, input, cwd }); });
    },
    // `done` is missing when the tool did not get to do its work.
    finish: (id, call, done, input) => {
      const c = calls.get(call);
      if (!c) return;
      calls.delete(call);
      const ms = Date.now() - c.start;
      if (done) later(id, ({ cwd }) => toolEvents({ id: call, tool: c.tool, input: input || c.input, cwd }, done, ms));
    },
    // Kilo and OpenCode can answer their own questions (--auto), at once. Only one
    // still open a moment later is for you.
    needsYou: (id, type) => {
      const timer = setTimeout(() => { asking.get(id)?.delete(timer); later(id, () => [{ hook_event_name: 'Notification', notification_type: type }]); }, patience);
      timer.unref?.();
      if (!asking.has(id)) asking.set(id, new Set());
      asking.get(id).add(timer);
    },
    // The time spent waiting for you is not time the tool was running.
    answered: (id, call) => { hush(id); const c = calls.get(call); if (c) c.start = Date.now(); later(id, () => [{ hook_event_name: 'PreToolUse', tool_name: 'answered' }]); },
    trouble: (id, how) => later(id, ({ own }) => { if (own) trouble.set(id, how); }),
    stopped: (id, how = 'Stop') => {
      hush(id);
      later(id, ({ own }) => {
        if (!own || !working.delete(id)) return;
        const event = trouble.get(id) || how;
        trouble.delete(id);
        return [{ hook_event_name: event }];
      });
    },
    ended,
    // Only once the line has moved, as it may still hold a session's first prompt.
    endAll: () => { line = line.then(() => { for (const id of seen) ended(id); }); },
    async settled() { for (let l; l !== line;) await (l = line); },
  };
}

export function connect(node, script) {
  const { send, idle } = sender(node, script, 'opencode');
  const finish = w => atMost(2000, w.settled().then(idle));

  // OpenCode 1. One copy per project folder, which only hears of its own sessions.
  function server({ client, directory }) {
    const w = watcher(send, async id => {
      const { data } = await client.session.get({ path: { id } });
      return data ? { parent: data.parentID, cwd: data.directory || directory } : undefined;
    });
    const asked = new Map();
    return {
      async 'chat.message'({ sessionID }, { parts }) {
        const text = (parts || []).filter(p => p.type === 'text' && !p.synthetic).map(p => p.text).join(' ');
        if (text.trim()) w.prompt(sessionID, text);
      },
      async 'tool.execute.before'({ tool, sessionID, callID }, { args }) { w.begin(sessionID, callID, tool, args); },
      async event({ event: { type, properties: p = {} } }) {
        if (type === 'message.part.updated') {
          // Failed tools are only heard of here, not in tool.execute.after.
          const { type: kind, state, callID, sessionID } = p.part || {};
          if (kind !== 'tool' || !state) return;
          if (state.status === 'completed') w.finish(sessionID, callID, state, state.input);
          else if (state.status === 'error') w.finish(sessionID, callID);
        } else if (type === 'permission.asked') { asked.set(p.id, p.tool?.callID); w.needsYou(p.sessionID, 'permission_prompt'); }
        else if (type === 'question.asked') w.needsYou(p.sessionID, 'elicitation_dialog');
        else if (type === 'permission.replied' || type === 'question.replied' || type === 'question.rejected') { w.answered(p.sessionID, asked.get(p.requestID)); asked.delete(p.requestID); if (p.reply === 'reject') w.trouble(p.sessionID, 'Interrupt'); }
        else if (type === 'session.error') w.trouble(p.sessionID, p.error?.name === 'MessageAbortedError' ? 'Interrupt' : 'StopFailure');
        else if (type === 'session.idle') w.stopped(p.sessionID);
        else if (type === 'session.deleted') w.ended(p.info?.id || p.sessionID);
      },
      async dispose() { w.endAll(); await finish(w); },
    };
  }

  // OpenCode 2. One server runs every project, with a copy of the plugin for each
  // folder. Tools are only heard of in their own folder, but events everywhere.
  async function setup(ctx) {
    const here = ctx.location.directory;
    const w = watcher(send, async id => {
      const s = await ctx.session.get({ sessionID: id });
      const at = s.location || {};
      return at.directory === here && at.workspaceID === ctx.location.workspaceID ? { parent: s.parentID, cwd: at.directory } : null;
    });
    await ctx.session.hook('prompt', e => { w.prompt(e.sessionID, e.prompt?.text); });
    await ctx.tool.hook('execute.before', e => { w.begin(e.sessionID, e.id, e.tool, e.input); });
    await ctx.tool.hook('execute.after', e => { w.finish(e.sessionID, e.id, e.status === 'completed' ? e.result : undefined, e.input); });

    const asked = new Map(), on = {
      'session.execution.succeeded': d => w.stopped(d.sessionID),
      'session.execution.failed': d => w.stopped(d.sessionID, 'StopFailure'),
      'session.execution.interrupted': d => { if (d.reason !== 'superseded') w.stopped(d.sessionID, 'Interrupt'); },
      'session.archived': d => w.ended(d.sessionID),
      'session.deleted': d => w.ended(d.sessionID),
      'permission.asked': d => { asked.set(d.id, d.source?.id); w.needsYou(d.sessionID, 'permission_prompt'); },
      'permission.replied': d => { w.answered(d.sessionID, asked.get(d.requestID)); asked.delete(d.requestID); },
      'form.created': d => w.needsYou(d.form.sessionID, 'elicitation_dialog'),
      'form.replied': d => w.answered(d.sessionID),
      'form.cancelled': d => w.answered(d.sessionID),
    };
    const stop = new AbortController();
    (async () => {
      for await (const e of ctx.event.subscribe({ types: Object.keys(on), signal: stop.signal })) try { on[e.type]?.(e.data); } catch {}
    })().catch(() => {});
    return async () => { stop.abort(); await finish(w); };
  }
  return { server, setup };
}
