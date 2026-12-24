// Pi loads extensions from a folder.
import os from 'node:os';
import path from 'node:path';
import { loader } from './loader.js';

const dir = () => process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent');

export const pi = {
  label: 'Pi',
  dir,
  file: () => path.join(dir(), 'extensions', 'agent-arcadia.js'),
  plugin: loader('Pi', './pi-plugin.js', 'export default async pi => { (await load())?.(pi); };\n'),
  next: 'Restart Pi if it is open, or type /reload.',
  translate: async raw => [raw],
};
