// Amp loads plugins from a folder.
import os from 'node:os';
import path from 'node:path';
import { loader } from './loader.js';

const dir = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'amp');

export const amp = {
  label: 'Amp',
  dir,
  file: () => path.join(dir(), 'plugins', 'agent-arcadia.js'),
  plugin: loader('Amp', './amp-plugin.js', 'export default async amp => { (await load())?.(amp); };\n'),
  next: 'Restart Amp if it is open.',
  translate: async raw => [raw],
};
