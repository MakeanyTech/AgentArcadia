// The file put in an agent's plugins folder: a few lines that load the real
// plugin from this copy of Agent Arcadia. If this copy is gone, they do nothing.
import { fileURLToPath, pathToFileURL } from 'node:url';

export const loader = (label, plugin, body) => (node, script) => `// Shows ${label}'s work in Agent Arcadia. Added by agent-arcadia install; remove it with agent-arcadia uninstall.
const from = ${JSON.stringify(pathToFileURL(fileURLToPath(new URL(plugin, import.meta.url))).href)};
const load = () => import(from).then(m => m.connect(${JSON.stringify(node)}, ${JSON.stringify(script)}), () => null);

${body}`;
