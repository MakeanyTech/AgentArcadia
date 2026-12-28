import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { changed, normalize } from './normalize.js';
import { apply, creditPast, emptyState, ensureSeeds, isNews, rest } from './town.js';
import { newSeed } from './style.js';
import { loadState, saveState, appendEvent, drainInbox, dropErrors, pastEvents } from './store.js';
import { createViewer } from './frames.js';
import { createSeen } from './seen.js';
import { createAway } from './away.js';
import { createInterrupts } from './interrupts.js';
import { createSweeper } from './sweep.js';
import { files } from './paths.js';
import { VERSION } from './version.js';
import { createSync, currentCode } from './sync.js';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
// The browser draws with the same code as the other views. Only these files are shared.
const SHARED = new Set(['/src/town.js', '/src/style.js', '/src/replay.js', '/src/gfx/iso.js', '/src/tui/pixels.js']);
const MAX_BODY = 2 * 1024 * 1024;
const MOST_AT_ONCE = 20; // events from other machines that are shown one by one

export function createTown({ persist = true, onQuit = null, sweep = {}, code = persist ? currentCode() : null } = {}) {
  let state = persist ? loadState() : emptyState();
  // Save a new seed right away, so the town looks the same next time.
  if (ensureSeeds(state, newSeed) && persist) saveState(state);
  // Before any new event is applied, or it would count twice.
  if (persist && creditPast(state, pastEvents)) saveState(state);
  const clients = new Set();
  let saveTimer = null;
  const isRepeat = createSeen(), interrupts = createInterrupts();
  // Before anything notes a place in the history, which this moves.
  if (persist && dropErrors()) fs.rmSync(files.seen(), { force: true });
  const away = createAway({ persist });
  let blockViewer = null; // the same, for ?cols=
  let svgViewer = null; // and for ?svg=1
  let viewer = null; // made on the first /api/frame request

  const scheduleSave = () => {
    if (!persist || saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; saveState(state); }, 400);
  };

  function ingest(raw, waited = false) {
    const e = waited && raw && raw.town_event ? raw.town_event : normalize(raw);
    if (!e) return null;
    interrupts.note(raw);
    if (isRepeat(raw)) return e;
    take(e);
    if (!waited) sweeper.note(raw, e);
    if (e.ev === 'UserPromptSubmit' && !e.auto) away.mark('prompt', state, e.project, e.ts);
    tell(e);
    return e;
  }

  // Work on other machines, when this town is shared (see sync.js).
  let sync = null, syncProblem = null;
  if (code) try {
    sync = createSync({ code, local: state, persist, arrived(events, isLatest) {
      state = sync.state;
      rest(state);
      for (const e of events) if (e.ev !== 'Import') away.add(e, persist ? appendEvent(e) : 0);
      if (isLatest && events.length <= MOST_AT_ONCE) for (const e of events) tell(e.ev === 'Import' ? null : e);
      else tell(null);
    } });
    state = sync.state;
  } catch (err) { syncProblem = err.message; } // a bad code: go on without

  function take(e) {
    if (sync) sync.add(e); else state = apply(state, e);
    away.add(e, persist ? appendEvent(e) : 0);
  }
  // Files that changed without a hook telling of them.
  const sweeper = createSweeper(e => {
    e.files = changed(e.files.filter(c => isNews(state.projects[e.project], c)));
    if (e.files.length) { take(e); tell(e); }
  }, sweep);

  function tell(e) {
    scheduleSave();
    for (const v of [viewer, blockViewer, svgViewer]) if (v) v.feed(state, e);
    const msg = `event: town\ndata: ${JSON.stringify({ event: e, state })}\n\n`;
    for (const res of clients) res.write(msg);
  }
  // Also those that came while this town was starting.
  const drain = () => { if (persist) for (const raw of drainInbox()) ingest(raw, true); };
  const resting = setInterval(() => {
    drain();
    for (const raw of interrupts.find(state)) ingest(raw);
    if (rest(state)) tell(null);
  }, 3000);
  resting.unref();
  const isBusy = name => Object.values(state.sessions).some(s => s.project === name && s.status === 'working' && !s.away);
  const sweeping = setInterval(() => sweeper.tick(isBusy), sweep.tick || 1000);
  sweeping.unref();

  drain();
  if (sync) sync.start();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && url.pathname === '/api/hook') {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > MAX_BODY) req.destroy(); else chunks.push(c); });
      req.on('end', () => {
        let raw;
        try { raw = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400).end(); return; }
        const e = ingest(raw);
        res.writeHead(e ? 204 : 400).end();
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/version') { res.writeHead(200, { 'content-type': 'text/plain' }).end(VERSION); return; }
    // A newer copy taking over. The header keeps web pages from asking: a browser
    // will not send it to another site without permission, which is never given.
    if (req.method === 'POST' && url.pathname === '/api/quit' && onQuit && (req.headers['x-agent-arcadia'] || req.headers['x-agent-town'])) {
      res.writeHead(200, { connection: 'close' }).end('bye', () => onQuit());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(state));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/sync') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(sync ? { on: true, ...sync.status() } : { on: false, problem: syncProblem }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/frame') {
      const q = url.searchParams, v = q.has('cols') ? (blockViewer ||= createViewer(state, { blocks: true })) : q.get('svg') === '1' ? (svgViewer ||= createViewer(state, { svg: true })) : (viewer ||= createViewer(state));
      const body = v.frame({ pic: q.get('pic') !== '0', w: q.get('w'), h: q.get('h'), cols: q.get('cols'), rows: q.get('rows'), project: q.get('project') || undefined, since: q.get('since') || undefined, after: q.get('after') });
      body.recap = body.project ? away.recap(state, body.project) : null;
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
      return;
    }
    // What happened on an island since it was last seen, and "I see it now".
    if (url.pathname === '/api/replay' && req.method === 'GET') {
      const who = url.searchParams.get('since') === 'prompt' ? 'prompt' : 'page';
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(away.replay(who, state, url.searchParams.get('project') || '')));
      return;
    }
    if (url.pathname === '/api/seen' && req.method === 'POST') {
      res.writeHead(away.mark('page', state, url.searchParams.get('project') || '') ? 204 : 404).end();
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`event: town\ndata: ${JSON.stringify({ event: null, state })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (req.method === 'GET') {
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const shared = SHARED.has(url.pathname);
      const file = shared ? path.join(WEB, '..', url.pathname) : path.join(WEB, path.normalize(name));
      if ((!shared && !file.startsWith(WEB + path.sep)) || !TYPES[path.extname(file)] || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store' });
      fs.createReadStream(file).pipe(res);
      return;
    }
    res.writeHead(405).end();
  });

  const close = () => new Promise(r => {
    clearInterval(resting); clearInterval(sweeping); sweeper.close();
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; if (persist) saveState(state); }
    if (sync) sync.close();
    away.close();
    for (const c of clients) c.end();
    // Pages keep their connections open. Node 18 would wait for them, and go on
    // answering, so a newer town could not take over.
    const rest = setTimeout(() => server.closeAllConnections?.(), 200);
    server.close(() => { clearTimeout(rest); r(); });
    server.closeIdleConnections?.();
  });

  return { server, ingest, close, get state() { return state; } };
}
