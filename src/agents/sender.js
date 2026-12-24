// For plugins that run inside an agent: a way to report without holding it up.
import { spawn } from 'node:child_process';
import { payloads } from './shared.js';

// Sends events in order, one hook at a time; what piles up meanwhile goes together.
export function sender(node, script, agent) {
  let waiting = [], busy = null;
  const deliver = batch => new Promise(done => {
    const timer = setTimeout(done, 15_000);
    timer.unref?.();
    const end = () => { clearTimeout(timer); done(); };
    try {
      const child = spawn(node, [script, 'hook', '--agent', agent], { stdio: ['pipe', 'ignore', 'ignore'], detached: true, windowsHide: true });
      child.on('error', end);
      child.on('close', end);
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify(batch));
      child.unref();
    } catch { end(); }
  });
  const flush = () => (busy ||= (async () => {
    while (waiting.length) await deliver(waiting.splice(0));
    busy = null;
  })());
  return { send(list) { if (list.length) { waiting.push(...list); flush(); } }, idle: () => busy || Promise.resolve() };
}

export const atMost = (ms, p) => Promise.race([p, new Promise(r => setTimeout(r, ms))]);

// Reports what shared.js describes, for one agent with its own tool names.
export function reporter(node, script, agent, kinds) {
  const { send, idle } = sender(node, script, agent);
  let count = 0;
  return {
    idle: () => atMost(2000, idle()),
    tell(e) {
      // What is seen from inside is seen once, so alike events all count.
      try { const ts = Date.now(); send(payloads(e, kinds, ts).map(p => ({ tool_use_id: `${e.sid}:${ts}:${count++}`, ...p }))); } catch {}
    },
  };
}
