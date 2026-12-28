// Optional: one town for several machines, such as your computer and cloud
// sessions. Each sends its events to a relay (see relay.js), which puts them in
// one order. A town is what you get by applying events in order, so every
// machine that applies the same list has the same town.
//
// What the relay has numbered is applied to `agreed`. What this machine did but
// the relay has not numbered yet is `pending`. The town on screen is `agreed`
// with `pending` on top, so your own work shows at once, also when offline.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import crypto from 'node:crypto';
import { files, setting } from './paths.js';
import { apply, dayOf, emptyState } from './town.js';

const WAIT_S = 25, SEND_SOON_MS = 60, BATCH = 200, BATCH_BYTES = 4 * 1024 * 1024;
const RETRY_MS = 1000, MOST_RETRY_MS = 60_000;

// ---- The code: which relay, the key, and the town's seed

export function makeCode(relay, seed) {
  const n = Buffer.alloc(4);
  n.writeUInt32BE(seed >>> 0);
  return `arcadia1.${Buffer.concat([crypto.randomBytes(32), n]).toString('base64url')}.${Buffer.from(cleanRelay(relay)).toString('base64url')}`;
}

export function cleanRelay(relay) {
  let u;
  try { u = new URL(relay); } catch { throw new Error('That is not a relay address. It looks like https://relay.example.com'); }
  const own = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && own)) throw new Error('A relay on another machine needs an https:// address.');
  return u.origin + u.pathname.replace(/\/+$/, '');
}

export function readCode(code) {
  const [v, key, relay, more] = String(code || '').trim().split('.');
  const raw = Buffer.from(key || '', 'base64url');
  if (v !== 'arcadia1' || raw.length !== 36 || !relay || more !== undefined) throw new Error('That is not a sync code.');
  const secret = raw.subarray(0, 32), derive = use => crypto.createHmac('sha256', secret).update(`agent-arcadia ${use}`).digest();
  const token = derive('token').toString('base64url');
  return {
    relay: cleanRelay(Buffer.from(relay, 'base64url').toString('utf8')), seed: raw.readUInt32BE(32), key: derive('key'), token,
    id: crypto.createHash('sha256').update(token).digest('hex').slice(0, 16),
  };
}

// The code this machine uses, from the environment (for cloud sessions) or as
// saved by `agent-arcadia sync`. Null when sync is off.
export function currentCode() {
  const env = setting('SYNC');
  if (env) return env;
  try { return fs.readFileSync(files.syncCode(), 'utf8').trim() || null; } catch { return null; }
}

// ---- Encryption: the relay gets only what comes out of seal()

export function seal({ key }, id, event) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(id));
  const body = Buffer.concat([c.update(JSON.stringify(event), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function unseal({ key }, id, box) {
  try {
    const raw = Buffer.from(box, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(Buffer.from(id));
    d.setAuthTag(raw.subarray(12, 28));
    const e = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
    return e && typeof e.ev === 'string' && typeof e.project === 'string' ? e : null;
  } catch { return null; }
}

// What other machines get of an event: never the prompt, not even encrypted.
export const shared = ({ prompt, ...e }) => e;

// ---- Talking to the relay

// Cloud sessions reach the internet through a proxy, which Node does not use by itself.
export function proxyFor(url, env = process.env) {
  const proxy = url.protocol === 'https:' && (env.HTTPS_PROXY || env.https_proxy);
  if (!proxy) return null;
  const skip = (env.NO_PROXY || env.no_proxy || '').split(',').map(s => s.trim().replace(/^\*?\./, '').toLowerCase()).filter(Boolean);
  if (skip.some(s => s === '*' || url.hostname === s || url.hostname.endsWith(`.${s}`))) return null;
  try { return new URL(proxy); } catch { return null; }
}

export function request(url, { method = 'GET', headers = {}, body, timeout = 15_000, signal } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), proxy = proxyFor(u);
    const send = socket => {
      const req = (u.protocol === 'https:' ? https : http).request(u, {
        method, signal, timeout, ...(socket ? { socket, agent: false } : {}),
        headers: { ...headers, ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}) },
      }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('The relay did not answer.')));
      req.on('error', reject);
      req.end(body);
    };
    if (!proxy) return send();
    const host = `${u.hostname}:${u.port || 443}`;
    const auth = proxy.username ? { 'proxy-authorization': `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}` } : {};
    const tunnel = (proxy.protocol === 'https:' ? https : http).request({ host: proxy.hostname, port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80), method: 'CONNECT', path: host, headers: { host, ...auth }, timeout, signal });
    tunnel.on('connect', (res, socket) => {
      if (res.statusCode === 200) return send(socket);
      socket.destroy();
      reject(new Error(`The network proxy refused ${u.hostname} (${res.statusCode}).`));
    });
    tunnel.on('response', res => { res.resume(); reject(new Error(`The network proxy refused ${u.hostname} (${res.statusCode}).`)); });
    tunnel.on('timeout', () => tunnel.destroy(new Error('The network proxy did not answer.')));
    tunnel.on('error', reject);
    tunnel.end();
  });
}

// ---- The town's side

// `local` is the town as it was on this machine. `arrived` is told about events
// from elsewhere, once they are in `state`.
export function createSync({ code, local, persist = true, arrived = () => {}, retry = RETRY_MS }) {
  const town = readCode(code), stop = new AbortController();
  let agreed, state, pending = [], cursor = 0, epoch = null;
  let sent = 0; // how many of `pending` the relay said it has
  let saveTimer = null, sendTimer = null, sending = false, closed = false, polled = false;
  let problem = null, wait = retry;

  const saved = persist ? load() : null;
  if (saved) {
    ({ agreed, pending, cursor, epoch } = saved);
    rebuild();
  } else join(local);

  function load() {
    try {
      const s = JSON.parse(fs.readFileSync(files.sync(), 'utf8'));
      return s.version === 1 && s.id === town.id && s.agreed?.version === 1 && Array.isArray(s.pending) ? s : null;
    } catch { return null; }
  }

  // Start from the relay's list, and bring along the islands of this machine.
  function join(from) {
    agreed = emptyState(town.seed);
    cursor = 0; sent = 0; epoch = null;
    pending = Object.values(from.projects).map(p => ({ id: crypto.randomUUID(), e: { ts: p.updated || p.created, ev: 'Import', project: p.name, island: p } }));
    // Our own copies: `from` goes on changing.
    pending = structuredClone(pending);
    const { sessions, feed } = structuredClone(from);
    rebuild();
    Object.assign(state, { sessions, feed });
    if (persist) scheduleSave();
  }

  // `rest` in town.js changes only what is on screen, so it may not touch `agreed`.
  function rebuild() {
    state = structuredClone(agreed);
    for (const { e } of pending) applyTo(state, e);
  }

  // One bad event must not stop the rest. It fails in the same way everywhere.
  function applyTo(s, e) { try { apply(s, structuredClone(e)); } catch {} }

  function save() {
    clearTimeout(saveTimer); saveTimer = null;
    if (!persist) return;
    const f = files.sync(), tmp = `${f}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, id: town.id, cursor, epoch, pending, agreed }));
    fs.renameSync(tmp, f);
  }
  function scheduleSave() { if (persist && !saveTimer && !closed) saveTimer = setTimeout(save, 400); }

  function add(e) {
    // Machines can be in different time zones, but must agree on what a day is.
    e.day = dayOf(e.ts, true);
    pending.push({ id: crypto.randomUUID(), e: structuredClone(e) });
    applyTo(state, e);
    scheduleSave();
    sendSoon();
  }

  async function ask(query, options) {
    const res = await request(`${town.relay}/v1/log${query}`, { ...options, signal: stop.signal, headers: { authorization: `Bearer ${town.token}` } });
    let body = null;
    try { body = JSON.parse(res.text); } catch {}
    if (res.status !== 200 || !body || !Number.isInteger(body.last)) throw new Error(body?.error || `The relay answered ${res.status}.`);
    return body;
  }

  function sendSoon(ms = SEND_SOON_MS) { if (!sendTimer && !closed) sendTimer = setTimeout(() => { sendTimer = null; void send(); }, ms); }

  // One batch at a time, so the relay numbers them in the order they happened.
  async function send() {
    if (sending || closed || !polled || sent >= pending.length) return;
    sending = true;
    const entries = [];
    for (let i = sent, size = 0; i < pending.length && entries.length < BATCH && size < BATCH_BYTES; i++) {
      const box = seal(town, pending[i].id, shared(pending[i].e));
      entries.push({ id: pending[i].id, box });
      size += box.length;
    }
    let again = SEND_SOON_MS;
    try {
      await ask('', { method: 'POST', body: JSON.stringify({ entries }), timeout: 30_000 });
      // Some may have come back, and left `pending`, before the answer did.
      const end = pending.findIndex(p => p.id === entries.at(-1).id);
      if (end >= 0) sent = Math.max(sent, end + 1);
      problem = null; wait = retry;
    } catch (err) { again = failed(err); }
    sending = false;
    if (sent < pending.length) sendSoon(again);
  }

  function failed(err) {
    if (!closed) problem = err.message || String(err);
    const now = wait;
    wait = Math.min(MOST_RETRY_MS, wait * 2);
    return now;
  }

  function take(entries, last) {
    const news = [];
    for (const { n, id, box } of entries) {
      if (n !== cursor + 1) break; // never skip one
      cursor = n;
      const i = pending.findIndex(p => p.id === id);
      if (i >= 0) {
        // Ours, with the prompt still in it.
        applyTo(agreed, pending[i].e);
        pending.splice(i, 1);
        if (i < sent) sent--;
      } else {
        const e = unseal(town, id, box);
        if (!e) continue;
        e.away = true;
        applyTo(agreed, e);
        news.push(e);
      }
    }
    if (entries.length) scheduleSave();
    // Only our own came back, in order: the screen has them already.
    if (news.length) { rebuild(); arrived(news, cursor >= last); }
  }

  async function follow() {
    while (!closed) {
      try {
        // Without a wait until we are up to date, and until we know its list.
        const got = await ask(`?after=${cursor}&wait=${epoch ? WAIT_S : 0}&epoch=${epoch || ''}`, { timeout: (WAIT_S + 15) * 1000 });
        if (closed) return;
        problem = null; wait = retry;
        // The relay lost its list or a part of it, or started over: give it what we have.
        if (epoch && (got.epoch !== epoch || got.last < cursor)) { join(state); arrived([], true); continue; }
        epoch = got.epoch;
        take(got.entries || [], got.last);
        if (cursor >= got.last) { polled = true; if (sent < pending.length) sendSoon(); }
        if (!epoch) await pause(retry);
      } catch (err) { if (!closed) await pause(failed(err)); }
    }
  }

  const pause = ms => new Promise(r => {
    const done = () => { clearTimeout(t); stop.signal.removeEventListener('abort', done); r(); };
    const t = setTimeout(done, ms);
    stop.signal.addEventListener('abort', done);
  });

  return {
    start() { void follow(); },
    add,
    get state() { return state; },
    status: () => ({ relay: town.relay, connected: polled && !problem, waiting: pending.length, events: cursor, problem }),
    close() { closed = true; clearTimeout(sendTimer); stop.abort(); save(); },
  };
}
