import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRelay } from '../src/relay.js';
import { createTown } from '../src/server.js';
import { cleanRelay, createSync, makeCode, proxyFor, readCode, request, seal, unseal } from '../src/sync.js';
import { apply, emptyState } from '../src/town.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'agent-arcadia.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'at-sync-'));
const cwd = path.join(tmp(), 'shop');
fs.mkdirSync(cwd);
const listen = (server, port = 0) => new Promise(r => server.listen(port, '127.0.0.1', () => r(server.address().port)));
async function until(ok, what = 'it') {
  for (let i = 0; i < 400; i++) { if (await ok()) return; await new Promise(r => setTimeout(r, 25)); }
  assert.fail(`${what} never happened`);
}
const everything = dir => fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');

let id = 0;
const say = (sid, hook_event_name, more) => ({ session_id: sid, cwd, hook_event_name, ts: Date.now(), ...more });
const write = (sid, file, lines = 5) => say(sid, 'PostToolUse', { tool_name: 'Write', tool_use_id: `t${id++}`, tool_input: { file_path: path.join(cwd, file), content: 'x\n'.repeat(lines) } });
const work = (sid, files) => [say(sid, 'UserPromptSubmit', { prompt: `SECRET ${sid}` }), ...files.map(f => write(sid, f)), say(sid, 'PostToolUse', { tool_name: 'Bash', tool_use_id: `t${id++}`, tool_input: { command: 'npm test' } }), say(sid, 'Stop')];

async function meet() {
  const dir = tmp(), relay = createRelay({ dir }), port = await listen(relay.server);
  return { dir, relay, port, url: `http://127.0.0.1:${port}` };
}

test('a code carries the relay, the key and the seed, and only https leaves the machine', () => {
  const code = makeCode('https://relay.example.com/a/', 4242), c = readCode(code);
  assert.deepEqual([c.relay, c.seed, c.key.length, c.token.length], ['https://relay.example.com/a', 4242, 32, 43]);
  assert.notEqual(readCode(makeCode('https://relay.example.com', 1)).token, c.token);
  assert.throws(() => cleanRelay('http://relay.example.com'), /https/);
  assert.equal(cleanRelay('http://127.0.0.1:4918'), 'http://127.0.0.1:4918');
  for (const bad of ['', 'x', code.slice(3), `${code}.more`]) assert.throws(() => readCode(bad));
});

test('only the same key opens an entry, and only under its own id', () => {
  const a = readCode(makeCode('https://r.example', 1)), b = readCode(makeCode('https://r.example', 1)), e = { ev: 'Stop', project: 'p' };
  const box = seal(a, 'id-one', e);
  assert.deepEqual(unseal(a, 'id-one', box), e);
  assert.equal(unseal(b, 'id-one', box), null);
  assert.equal(unseal(a, 'id-two', box), null);
  assert.equal(unseal(a, 'id-one', 'AAAA'), null);
});

test('two towns that work at the same moment end up the same, with nothing readable on the relay', async () => {
  const { dir, relay, url } = await meet(), code = makeCode(url, 99);
  const a = createTown({ persist: false, code }), b = createTown({ persist: false, code });
  try {
    const one = work('local', ['src/a.js', 'src/b.js', 'web/x.js']), two = work('cloud', ['test/z.js', 'src/a.js', 'docs/q.md']);
    for (let i = 0; i < one.length; i++) { a.ingest(one[i]); b.ingest(two[i]); }
    assert.ok(a.state.projects.shop.buildings['web/x.js'], 'own work shows at once');
    await Promise.all([listen(a.server), listen(b.server)]);
    const status = async t => (await fetch(`http://127.0.0.1:${t.server.address().port}/api/sync`)).json();
    await until(async () => (await Promise.all([a, b].map(status))).every(s => s.events === one.length + two.length && s.waiting === 0), 'agreeing');
    assert.deepEqual(a.state.projects, b.state.projects);
    assert.equal(a.state.seed, 99);
    assert.equal(a.state.projects.shop.buildings['src/a.js'].edits, 2);
    assert.equal(a.state.projects.shop.stats.runs, 2);
    assert.match(a.state.sessions.local.task, /^SECRET local/);
    assert.equal(b.state.sessions.local.task, '', 'a prompt stays on its own machine');
    assert.equal(b.state.sessions.local.away, true);
    assert.doesNotMatch(everything(dir), /shop|SECRET|a\.js|npm test/);
  } finally { await Promise.all([a.close(), b.close()]); await relay.close(); }
});

test('islands from before sync come along whole, and joining twice changes nothing', async () => {
  const { relay, url } = await meet(), code = makeCode(url, 5);
  const old = emptyState(5), other = emptyState(6);
  const put = (s, project, file, n) => { for (let i = 0; i < n; i++) apply(s, { ts: 1000 + i, ev: 'PostToolUse', sid: 's', project, kind: 'write', file, lines: 100 }); };
  put(old, 'shop', 'src/a.js', 6); put(old, 'shop', 'src/b.js', 1); put(old, 'blog', 'x.md', 1);
  put(other, 'shop', 'src/b.js', 8); put(other, 'shop', 'lib/c.js', 2); put(other, 'game', 'g.js', 3);
  const shop = structuredClone(old.projects.shop);
  const start = local => { const s = createSync({ code, local, persist: false, retry: 20 }); s.start(); return s; };
  const done = s => until(() => s.status().connected && !s.status().waiting);
  const a = start(old); await done(a);
  assert.deepEqual(a.state.projects.shop, shop, 'the first island looks as it did');
  const b = start(other); await done(b);
  await until(() => a.state.projects.game);
  assert.deepEqual(a.state.projects, b.state.projects);
  const now = a.state.projects.shop;
  assert.equal(now.buildings['src/a.js'].work, 660);
  assert.equal(now.buildings['src/b.js'].work, 880, 'the larger one counts');
  assert.deepEqual([now.buildings['src/a.js'].x, now.buildings['src/a.js'].y], [shop.buildings['src/a.js'].x, shop.buildings['src/a.js'].y]);
  const before = structuredClone(a.state.projects);
  const c = start(other); await done(c);
  assert.deepEqual(c.state.projects, before);
  for (const s of [a, b, c]) s.close();
  await relay.close();
});

test('work done offline is kept over a restart and sent later, once', async () => {
  const { dir, relay, port, url } = await meet(), code = makeCode(url, 3), home = tmp();
  await relay.close();
  const within = run => { process.env.AGENT_ARCADIA_HOME = home; try { return run(); } finally { delete process.env.AGENT_ARCADIA_HOME; } };
  const e = file => ({ ts: Date.now(), ev: 'PostToolUse', sid: 's', project: 'shop', kind: 'write', file, lines: 3 });
  const first = within(() => { const s = createSync({ code, local: emptyState(3), retry: 20 }); s.start(); s.add(e('a.js')); s.add(e('b.js')); return s; });
  await until(() => first.status().problem);
  within(() => first.close());
  const again = createRelay({ dir });
  await listen(again.server, port);
  process.env.AGENT_ARCADIA_HOME = home;
  try {
    const second = createSync({ code, local: emptyState(3), retry: 20 });
    assert.ok(second.state.projects.shop.buildings['b.js'], 'still there');
    second.start();
    await until(() => second.status().connected && !second.status().waiting);
    assert.deepEqual([second.status().events, second.state.projects.shop.buildings['a.js'].edits], [2, 1]);
    second.close();
  } finally { delete process.env.AGENT_ARCADIA_HOME; await again.close(); }
});

test('an answer that got lost does not count the work twice', async () => {
  const { relay, port } = await meet();
  let lose = 1;
  // In between: passes everything on, but drops the first answer to a POST.
  const between = http.createServer((req, res) => {
    const on = http.request({ port, host: '127.0.0.1', method: req.method, path: req.url, headers: req.headers }, r => {
      if (req.method === 'POST' && lose-- > 0) { r.resume(); req.destroy(); return; }
      res.writeHead(r.statusCode, r.headers); r.pipe(res);
    });
    on.on('error', () => res.destroy());
    req.pipe(on);
  });
  const code = makeCode(`http://127.0.0.1:${await listen(between)}`, 3);
  const s = createSync({ code, local: emptyState(3), persist: false, retry: 20 });
  s.start();
  s.add({ ts: 1, ev: 'PostToolUse', sid: 's', project: 'shop', kind: 'write', file: 'a.js', lines: 3 });
  await until(() => lose <= 0 && s.status().events === 1 && !s.status().waiting);
  assert.equal(s.state.projects.shop.buildings['a.js'].edits, 1);
  s.close(); between.close(); between.closeAllConnections?.(); await relay.close();
});

test('when the relay loses everything, the towns bring it back', async () => {
  const { relay, port, url } = await meet(), code = makeCode(url, 3);
  const start = () => { const s = createSync({ code, local: emptyState(3), persist: false, retry: 20 }); s.start(); return s; };
  const a = start(), b = start();
  a.add({ ts: 1, ev: 'PostToolUse', sid: 's', project: 'shop', kind: 'write', file: 'a.js', lines: 3 });
  await until(() => b.state.projects.shop);
  await relay.close();
  const fresh = createRelay({ dir: tmp() });
  await listen(fresh.server, port);
  await until(() => [a, b].every(s => s.status().connected && !s.status().waiting && s.status().events === 2));
  assert.deepEqual(a.state.projects, b.state.projects);
  assert.equal(a.state.projects.shop.buildings['a.js'].edits, 1);
  const c = start();
  await until(() => c.state.projects.shop);
  assert.deepEqual(c.state.projects, a.state.projects);
  for (const s of [a, b, c]) s.close();
  await fresh.close();
});

test('the relay refuses strangers and nonsense, and keeps towns apart', async () => {
  const { relay, url } = await meet();
  const ask = (method, token, body) => request(`${url}/v1/log?after=0`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body });
  const [a, b] = [1, 2].map(n => readCode(makeCode(url, n)).token);
  assert.equal((await ask('GET')).status, 401);
  assert.equal((await ask('GET', 'short')).status, 401);
  for (const body of ['nope', '{}', '{"entries":[]}', '{"entries":[{"id":"../../etc","box":"x"}]}', '{"entries":[{"id":"12345678"}]}']) assert.equal((await ask('POST', a, body)).status, 400);
  assert.equal((await ask('POST', a, '{"entries":[{"id":"12345678","box":"x"}]}')).status, 200);
  assert.equal(JSON.parse((await ask('GET', a)).text).last, 1);
  assert.deepEqual(JSON.parse((await ask('GET', b)).text), { epoch: null, last: 0, entries: [] });
  await relay.close();
});

test('every machine counts the days of the tree in the same way', async () => {
  const run = TZ => spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { createSync, makeCode } from ${JSON.stringify(new URL('../src/sync.js', import.meta.url).href)};
    import { emptyState } from ${JSON.stringify(new URL('../src/town.js', import.meta.url).href)};
    const s = createSync({ code: makeCode('https://r.example', 1), local: emptyState(1), persist: false });
    for (let i = 0; i < 40; i++) for (const ev of ['UserPromptSubmit', 'Stop']) s.add({ ts: Date.UTC(2026, 0, 1, i), ev, sid: 's', project: 'p' });
    console.log(JSON.stringify(s.state.projects.p.center)); s.close();`], { env: { ...process.env, TZ }, encoding: 'utf8' }).stdout;
  assert.match(run('Asia/Shanghai'), /"replies":20/);
  assert.equal(run('Asia/Shanghai'), run('America/Los_Angeles'));
});

test('requests go through the proxy of a cloud session', async () => {
  const env = { HTTPS_PROXY: 'http://u:p@proxy.local:8080', NO_PROXY: 'localhost,.internal.example' };
  assert.equal(proxyFor(new URL('https://relay.example.com'), env).host, 'proxy.local:8080');
  assert.equal(proxyFor(new URL('https://a.internal.example'), env), null);
  assert.equal(proxyFor(new URL('http://127.0.0.1:4918'), env), null);
  assert.equal(proxyFor(new URL('https://relay.example.com'), {}), null);
  let asked = null;
  const proxy = net.createServer(s => s.once('data', d => { asked = String(d); s.end('HTTP/1.1 403 Forbidden\r\n\r\n'); }));
  const had = process.env.HTTPS_PROXY, no = process.env.NO_PROXY;
  process.env.HTTPS_PROXY = `http://127.0.0.1:${await listen(proxy)}`; process.env.NO_PROXY = '';
  try { await assert.rejects(request('https://relay.example.com/x'), /proxy refused relay\.example\.com \(403\)/); }
  finally { for (const [k, v] of [['HTTPS_PROXY', had], ['NO_PROXY', no]]) if (v === undefined) delete process.env[k]; else process.env[k] = v; proxy.close(); }
  assert.match(asked, /^CONNECT relay\.example\.com:443 /);
});

test('from the command line: share, then a cloud session joins with only a variable and its hooks', { timeout: 60_000 }, async () => {
  const { relay, url } = await meet(), free = async () => { const s = http.createServer(), p = await listen(s); await new Promise(r => s.close(r)); return String(p); };
  const env = (home, port, more) => { const { AGENT_ARCADIA_SYNC, ...rest } = process.env; return { ...rest, AGENT_ARCADIA_HOME: home, AGENT_ARCADIA_PORT: port, ...more }; };
  const cli = (e, args, input) => new Promise(r => { const c = spawn(process.execPath, [BIN, ...args], { env: e }); let out = ''; for (const s of [c.stdout, c.stderr]) s.on('data', d => (out += d)); c.on('close', code => r({ code, out })); c.stdin.end(input || ''); });
  const home = tmp(), laptop = env(home, await free());
  const hook = (e, raw) => { const { ts, ...input } = raw; return cli(e, ['hook'], JSON.stringify(input)); };
  const state = async e => { try { return await (await fetch(`http://127.0.0.1:${e.AGENT_ARCADIA_PORT}/api/state`)).json(); } catch { return null; } };
  let cloud;
  try {
    await cli(laptop, ['start', '--background']);
    await until(() => state(laptop));
    await hook(laptop, write('l', 'src/here.js'));
    const shared = await cli(laptop, ['sync', 'start', '--relay', url]);
    assert.equal(shared.code, 0, shared.out);
    const code = /AGENT_ARCADIA_SYNC=(\S+)/.exec(shared.out)[1];
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(home, 'sync-code')).mode & 0o777, 0o600);
    assert.match((await cli(laptop, ['sync'])).out, /Connected/);

    cloud = env(tmp(), await free(), { AGENT_ARCADIA_SYNC: code });
    const first = await hook(cloud, say('c', 'SessionStart'));
    assert.deepEqual([first.code, first.out], [0, '']);
    await hook(cloud, write('c', 'src/there.js'));
    await until(async () => (await state(laptop)).projects.shop.buildings['src/there.js'], 'cloud work at home');
    await until(async () => (await state(cloud))?.projects.shop?.buildings['src/here.js'], 'the island in the cloud');
    assert.deepEqual((await state(cloud)).projects, (await state(laptop)).projects);

    assert.equal((await cli(laptop, ['sync', 'stop'])).code, 0);
    await until(() => state(laptop));
    assert.ok((await state(laptop)).projects.shop.buildings['src/there.js'], 'the island stays');
    assert.match((await cli(laptop, ['sync'])).out, /off/);
  } finally {
    for (const e of [laptop, cloud]) if (e) await fetch(`http://127.0.0.1:${e.AGENT_ARCADIA_PORT}/api/quit`, { method: 'POST', headers: { 'x-agent-arcadia': '1' } }).catch(() => {});
    await relay.close();
  }
});

// ---- A relay on the internet

const post = (url, token, entries, headers) => fetch(`${url}/v1/log`, { method: 'POST', headers: { authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify({ entries }) });
const tokenOf = c => c.repeat(43), one = (id, size = 10) => [{ id: `an-entry-${id}`, box: 'x'.repeat(size) }];
const open = [];
afterEach(() => Promise.all(open.splice(0).map(r => r.close()))); // also when a test failed
async function relayWith(options) { const dir = options.dir || tmp(), relay = createRelay({ dir, ...options }); open.push(relay); return { dir, relay, url: `http://127.0.0.1:${await listen(relay.server)}` }; }

test('a relay takes only so many towns and so much, also after a restart', async () => {
  const limits = { maxTowns: 2, maxTown: 3000, maxTotal: 4000 };
  let { dir, relay, url } = await relayWith(limits);
  const status = async (...a) => (await post(url, ...a)).status;
  assert.deepEqual([await status(tokenOf('a'), one(1, 2000)), await status(tokenOf('b'), one(1)), await status(tokenOf('c'), one(1))], [200, 200, 507]);
  assert.equal(await status(tokenOf('a'), one(2, 2000)), 507, 'one town');
  await relay.close();
  ({ relay, url } = await relayWith({ dir, ...limits }));
  assert.equal(await status(tokenOf('c'), one(1)), 507);
  assert.equal(await status(tokenOf('b'), one(2, 2500)), 507, 'all together');
  assert.equal(await status(tokenOf('a'), one(1, 2000)), 200, 'what it has already is no news');
  assert.equal(await status(tokenOf('b'), one(3)), 200);
});

test('one address can not flood a relay, and only our own web server says who asks', async () => {
  const { relay, url } = await relayWith({ newPerHour: 1, perMinute: 4, behindProxy: true });
  const from = async (ip, c) => (await post(url, tokenOf(c), one(1), { 'x-forwarded-for': `9.9.9.9, ${ip}` })).status;
  assert.deepEqual([await from('1.1.1.1', 'a'), await from('1.1.1.1', 'b'), await from('2.2.2.2', 'b')], [200, 429, 200]);
  assert.deepEqual([await from('1.1.1.1', 'a'), await from('1.1.1.1', 'a'), await from('1.1.1.1', 'a')], [200, 200, 429]);
  await relay.close();
  const bare = await relayWith({ newPerHour: 1 });
  assert.equal((await post(bare.url, tokenOf('a'), one(1), { 'x-forwarded-for': '1.1.1.1' })).status, 200);
  assert.equal((await post(bare.url, tokenOf('b'), one(1), { 'x-forwarded-for': '2.2.2.2' })).status, 429, 'anyone can write that header');
});

test('a town nobody asks about leaves the memory and comes back from the disk', async () => {
  const { dir, relay, url } = await relayWith({ idle: 30 });
  await post(url, tokenOf('a'), one(1));
  await new Promise(r => setTimeout(r, 120));
  const [file] = fs.readdirSync(dir);
  fs.appendFileSync(path.join(dir, file), JSON.stringify({ id: 'an-entry-by-hand', box: 'y' }) + '\n');
  const got = await (await fetch(`${url}/v1/log?after=0`, { headers: { authorization: `Bearer ${tokenOf('a')}` } })).json();
  assert.deepEqual(got.entries.map(e => e.id), ['an-entry-1', 'an-entry-by-hand']);
});

test('towns repair a relay that went back to an older list', async () => {
  const { dir, relay, port, url } = await meet(), code = makeCode(url, 7), t = createTown({ persist: false, code });
  let again;
  try {
    const at = await listen(t.server), status = async () => (await fetch(`http://127.0.0.1:${at}/api/sync`)).json();
    t.ingest(write('l', 'src/a.js'));
    await until(async () => { const s = await status(); return s.events === 1 && !s.waiting; });
    const file = path.join(dir, fs.readdirSync(dir)[0]), old = fs.readFileSync(file);
    t.ingest(write('l', 'src/b.js')); t.ingest(write('l', 'src/c.js'));
    await until(async () => { const s = await status(); return s.events === 3 && !s.waiting; });
    await relay.close();
    fs.writeFileSync(file, old);
    again = createRelay({ dir }); await listen(again.server, port);
    const other = createSync({ code, local: emptyState(1), persist: false });
    other.start();
    try { await until(() => other.state.projects.shop?.buildings['src/c.js'], 'the newest building on another machine'); } finally { other.close(); }
  } finally { await t.close(); await again?.close(); }
});

test('a relay that forgot while the computer was off: the cloud starts empty, then both have all', async () => {
  const { dir, relay, port, url } = await meet(), code = makeCode(url, 3), home = tmp();
  const e = file => ({ ts: Date.now(), ev: 'PostToolUse', sid: file, project: 'shop', kind: 'write', file, lines: 3 });
  const settled = s => s.status().connected && !s.status().waiting;
  process.env.AGENT_ARCADIA_HOME = home;
  const all = [];
  try {
    const before = createSync({ code, local: emptyState(3), retry: 20 });
    before.start(); before.add(e('home.js')); before.add(e('both.js')); before.add(e('both.js'));
    await until(() => settled(before)); before.close();
    await relay.close();
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
    const empty = createRelay({ dir }); open.push(empty); await listen(empty.server, port);
    const cloud = createSync({ code, local: emptyState(1), persist: false, retry: 20 }); all.push(cloud);
    cloud.start(); cloud.add(e('cloud.js')); cloud.add(e('both.js'));
    await until(() => settled(cloud));
    assert.deepEqual(Object.keys(cloud.state.projects.shop.buildings), ['cloud.js', 'both.js']);
    const back = createSync({ code, local: emptyState(3), retry: 20 }); all.push(back);
    back.start();
    await until(() => settled(back) && cloud.state.projects.shop.buildings['home.js'] && back.state.projects.shop.buildings['cloud.js'], 'the island in both');
    assert.deepEqual(back.state.projects, cloud.state.projects);
    assert.deepEqual(Object.keys(back.state.projects.shop.buildings).sort(), ['both.js', 'cloud.js', 'home.js']);
  } finally { for (const s of all) s.close(); delete process.env.AGENT_ARCADIA_HOME; }
});

test('sharing waits for a relay that has to wake up first', { timeout: 60_000 }, async () => {
  const { relay, port } = await meet(); open.push(relay);
  let asked = 0;
  const host = http.createServer((req, res) => {
    if (!asked++) return void res.writeHead(503).end('<html>starting</html>');
    req.pipe(http.request({ port, host: '127.0.0.1', method: req.method, path: req.url, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }).on('error', () => res.destroy()));
  });
  const at = await listen(host), { AGENT_ARCADIA_SYNC, ...rest } = process.env, spare = http.createServer(), p = await listen(spare);
  await new Promise(r => spare.close(r));
  try {
    const c = spawn(process.execPath, [BIN, 'sync', 'start', '--relay', `http://127.0.0.1:${at}`], { env: { ...rest, AGENT_ARCADIA_HOME: tmp(), AGENT_ARCADIA_PORT: String(p) } });
    let out = ''; for (const s of [c.stdout, c.stderr]) s.on('data', d => (out += d));
    assert.equal(await new Promise(r => c.on('close', r)), 0, out);
    assert.match(out, /Waiting for the relay[^]*Sync is on, and the town is running/);
  } finally {
    await fetch(`http://127.0.0.1:${p}/api/quit`, { method: 'POST', headers: { 'x-agent-arcadia': '1' } }).catch(() => {});
    host.close(); host.closeAllConnections?.();
  }
});
