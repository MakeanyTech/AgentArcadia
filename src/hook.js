// Runs once per Claude Code hook event. It must be fast, print nothing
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

export async function runHook() {
  try {
    const text = await readStdin();
    if (!text.trim()) return;
    const raw = JSON.parse(text);
    raw.ts = Date.now();
    if (raw.hook_event_name === 'SessionStart') noteNode();
    if (/^PostToolUse/.test(raw.hook_event_name) && toolKind(raw.tool_name) === 'run') {
      const { commandChanges } = await import('./changes.js');
      raw.town_changed = await commandChanges(raw).catch(() => []);
    }
    const body = JSON.stringify(raw);
    if (!(await post(body))) { const e = slim(raw); if (e) appendInbox(e); }
    else if (raw.hook_event_name === 'SessionStart') {
      const { runningIsOlder } = await import('./version.js');
      if (await runningIsOlder()) spawn(process.execPath, [CLI, 'start', '--background'], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
    }
  } catch {
    // Never let the town get in the agent's way.
  }
}
