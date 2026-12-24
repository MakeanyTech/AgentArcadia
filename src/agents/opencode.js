// OpenCode has no hooks file: it loads plugins from a folder. So does Kilo,
// which is built on OpenCode 1.
import os from 'node:os';
import path from 'node:path';
import { loader } from './loader.js';

const config = name => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), name);

const body = `export default {
  id: 'agent-arcadia',
  async setup(ctx) { return (await load())?.setup(ctx); }, // OpenCode 2
  async server(input) { return (await load())?.server(input) ?? {}; }, // OpenCode 1
};
`;

const like = (label, name) => ({
  label,
  dir: () => config(name),
  file: () => path.join(config(name), 'plugins', 'agent-arcadia.js'),
  plugin: loader(label, './opencode-plugin.js', body),
  next: `Restart ${label} if it is open.`,
  // The plugin has already put them in the right shape.
  translate: async raw => [raw],
});

export const opencode = like('OpenCode', 'opencode');
export const kilo = like('Kilo', 'kilo');
