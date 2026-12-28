// The meeting point for towns that sync (see sync.js): it keeps one numbered
// list of entries per town and hands them out in that order. Entries come
// encrypted and it never has the key, so it only sees how many, how big, when.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const RELAY_PORT = 4918;
const MAX_BODY = 16 * 1024 * 1024;
const MAX_TOWN = 256 * 1024 * 1024; // of entries, per town
const PAGE = 1000, PAGE_BYTES = 4 * 1024 * 1024;
const MAX_WAIT_MS = 25_000;

const isEntry = e => e && typeof e.id === 'string' && /^[\w-]{8,64}$/.test(e.id) && typeof e.box === 'string' && e.box.length > 0;

export function createRelay({ dir, maxTown = MAX_TOWN }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const towns = new Map(); // name → { epoch, entries, ids, size, waiting }

  // A town is named by a hash of its token, so the files here open nothing.
  function find(token, create) {
    const name = crypto.createHash('sha256').update(token).digest('hex'), file = path.join(dir, `${name}.jsonl`);
    let t = towns.get(name);
    if (!t) {
      t = { file, epoch: null, entries: [], ids: new Set(), size: 0, waiting: new Set() };
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
      // A last line cut off by a crash was never confirmed to anyone.
      const whole = text.slice(0, text.lastIndexOf('\n') + 1);
      if (whole.length < text.length) fs.truncateSync(file, Buffer.byteLength(whole));
      for (const l of whole.split('\n')) {
        if (!l) continue;
        const e = JSON.parse(l);
        if (e.epoch) t.epoch = e.epoch; else { t.entries.push(e); t.ids.add(e.id); t.size += l.length; }
      }
      if (t.epoch || create) towns.set(name, t);
    }
    // Tells towns when this list is not the one they knew.
    if (!t.epoch && create) {
      const epoch = crypto.randomUUID();
      fs.writeFileSync(file, JSON.stringify({ epoch }) + '\n', { mode: 0o600 });
      t.epoch = epoch;
    }
    return t;
  }

  function add(t, list) {
    const fresh = [], ids = new Set();
    for (const { id, box } of list) if (!t.ids.has(id) && !ids.has(id)) { ids.add(id); fresh.push({ id, box }); } // sent again after a lost answer
    const text = fresh.map(e => JSON.stringify(e) + '\n').join('');
    if (t.size + text.length > maxTown) return false;
    if (!fresh.length) return true;
    fs.appendFileSync(t.file, text);
    t.entries.push(...fresh);
    for (const id of ids) t.ids.add(id);
    t.size += text.length;
    for (const go of [...t.waiting]) go();
    return true;
  }

  function page(t, after) {
    const entries = [];
    for (let i = after, bytes = 0; i < t.entries.length && entries.length < PAGE && bytes < PAGE_BYTES; i++) {
      entries.push({ n: i + 1, ...t.entries[i] });
      bytes += t.entries[i].box.length;
    }
    return { epoch: t.epoch, last: t.entries.length, entries };
  }

  const server = http.createServer((req, res) => {
    const say = (status, body) => { if (!res.writableEnded && !res.destroyed) res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body)); };
    const guard = run => { try { run(); } catch (err) { console.error(`Relay: ${err.message}`); say(500, { error: 'The relay could not do that.' }); } };
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/') return say(200, { service: 'agent-arcadia-relay' });
    if (url.pathname !== '/v1/log') return say(404, { error: 'Not found.' });
    const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization || '')?.[1];
    if (!token) return say(401, { error: 'No token.' });

    if (req.method === 'POST') {
      const chunks = []; let size = 0;
      req.on('data', c => {
        size += c.length;
        if (size <= MAX_BODY) chunks.push(c); else { say(413, { error: 'Too much at once.' }); req.destroy(); }
      });
      req.on('end', () => guard(() => {
        let list;
        try { list = JSON.parse(Buffer.concat(chunks).toString('utf8')).entries; } catch {}
        if (!Array.isArray(list) || !list.length || list.length > PAGE || !list.every(isEntry)) return say(400, { error: 'Bad entries.' });
        const t = find(token, true);
        if (!add(t, list)) return say(507, { error: 'This town has no room left on the relay.' });
        say(200, { epoch: t.epoch, last: t.entries.length });
      }));
      return;
    }
    if (req.method === 'GET') return guard(() => {
      const num = k => Math.max(0, Math.floor(Number(url.searchParams.get(k)) || 0));
      const after = num('after'), wait = Math.min(MAX_WAIT_MS, num('wait') * 1000), t = find(token, false);
      // Nothing new: hold on until there is, so news arrives at once.
      if (!wait || !t.epoch || after !== t.entries.length || url.searchParams.get('epoch') !== t.epoch) return say(200, page(t, after));
      const go = () => { clearTimeout(timer); t.waiting.delete(go); say(200, page(t, after)); };
      const timer = setTimeout(go, wait);
      t.waiting.add(go);
      res.on('close', () => { clearTimeout(timer); t.waiting.delete(go); });
    });
    say(405, { error: 'Not allowed.' });
  });

  const close = () => new Promise(r => {
    for (const t of towns.values()) for (const go of [...t.waiting]) go();
    server.close(() => r());
    server.closeAllConnections?.();
  });
  return { server, close };
}
