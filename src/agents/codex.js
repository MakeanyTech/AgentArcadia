// Turns what Codex tells its hooks into the events the town already knows,
// which are named and shaped as Claude Code's are.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'Stop', 'Interrupt', 'SessionEnd'];

const dir = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

export const codex = {
  label: 'Codex',
  events: EVENTS,
  dir,
  file: () => path.join(dir(), 'hooks.json'),
  next: "Codex runs new hooks only after you approve them. In a terminal: start codex, type /hooks and trust Agent Arcadia's. In the ChatGPT desktop app: Settings, Hooks, User config, and trust them there. Do it again after this copy of Agent Arcadia moves.",
  // Codex allows these two 3 seconds at most, and warns when asked for more.
  timeout: ev => (ev === 'SessionEnd' || ev === 'Interrupt' ? 3 : 10),
  translate,
};

// The files a patch touches, and how many lines it adds and removes in each.
// Deleted files are left out: buildings never shrink.
export function patchFiles(patch) {
  const out = [];
  let cur = null;
  for (const l of String(patch || '').split('\n')) {
    const m = /^\*\*\* (Add|Update|Delete) File: (.+?)\s*$/.exec(l);
    if (m) {
      cur = { file: m[2], created: m[1] === 'Add', add: 0, del: 0 };
      if (m[1] !== 'Delete') out.push(cur);
      continue;
    }
    const to = /^\*\*\* Move to: (.+?)\s*$/.exec(l);
    if (!cur) continue;
    if (to) cur.file = to[1];
    else if (l[0] === '+') cur.add++;
    else if (l[0] === '-') cur.del++;
  }
  return out;
}

const READERS = new Set(['cat', 'head', 'tail', 'nl', 'wc', 'ls', 'tree', 'rg', 'grep', 'egrep', 'fgrep', 'find', 'fd', 'sort', 'uniq', 'cut', 'jq', 'file', 'stat', 'du', 'bat', 'diff']);
const ASIDES = new Set(['cd', 'pwd', 'echo', 'printf', 'true']);
const GIT_READS = new Set(['show', 'diff', 'log', 'status', 'blame', 'grep', 'ls-files']);

// Codex reads and searches with shell commands, so those that only look are
// told apart here. When in doubt it is a command: only then are the files it
// may have changed looked for.
export function onlyReads(command) {
  if (typeof command !== 'string' || /`|\$\(|<\(|<</.test(command)) return false;
  const bare = command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, 'Q').replace(/\d?>\s*\/dev\/null|\d>&\d/g, '');
  if (/[<>]/.test(bare)) return false;
  let reads = false;
  for (const part of bare.split(/&&|\|\||[;|&\n]/)) {
    const [cmd, ...args] = part.trim().split(/\s+/);
    if (!cmd || ASIDES.has(cmd)) continue;
    if (cmd === 'sed') { if (!/^-n/.test(args[0]) || args.some(a => /^(-\w*i|--in-place)/.test(a))) return false; }
    else if (cmd === 'git') { if (!GIT_READS.has(args[0]) || args.some(a => a.startsWith('--output'))) return false; }
    else if (!READERS.has(cmd) || args.some(a => /^(-exec|-ok|-delete|-fprint|-fls|--pre$|--pre=|--output)/.test(a))) return false;
    else if ((cmd === 'sort' || cmd === 'tree') && args.some(a => /^-\w*o/.test(a))) return false;
    else if (cmd === 'fd' && args.some(a => /^(-x|-X|--exec)/.test(a))) return false;
    reads = true;
  }
  return reads;
}

const TAIL = 1024 * 1024;

// The end of a file, which may start halfway a line.
export function tail(file, most = TAIL) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd), n = Math.min(size, most), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

// How a command ended, from the lines of a Codex session file: { code, ms }.
export function outcomeIn(text, id) {
  for (const l of text.split('\n').reverse()) {
    if (!l.includes(id)) continue;
    let p;
    try { p = JSON.parse(l).payload; } catch { continue; } // cut off, or half written
    const item = p && p.type === 'item_completed' && p.item;
    if (item && item.type === 'CommandExecution' && item.id === id && Number.isInteger(item.exit_code)) {
      const d = item.duration || {};
      return { code: item.exit_code, ms: Math.round((d.secs || 0) * 1000 + (d.nanos || 0) / 1e6) };
    }
    // Sessions in Codex's older format have only what the model was told.
    if (p && p.type === 'function_call_output' && p.call_id === id && typeof p.output === 'string') {
      const head = p.output.split(/^Output:$/m)[0];
      const code = /^Process exited with code (-?\d+)$/m.exec(head), wall = /^Wall time: ([\d.]+) seconds$/m.exec(head);
      if (code) return { code: Number(code[1]), ms: wall ? Math.round(Number(wall[1]) * 1000) : 0 };
    }
  }
  return null;
}

// Codex does not tell hooks whether a command worked. It writes that to its own
// session file at about the same moment, so wait for it a little.
async function outcome(raw, waitMs) {
  const until = Date.now() + waitMs;
  if (!raw.transcript_path || !raw.tool_use_id) return null;
  for (;;) {
    try { const o = outcomeIn(tail(raw.transcript_path), raw.tool_use_id); if (o) return o; } catch { return null; }
    if (Date.now() >= until) return null;
    await new Promise(r => setTimeout(r, 50));
  }
}

// Codex can have approvals reviewed by a model instead of by you, but tells hooks
// of them all the same. Which it is stands at the start of every turn.
export function asksYou(text) {
  const at = text.lastIndexOf('"approvals_reviewer":"');
  return at < 0 || text.startsWith('user"', at + 22);
}

// The desktop app also has Codex suggest what you could say next, in a session of its own.
const OWN_REQUEST = /^\s*This is an app-generated request\b/;

export async function translate(raw, { waitMs = 2000 } = {}) {
  const ev = raw.hook_event_name, input = raw.tool_input || {};
  if (ev === 'UserPromptSubmit' && OWN_REQUEST.test(raw.prompt || '')) return [];
  if (ev === 'PermissionRequest') {
    try { if (raw.transcript_path && !asksYou(tail(raw.transcript_path, 32 * TAIL))) return []; } catch {}
    // Its PreToolUse is sent at the same moment, and has to arrive first.
    await new Promise(r => setTimeout(r, Math.min(waitMs, 300)));
    const { tool_name, tool_input, ...rest } = raw;
    return [{ ...rest, hook_event_name: 'Notification', notification_type: 'permission_prompt' }];
  }
  if (ev !== 'PreToolUse' && ev !== 'PostToolUse') return [raw];

  if (raw.tool_name === 'apply_patch') {
    const files = patchFiles(input.command);
    // The worker can only walk to one of them.
    return (ev === 'PreToolUse' ? files.slice(0, 1) : files).map((f, i) => ({
      ...raw,
      tool_name: f.created ? 'Write' : 'Edit',
      tool_use_id: raw.tool_use_id && `${raw.tool_use_id}:${i}`,
      tool_input: { file_path: path.resolve(raw.cwd || '', f.file) },
      // Marks to count, without the text.
      tool_response: { ...(f.created ? { type: 'create' } : {}), structuredPatch: [{ lines: [...Array(f.add).fill('+'), ...Array(f.del).fill('-')] }] },
    }));
  }
  if (raw.tool_name === 'Bash') {
    // Searching and finding nothing also exits 1, so how a read ended says nothing.
    if (onlyReads(input.command)) return [{ ...raw, tool_name: 'Read', tool_input: {}, tool_response: undefined }];
    if (ev === 'PreToolUse') return [raw];
    const o = await outcome(raw, waitMs), done = { ...raw, tool_response: undefined, duration_ms: o ? o.ms : 0 };
    if (!o) return [{ ...done, town_unsure: true }];
    return [o.code === 0 ? done : { ...done, hook_event_name: 'PostToolUseFailure' }];
  }
  if (raw.tool_name === 'view_image') return [{ ...raw, tool_name: 'Read', tool_response: undefined }];
  if (/(^|_)spawn_agent$/.test(raw.tool_name || '')) return [{ ...raw, tool_name: 'Agent' }];
  return [raw];
}
