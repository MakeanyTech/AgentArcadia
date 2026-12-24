// Cline's terminal agent loads plugins from a folder.
import os from 'node:os';
import path from 'node:path';
import { loader } from './loader.js';

const dir = () => process.env.CLINE_DIR || path.join(os.homedir(), '.cline');

const body = `const of = { cwd: process.cwd() };
let ours;
const mine = () => (ours ||= load().then(make => make && make(of)));

export default {
  name: 'agent-arcadia',
  manifest: { capabilities: ['hooks'] },
  setup(api, ctx) {
    of.cwd = ctx?.cwd || of.cwd;
    of.sid = ctx?.session?.sessionId;
    ctx?.onDispose?.(async () => { await (await ours)?.end(); });
  },
  hooks: { async onEvent(event) { await (await mine())?.onEvent(event); } },
};
`;

export const cline = {
  label: 'Cline',
  dir,
  file: () => path.join(dir(), 'plugins', 'agent-arcadia.js'),
  plugin: loader('Cline', './cline-plugin.js', body),
  next: 'Restart Cline if it is open. This is for its terminal agent, not the editor extension.',
  translate: async raw => [raw],
};
