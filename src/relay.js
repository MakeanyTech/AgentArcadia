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
const MAX_WAITING = 100; // open questions per town
const MAX_ARRIVING = 64 * 1024 * 1024; // of request bodies at one time
const IDLE_MS = 5 * 60_000; // a town nobody asks about leaves memory, not the disk
const PER_MINUTE = 3000, NEW_PER_HOUR = 20; // for one address; many can share it

const isEntry = e => e && typeof e.id === 'string' && /^[\w-]{8,64}$/.test(e.id) && typeof e.box === 'string' && e.box.length > 0;

// How often each key did something in the current stretch of time.
function counter(most, ms) {
  let counts = new Map(), until = 0;
  return key => {
    if (Date.now() >= until) { counts = new Map(); until = Date.now() + ms; }
    const n = (counts.get(key) || 0) + 1;
    counts.set(key, n);
    return n <= most;
  };
}

// `behindProxy`: every request comes through a web server of ours, which says
// at the end of X-Forwarded-For who asked.
export function createRelay({ dir, maxTown = MAX_TOWN, maxTowns = Infinity, maxTotal = Infinity, perMinute = PER_MINUTE, newPerHour = NEW_PER_HOUR, idle = IDLE_MS, behindProxy = false }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const towns = new Map(); // name → { epoch, entries, ids, size, waiting, used }, the ones in memory
  const known = new Set(); // names of all on the disk
  let total = 0, arriving = 0;
  for (const f of fs.readdirSync(dir)) if (/^[0-9a-f]{64}\.jsonl$/.test(f)) { known.add(f.slice(0, 64)); total += fs.statSync(path.join(dir, f)).size; }
  const mayAsk = counter(perMinute, 60_000), mayStart = counter(newPerHour, 3600_000);
  const tidy = setInterval(() => { for (const [name, t] of towns) if (!t.waiting.size && Date.now() - t.used > idle) towns.delete(name); }, Math.min(idle, 60_000));
  tidy.unref();

  function whoAsks(req) {
    const ip = (behindProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || '';
    return ip.includes(':') && !ip.includes('.') ? ip.split(':').slice(0, 4).join(':') : ip; // one IPv6 customer has a whole range
  }

  // Adds to a file entirely or not at all, and it is on the disk afterwards.
  function append(file, text) {
    const fd = fs.openSync(file, 'a', 0o600);
    try {
      const { size } = fs.fstatSync(fd);
      try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } catch (err) { fs.ftruncateSync(fd, size); throw err; }
    } finally { fs.closeSync(fd); }
    total += Buffer.byteLength(text);
  }

  // A town is named by a hash of its token, so the files here open nothing.
  const nameOf = token => crypto.createHash('sha256').update(token).digest('hex');
  function find(token, create) {
    const name = nameOf(token), file = path.join(dir, `${name}.jsonl`);
    let t = towns.get(name);
    if (!t) {
      t = { file, epoch: null, entries: [], ids: new Set(), size: 0, waiting: new Set(), used: 0 };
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
      append(file, JSON.stringify({ epoch }) + '\n');
      known.add(name);
      t.epoch = epoch;
    }
    t.used = Date.now();
    return t;
  }

  function add(t, list) {
    const fresh = [], ids = new Set();
    for (const { id, box } of list) if (!t.ids.has(id) && !ids.has(id)) { ids.add(id); fresh.push({ id, box }); } // sent again after a lost answer
    const text = fresh.map(e => JSON.stringify(e) + '\n').join('');
    if (!fresh.length) return true;
    if (t.size + text.length > maxTown || total + text.length > maxTotal) return false;
    append(t.file, text);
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
    if (!mayAsk(whoAsks(req))) return say(429, { error: 'Too many requests to the relay from here.' });

    if (req.method === 'POST') {
      if (!known.has(nameOf(token))) {
        if (known.size >= maxTowns) return say(507, { error: 'This relay takes no more towns.' });
        if (!mayStart(whoAsks(req))) return say(429, { error: 'Too many new towns on the relay from here. Try again in an hour.' });
      }
      const chunks = []; let size = 0;
      res.on('close', () => { arriving -= size; size = 0; });
      req.on('data', c => {
        size += c.length; arriving += c.length;
        if (size > MAX_BODY) say(413, { error: 'Too much at once.' });
        else if (arriving > MAX_ARRIVING) say(503, { error: 'The relay is busy.' });
        else return void chunks.push(c);
        req.destroy();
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
      if (t.waiting.size >= MAX_WAITING) return say(429, { error: 'Too many machines on this town.' });
      const go = () => { clearTimeout(timer); t.waiting.delete(go); t.used = Date.now(); say(200, page(t, after)); };
      const timer = setTimeout(go, wait);
      t.waiting.add(go);
      res.on('close', () => { clearTimeout(timer); t.waiting.delete(go); });
    });
    say(405, { error: 'Not allowed.' });
  });

  server.requestTimeout = 60_000;

  const close = () => new Promise(r => {
    clearInterval(tidy);
    for (const t of towns.values()) for (const go of [...t.waiting]) go();
    server.close(() => r());
    server.closeAllConnections?.();
  });
  return { server, close };
}
