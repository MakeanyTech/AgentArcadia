// Small helpers for talking to a running town on this machine.
import http from 'node:http';
import { port } from './paths.js';

export const townUrl = () => `http://127.0.0.1:${port()}`;

export function ping(timeout = 500) {
  return new Promise(resolve => {
    const req = http.get(`${townUrl()}/api/state`, { timeout }, res => { res.resume(); resolve(res.statusCode === 200); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

export function postRaw(raw) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(raw);
    const req = http.request(`${townUrl()}/api/hook`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, res => { res.resume(); resolve(); });
    req.on('error', reject);
    req.end(body);
  });
}

// Follows the town's live stream. Calls onData({ state, event }) for every
// update and onLive(true|false) as the connection comes and goes.
export function subscribe(onData, onLive) {
  let req = null, closed = false, retry = null;
  const fail = () => {
    onLive(false);
    if (!closed && !retry) retry = setTimeout(() => { retry = null; connect(); }, 1000);
  };
  const connect = () => {
    req = http.get(`${townUrl()}/api/stream`, res => {
      if (res.statusCode !== 200) { res.resume(); fail(); return; }
      onLive(true);
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', d => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const data = chunk.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('\n');
          if (data) { try { onData(JSON.parse(data)); } catch {} }
        }
      });
      res.on('end', fail);
      res.on('error', fail);
    });
    req.on('error', fail);
  };
  connect();
  return () => { closed = true; clearTimeout(retry); if (req) req.destroy(); };
}
