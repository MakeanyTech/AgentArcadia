#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { port, homeDir, noteNode } from '../src/paths.js';
import { ping, postRaw, townUrl as url } from '../src/client.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const [cmd = 'help', ...args] = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : undefined; };

// The agent asked for with --agent, or null for Claude Code.
async function namedAgent() {
  const name = flag('--agent');
  if (name === undefined || name === 'claude') return null;
  const { AGENTS, agentOf } = await import('../src/agents/index.js');
  const a = agentOf(name);
  if (!a) { console.error(`Unknown agent. Choose one of: claude, ${Object.keys(AGENTS).join(', ')}`); process.exit(1); }
  return { name, ...a };
}

const HELP = `agent-arcadia: a beautiful island, grown from your coding agents' work

Usage:
  agent-arcadia start [--open]       Run the town at ${url()}
                                  (--background keeps it running on its own)
  agent-arcadia open [--island <name>] [--replay]
                                  Open the town in your browser
                                  (--replay plays what happened there since
                                  your last prompt)
  agent-arcadia install [--settings <file>]
                                  Add the town's hooks to Claude Code
                                  (default: ~/.claude/settings.json)
  agent-arcadia install --agent <name>
                                  Add the town to another agent instead: codex,
                                  opencode, copilot, gemini, qwen, kimi, pi, cline,
                                  kilo, crush, goose, grok, droid, amp, antigravity
  agent-arcadia uninstall [--settings <file>] [--agent <name>]
                                  Remove the town's hooks, from every agent
                                  unless you name one
  agent-arcadia tui                  Show the town in this terminal
                                  (starts the town too, if it isn't running)
                                  iTerm2 and WezTerm get a full-resolution image;
                                  use --blocks for the pixel-block version
  agent-arcadia install --pane       Also show the town beside the chat in the
                                  Claude desktop app
  agent-arcadia install --statusline Also show the town in Claude Code's status line
  agent-arcadia demo [--speed <n>]   Play a scripted session into the running town
  agent-arcadia status               Show whether the town and hooks are set up
  agent-arcadia sync                 Show whether this town is shared (experimental)
  agent-arcadia sync start --relay <url>
                                  Share this town with your other machines and
                                  cloud sessions, and print its secret code
  agent-arcadia sync join <code>     Join the town with that code
  agent-arcadia sync code            Print the code again
  agent-arcadia sync stop            Stop sharing; the islands stay here
  agent-arcadia relay [--port <n>] [--host <address>] [--data <folder>]
                                  Run a relay, where shared towns meet. For one on the
                                  internet: [--max-towns <n>] [--town-mb <n>]
                                  [--total-mb <n>] [--behind-proxy]
  agent-arcadia hook                 Used by your agents; reads one event on stdin
  agent-arcadia statusline           Used by Claude Code; prints one status line

Data lives in ${homeDir()} and never leaves this machine, unless you turn on sync.`;

switch (cmd) {
  case 'hook': {
    const { runHook } = await import('../src/hook.js');
    await runHook(flag('--agent'));
    process.exit(0);
  }
  case 'statusline': {
    const { runStatusLine } = await import('../src/statusline.js');
    await runStatusLine();
    process.exit(0);
  }
  case 'tui': {
    const { runTui } = await import('../src/tui/app.js');
    await runTui({ graphics: flag('--blocks') ? 'blocks' : flag('--images') ? 'iterm' : undefined });
    break;
  }
  case 'start': {
    noteNode();
    const { runningIsOlder, askToQuit } = await import('../src/version.js');
    if (await runningIsOlder()) {
      await askToQuit();
      for (let i = 0; i < 25 && (await ping(200)); i++) await new Promise(r => setTimeout(r, 100));
    }
    if (await ping()) { console.log(`The town is already running at ${url()}`); break; }
    if (flag('--background')) {
      spawn(process.execPath, [SELF, 'start'], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
      break;
    }
    const { createTown } = await import('../src/server.js');
    const town = createTown({ onQuit: () => stop() });
    town.server.listen(port(), '127.0.0.1', () => {
      console.log(`Agent Arcadia is running at ${url()}`);
      console.log(`Data: ${homeDir()}   Stop with Ctrl+C`);
      if (flag('--open')) import('../src/open.js').then(m => m.openPage(url())).then(ok => { if (!ok) console.log(`Open this page in your browser: ${url()}`); });
    });
    town.server.on('error', err => { console.error(`Could not start: ${err.message}`); process.exit(1); });
    const stop = async () => { await town.close(); process.exit(0); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    break;
  }
  case 'open': {
    if (!(await ping())) spawn(process.execPath, [SELF, 'start'], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
    for (let i = 0; i < 20 && !(await ping()); i++) await new Promise(r => setTimeout(r, 150));
    const island = flag('--island');
    const page = url() + (typeof island === 'string' ? `/?island=${encodeURIComponent(island)}${flag('--replay') ? '&replay=prompt' : ''}` : '');
    const { openPage } = await import('../src/open.js');
    const ok = await openPage(page);
    if (!ok) { console.error(`Open this page in your browser: ${page}`); process.exit(1); }
    break;
  }
  case 'install': {
    const { install, installAgent, agentInstalled, installPane, installStatusLine, hookCommand, defaultSettingsPath } = await import('../src/install.js');
    const other = await namedAgent();
    const file = typeof flag('--settings') === 'string' ? path.resolve(flag('--settings')) : other ? other.file() : defaultSettingsPath();
    if (/[\\/]_npx[\\/]/.test(SELF)) {
      console.error('npx runs from a temporary folder, so your agent would lose the town later. Install it first:\n  npm install -g agent-arcadia\n  agent-arcadia install --pane');
      process.exit(1);
    }
    if (other && (flag('--pane') || flag('--statusline'))) { console.error('--pane and --statusline are for Claude Code only.'); process.exit(1); }
    noteNode();
    if (other) {
      let r;
      try { r = installAgent(other, other.name, { file, node: process.execPath, script: SELF }); }
      catch (err) { console.error(`Left ${file} alone: ${err instanceof SyntaxError ? 'it is not plain JSON (comments, perhaps)' : err.message}.`); process.exit(1); }
      if (r.conflict) { console.error(other.toml ? `Left ${file} alone: its hooks are written as one list, which cannot be added to safely.` : `Left ${file} alone: it is not Agent Arcadia's.`); process.exit(1); }
      console.log(`Added Agent Arcadia to ${other.label}: ${file}`);
      if (r.backup) console.log(`Backup of the previous file: ${r.backup}`);
      if (other.hidden && fs.existsSync(other.hidden())) console.log(`Note: events that are also set up in ${other.hidden()} will not reach the town. ${other.label} uses only that file for them.`);
      console.log(`${other.next}\nNew sessions will report to the town. Run \`agent-arcadia start\` to see it.`);
      break;
    }
    const r = install({ file, command: hookCommand(process.execPath, SELF) });
    console.log(`Added Agent Arcadia hooks for ${r.events} events to ${r.file}`);
    if (r.backup) console.log(`Backup of the previous file: ${r.backup}`);
    if (flag('--pane')) {
      installPane({ file, dir: path.join(path.dirname(SELF), '..', 'mod') });
      console.log('Added the town pane. Restart the Claude desktop app to see it, or type /town in a new session.');
    }
    if (flag('--statusline')) {
      const st = installStatusLine({ file, command: `${hookCommand(process.execPath, SELF).slice(0, -' hook'.length)} statusline` });
      if (st.conflict) console.log(`Left your existing status line alone: ${st.conflict.command || JSON.stringify(st.conflict)}`);
      else console.log('Added the town to the Claude Code status line.');
    }
    console.log('New Claude Code sessions will report to the town. Run `agent-arcadia start` to see it.');
    const { AGENTS } = await import('../src/agents/index.js');
    for (const [name, a] of Object.entries(AGENTS)) if (fs.existsSync(a.dir()) && !agentInstalled(a)) console.log(`You also have ${a.label}. To add it: agent-arcadia install --agent ${name}`);
    break;
  }
  case 'uninstall': {
    const { uninstall, uninstallAgent, uninstallPane, uninstallStatusLine, defaultSettingsPath } = await import('../src/install.js');
    const other = await namedAgent(), chosen = typeof flag('--settings') === 'string';
    const file = chosen ? path.resolve(flag('--settings')) : other ? other.file() : defaultSettingsPath();
    const tell = (a, r) => console.log(`Removed Agent Arcadia from ${a.label}: ${r.file}${r.backup ? `\nBackup of the previous file: ${r.backup}` : ''}`);
    if (other) {
      let gone;
      try { gone = uninstallAgent(other, file); } catch (err) { console.error(`Left ${file} alone: ${err.message}`); process.exit(1); }
      if (gone.removed) tell(other, gone); else console.log(`Agent Arcadia is not set up in ${file}`);
      break;
    }
    const r = uninstall({ file });
    console.log(r.removed ? `Removed Agent Arcadia hooks from ${r.file}` : `No Agent Arcadia hooks found in ${r.file}`);
    if (uninstallPane({ file }).changed) console.log('Removed the Agent Arcadia pane.');
    if (uninstallStatusLine({ file }).removed) console.log('Removed the Agent Arcadia status line.');
    if (r.backup) console.log(`Backup of the previous file: ${r.backup}`);
    if (chosen) break;
    // Hooks left behind would call a program that may be gone next.
    const { AGENTS } = await import('../src/agents/index.js');
    for (const a of Object.values(AGENTS)) {
      try { const more = uninstallAgent(a); if (more.removed) tell(a, more); }
      catch (err) { console.error(`Could not look in ${a.file()}: ${err.message}`); }
    }
    break;
  }
  case 'demo': {
    if (!(await ping())) { console.error(`The town is not running. Start it first: agent-arcadia start`); process.exit(1); }
    const { runDemo } = await import('../src/demo.js');
    const speed = Number(flag('--speed')) || 1;
    console.log(`Playing a demo session into ${url()} ...`);
    await runDemo(postRaw, { speed });
    console.log('Demo finished.');
    break;
  }
  case 'status': {
    const { installed, agentInstalled, pluginVersion } = await import('../src/install.js');
    const evs = installed(), plugin = pluginVersion();
    console.log(`Town: ${(await ping()) ? `running at ${url()}` : 'not running'}`);
    console.log(`Claude Code: ${[...(plugin ? [`plugin ${plugin}`] : []), ...(evs.length ? [`hooks for ${evs.length} events`] : [])].join(' and ') || 'not installed'}`);
    const { AGENTS } = await import('../src/agents/index.js');
    for (const a of Object.values(AGENTS)) if (agentInstalled(a)) console.log(`${a.label}: installed`);
    console.log(`Data: ${homeDir()}`);
    break;
  }
  case 'sync': {
    const { cleanRelay, currentCode, makeCode, readCode, request } = await import('../src/sync.js');
    const { files, setting } = await import('../src/paths.js');
    const fail = text => { console.error(text); process.exit(1); };
    const status = async () => { try { return JSON.parse((await request(`${url()}/api/sync`, { timeout: 1000 })).text); } catch { return null; } };
    const [what] = args;
    if (what === undefined) {
      if (!currentCode()) { console.log('Sync is off: this town stays on this machine.'); break; }
      const s = await status();
      if (!s) console.log('Sync is on, but the town is not running. Start it with: agent-arcadia start');
      else if (!s.on) console.log(s.problem ? `Sync is off: ${s.problem}` : 'Sync is on, but the running town does not use it yet. Restart it.');
      else console.log(`Sync is on, through ${s.relay}\n${s.connected ? 'Connected' : `Not connected${s.problem ? `: ${s.problem}` : ''}`}. ${s.events} events shared, ${s.waiting} waiting to be sent.`);
      break;
    }
    if (what === 'code') { const c = currentCode(); if (!c) fail('Sync is off.'); console.log(c); break; }
    if (!['start', 'join', 'stop'].includes(what)) fail('Use: agent-arcadia sync [start --relay <url> | join <code> | code | stop]');
    if (setting('SYNC')) fail('The code comes from AGENT_ARCADIA_SYNC here. Change it there.');
    if (what !== 'stop' && currentCode()) fail('Sync is on already. Turn it off first: agent-arcadia sync stop');

    let code = null;
    if (what !== 'stop') {
      let relay;
      try {
        if (what === 'start') { if (typeof flag('--relay') !== 'string') fail('Say which relay: agent-arcadia sync start --relay https://relay.example.com'); relay = cleanRelay(flag('--relay')); }
        else ({ relay } = readCode(code = args[1]));
        // One on a free plan can be asleep, and takes about a minute to wake.
        for (const until = Date.now() + 120_000; ;) {
          let res = null;
          try { res = await request(`${relay}/`, { timeout: 90_000 }); } catch (err) { if (!/did not answer|ECONNRESET/.test(err.message) || Date.now() > until) throw err; }
          if (res && (![429, 502, 503, 504].includes(res.status) || Date.now() > until)) {
            if (JSON.parse(res.text).service !== 'agent-arcadia-relay') throw new Error();
            break;
          }
          console.log('Waiting for the relay to wake up…');
          await new Promise(r => setTimeout(r, 3000));
        }
      } catch (err) { fail(relay ? `No relay answers at ${relay}${err.message && !(err instanceof SyntaxError) ? `: ${err.message}` : ''}` : err.message); }
      if (what === 'start') {
        const { loadState, saveState } = await import('../src/store.js');
        const { newSeed } = await import('../src/style.js');
        const state = loadState();
        if (!state.seed) { state.seed = newSeed(); if (!(await ping())) saveState(state); }
        code = makeCode(relay, state.seed);
      }
    }
    // The town reads the code when it starts.
    if (await ping()) {
      const { askToQuit } = await import('../src/version.js');
      await askToQuit();
      for (let i = 0; i < 50 && (await ping(200)); i++) await new Promise(r => setTimeout(r, 100));
      if (await ping()) fail('The running town did not stop. Stop it, then try again.');
    }
    fs.mkdirSync(homeDir(), { recursive: true });
    fs.rmSync(files.sync(), { force: true });
    if (code) {
      const { state: now } = files;
      if (fs.existsSync(now())) fs.copyFileSync(now(), `${now()}.before-sync-${Date.now()}`);
      fs.writeFileSync(files.syncCode(), `${code}\n`, { mode: 0o600 });
    } else fs.rmSync(files.syncCode(), { force: true });
    spawn(process.execPath, [SELF, 'start'], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
    if (!code) { console.log('Sync is off. Your islands stay here as they are, and on the relay for your other machines.'); break; }
    let s = null;
    for (let i = 0; i < 150 && !(s?.connected && !s.waiting); i++) { await new Promise(r => setTimeout(r, 200)); s = await status(); }
    if (!(s?.connected && !s.waiting)) console.log(`Sync is on, but not everything was sent yet${s?.problem ? `: ${s.problem}` : ''}. The town keeps trying.`);
    else console.log('Sync is on, and the town is running.');
    if (what === 'start') console.log(`\nOn another machine:\n  agent-arcadia sync join ${code}\nIn a cloud environment, set this variable:\n  AGENT_ARCADIA_SYNC=${code}\n\nWhoever has this code can see and change your town. Keep it secret.`);
    break;
  }
  case 'relay': {
    const { createRelay, RELAY_PORT } = await import('../src/relay.js');
    const dir = path.resolve(typeof flag('--data') === 'string' ? flag('--data') : path.join(homeDir(), 'relay'));
    const at = Number(flag('--port')) || RELAY_PORT, host = typeof flag('--host') === 'string' ? flag('--host') : '127.0.0.1';
    const most = (name, times = 1) => {
      if (flag(name) === undefined) return undefined;
      const n = Number(flag(name));
      if (!(n > 0)) { console.error(`${name} needs a number above 0.`); process.exit(1); }
      return n * times;
    };
    const relay = createRelay({ dir, maxTowns: most('--max-towns'), maxTown: most('--town-mb', 2 ** 20), maxTotal: most('--total-mb', 2 ** 20), behindProxy: args.includes('--behind-proxy') });
    relay.server.on('error', err => { console.error(`Could not start: ${err.message}`); process.exit(1); });
    relay.server.listen(at, host, () => console.log(`Relay is running at http://${host}:${at}\nData: ${dir}   Stop with Ctrl+C`));
    const stop = async () => { await relay.close(); process.exit(0); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    break;
  }
  case '--version':
  case 'version':
    console.log(VERSION);
    break;
  default:
    console.log(HELP);
}
