// Run by npm while it packs (see package.json). Up to 0.2.5 the program was in
// bin/, and people's settings run it from there, so the npm package still has
// files there that lead here. They are not in the repository: claude.ai takes
// no plugin with a bin folder.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin', import.meta.url));
fs.rmSync(bin, { recursive: true, force: true });
if (process.argv[2] === 'make') {
  fs.mkdirSync(bin);
  for (const name of ['agent-arcadia', 'agent-town']) fs.writeFileSync(`${bin}/${name}.js`, "#!/usr/bin/env node\n// This moved. Settings made before then still run this file.\nimport '../cli/agent-arcadia.js';\n", { mode: 0o755 });
}
