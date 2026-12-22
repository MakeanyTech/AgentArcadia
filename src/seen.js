// Someone with both the plugin and the npm package has every event reported
// twice. Remembers what was reported lately, so each counts once.
const KEEP = 2000;
const CLOSE_MS = 5000; // how far apart two reports of one moment can arrive

export function createSeen() {
  const seen = new Map(); // key → when
  return raw => {
    if (!raw || !raw.session_id) return false;
    const id = raw.tool_use_id;
    const key = JSON.stringify([raw.session_id, raw.hook_event_name, id || [raw.prompt, raw.notification_type, raw.message, raw.source, raw.reason]]);
    const at = Number(raw.ts) || Date.now(), before = seen.get(key);
    // A tool call has an id of its own. Anything else can really happen again.
    if (before !== undefined && (id || Math.abs(at - before) < CLOSE_MS)) return true;
    // Without an id a tool call cannot be told from the next one like it.
    if (!id && /Tool/.test(raw.hook_event_name)) return false;
    seen.delete(key);
    seen.set(key, at);
    if (seen.size > KEEP) seen.delete(seen.keys().next().value);
    return false;
  };
}
