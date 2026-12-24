// Claude Code runs no hook when you stop it, or say no to a question. It does
// note that in its own session file, so the town looks there while a worker
// seems busy. Where the file is stays in memory; from it comes only a time.
import fs from 'node:fs';
import { tail } from './agents/codex.js';

const LAST = 256 * 1024;

// When you last interrupted a session, from the end of its file, or 0.
export function interruptIn(text) {
  for (const l of text.split('\n').reverse()) {
    if (!l.includes('[Request interrupted by user')) continue;
    let m;
    try { m = JSON.parse(l); } catch { continue; } // cut off, or half written
    const parts = m.type === 'user' && !m.isSidechain && m.message && m.message.content;
    if (Array.isArray(parts) && parts.some(p => p.type === 'text' && /^\[Request interrupted by user/.test(p.text))) return Date.parse(m.timestamp) || 0;
  }
  return 0;
}

export function createInterrupts() {
  const known = new Map(); // session → where it is
  return {
    note(raw) {
      if (raw.hook_event_name === 'SessionEnd') known.delete(raw.session_id);
      else if (typeof raw.transcript_path === 'string' && raw.transcript_path.endsWith('.jsonl')) known.set(raw.session_id, { file: raw.transcript_path, cwd: raw.cwd });
    },
    // The interruptions nobody told of, as payloads.
    find(state) {
      const out = [];
      for (const [sid, { file, cwd }] of known) {
        const s = state.sessions[sid];
        if (!s) { known.delete(sid); continue; }
        if (s.status !== 'working' && s.status !== 'needs-you') continue;
        try {
          if (fs.statSync(file).mtimeMs < s.last) continue;
          const at = interruptIn(tail(file, LAST));
          if (at > s.last) out.push({ hook_event_name: 'Interrupt', session_id: sid, cwd, ts: at });
        } catch {} // gone, or not ours to read
      }
      return out;
    },
  };
}
