// This copy's version, and handing over from an older town that is still
// running after an update.
import fs from 'node:fs';
import http from 'node:http';
import { port } from './paths.js';

export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export function isNewer(a, b) {
  const [x, y] = [a, b].map(v => String(v).split('-')[0].split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// The second header is for a town from before 0.2.0, which only knows that one.
function ask(method, path, timeout = 400) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port: port(), path, method, timeout, headers: { 'x-agent-arcadia': '1', 'x-agent-town': '1' } }, res => {
      let body = '';
      res.on('data', c => (body += c));
      res.on('end', () => resolve(res.statusCode === 200 ? body : null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
}

// Is the running town older than this copy? False when none is running, or
// when it is from before towns could say.
export async function runningIsOlder() {
  const v = await ask('GET', '/api/version');
  return v !== null && isNewer(VERSION, v);
}
export const askToQuit = () => ask('POST', '/api/quit', 2000);
