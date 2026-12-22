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

const HELP = `agent-town: your coding agents' work, drawn as a little island town

Usage:
  agent-town start [--open]       Run the town at ${url()}
                                  (--background keeps it running on its own)
  agent-town open [--island <name>] [--replay]
                                  Open the town in your browser
                                  (--replay plays what happened there since
                                  your last prompt)
  agent-town install [--settings <file>]
                                  Add the town's hooks to Claude Code
                                  (default: ~/.claude/settings.json)
  agent-town uninstall [--settings <file>]
                                  Remove the town's hooks
  agent-town tui                  Show the town in this terminal
                                  (starts the town too, if it isn't running)
                                  iTerm2 and WezTerm get a full-resolution image;
                                  use --blocks for the pixel-block version
  agent-town install --pane       Also show the town beside the chat in the
                                  Claude desktop app
  agent-town install --statusline Also show the town in Claude Code's status line
  agent-town demo [--speed <n>]   Play a scripted session into the running town
  agent-town status               Show whether the town and hooks are set up
  agent-town hook                 Used by Claude Code; reads one event on stdin
  agent-town statusline           Used by Claude Code; prints one status line

Data lives in ${homeDir()} and never leaves this machine.`;

switch (cmd) {
  case 'hook': {
    const { runHook } = await import('../src/hook.js');
    await runHook();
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
      console.log(`Agent Town is running at ${url()}`);
      console.log(`Data: ${homeDir()}   Stop with Ctrl+C`);
      if (flag('--open') && process.platform === 'darwin') spawn('open', [url()], { stdio: 'ignore', detached: true }).unref();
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
    const [run, ...args] = process.platform === 'darwin' ? ['open', page] : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', page] : ['xdg-open', page];
    const ok = await new Promise(r => { const c = spawn(run, args, { stdio: 'ignore' }); c.on('error', () => r(false)); c.on('close', code => r(code === 0)); });
    if (!ok) { console.error(`Open this page in your browser: ${page}`); process.exit(1); }
    break;
  }
  case 'install': {
    const { install, installPane, installStatusLine, hookCommand, defaultSettingsPath } = await import('../src/install.js');
    const file = typeof flag('--settings') === 'string' ? path.resolve(flag('--settings')) : defaultSettingsPath();
    if (/[\\/]_npx[\\/]/.test(SELF)) {
      console.error('npx runs from a temporary folder, so Claude Code would lose the town later. Install it first:\n  npm install -g agent-town\n  agent-town install --pane');
      process.exit(1);
    }
    noteNode();
    const r = install({ file, command: hookCommand(process.execPath, SELF) });
    console.log(`Added Agent Town hooks for ${r.events} events to ${r.file}`);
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
    console.log('New Claude Code sessions will report to the town. Run `agent-town start` to see it.');
    break;
  }
  case 'uninstall': {
    const { uninstall, uninstallPane, uninstallStatusLine, defaultSettingsPath } = await import('../src/install.js');
    const file = typeof flag('--settings') === 'string' ? path.resolve(flag('--settings')) : defaultSettingsPath();
    const r = uninstall({ file });
    console.log(r.removed ? `Removed Agent Town hooks from ${r.file}` : `No Agent Town hooks found in ${r.file}`);
    if (uninstallPane({ file }).changed) console.log('Removed the Agent Town pane.');
    if (uninstallStatusLine({ file }).removed) console.log('Removed the Agent Town status line.');
    if (r.backup) console.log(`Backup of the previous file: ${r.backup}`);
    break;
  }
  case 'demo': {
    if (!(await ping())) { console.error(`The town is not running. Start it first: agent-town start`); process.exit(1); }
    const { runDemo } = await import('../src/demo.js');
    const speed = Number(flag('--speed')) || 1;
    console.log(`Playing a demo session into ${url()} ...`);
    await runDemo(postRaw, { speed });
    console.log('Demo finished.');
    break;
  }
  case 'status': {
    const { installed } = await import('../src/install.js');
    const evs = installed();
    console.log(`Town: ${(await ping()) ? `running at ${url()}` : 'not running'}`);
    console.log(`Hooks: ${evs.length ? `installed for ${evs.length} events` : 'not installed'}`);
    console.log(`Data: ${homeDir()}`);
    break;
  }
  case '--version':
  case 'version':
    console.log(VERSION);
    break;
  default:
    console.log(HELP);
}
