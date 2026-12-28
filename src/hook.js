// Runs once per hook event, from Claude Code or an agent in src/agents/. It must be fast, print nothing
// (stdout from some hooks is added to Claude's context) and always exit 0.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { noteNode, port } from './paths.js';
import { appendInbox } from './store.js';
import { slim, toolKind } from './normalize.js';

const CLI = fileURLToPath(new URL('../bin/agent-arcadia.js', import.meta.url));

function readStdin(limitMs = 1000) {
  return new Promise(resolve => {
    const chunks = [];
    const done = () => resolve(Buffer.concat(chunks).toString('utf8'));
    const timer = setTimeout(done, limitMs);
    process.stdin.on('data', c => chunks.push(c));
    process.stdin.on('end', () => { clearTimeout(timer); done(); });
    process.stdin.on('error', () => { clearTimeout(timer); done(); });
  });
}

function post(body, timeoutMs = 400) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port: port(), path: '/api/hook', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, timeout: timeoutMs }, res => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 300);
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end(body);
  });
}

export async function runHook(agent) {
  try {
    const text = await readStdin();
    if (!text.trim()) return;
    const input = JSON.parse(text);
    // A plugin may send several at once, noting itself when each happened.
    const list = agent && Array.isArray(input) ? input : [Object.assign(input, { ts: Date.now() })];
    if (list.some(raw => raw.hook_event_name === 'SessionStart')) noteNode();
    // Grok also runs the hooks in Claude Code's settings, with payloads of its own.
    if (!agent && typeof input.hookEventName === 'string') agent = 'grok';
    if (!agent) return await send(input);
    const { agentOf } = await import('./agents/index.js');
    const from = agentOf(agent);
    if (from) for (const raw of list) for (const e of await from.translate(raw)) await send(e);
  } catch {
    // Never let the town get in the agent's way.
  }
}

const startTown = () => spawn(process.execPath, [CLI, 'start', '--background'], { stdio: 'ignore', detached: true, windowsHide: true }).unref();

async function send(raw) {
  if (/^PostToolUse/.test(raw.hook_event_name) && toolKind(raw.tool_name) === 'run') {
    const { commandChanges } = await import('./changes.js');
    raw.town_changed = await commandChanges(raw).catch(() => []);
  }
  const body = JSON.stringify(raw);
  if (!(await post(body))) {
    const e = slim(raw);
    if (e) appendInbox(e);
    // In a cloud session nobody opens the town, and other machines wait for its events.
    if (raw.hook_event_name === 'SessionStart' && (await import('./sync.js')).currentCode()) startTown();
  }
  else if (raw.hook_event_name === 'SessionStart') {
    const { runningIsOlder } = await import('./version.js');
    if (await runningIsOlder()) startTown();
  }
}
