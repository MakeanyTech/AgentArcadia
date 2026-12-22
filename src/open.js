// Opens a page of the town. In Orca (a desktop app for running agents) it goes
// into Orca's own browser, beside the terminal that asked. Anywhere else, and
// when Orca will not, into the person's usual browser.
import { spawn } from 'node:child_process';

const ORCA_MS = 4000;

export const inOrca = (env = process.env) => env.TERM_PROGRAM === 'Orca' || !!env.ORCA_TAB_ID;

// The commands to try, in order.
export function openers(page, env = process.env, platform = process.platform) {
  const list = [];
  if (inOrca(env)) {
    // On Linux plain `orca` is a screen reader.
    const names = new Set([env.ORCA_CLI_COMMAND, platform === 'linux' ? 'orca-ide' : 'orca'].filter(Boolean));
    for (const orca of names) list.push([orca, 'tab', 'create', '--url', page, '--split', 'right']);
  }
  list.push(platform === 'darwin' ? ['open', page] : platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', page] : ['xdg-open', page]);
  return list;
}

export async function openPage(page, env = process.env, platform = process.platform) {
  const list = openers(page, env, platform);
  for (const [i, [run, ...args]] of list.entries()) {
    const isLast = i === list.length - 1;
    const ok = await new Promise(r => {
      const c = spawn(run, args, { stdio: 'ignore', env, windowsHide: true, ...(isLast ? {} : { timeout: ORCA_MS }) });
      c.on('error', () => r(false));
      c.on('close', code => r(code === 0));
    });
    if (ok) return true;
  }
  return false;
}
