import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const outDir = path.join(root, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'server.mjs');

await esbuild.build({
  entryPoints: [path.join(root, 'src', 'server', 'index.mjs')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: ['node20'],
  outfile: outFile,
  banner: {
    js: `import { createRequire as __agcnCreateRequire } from 'node:module'; const require = __agcnCreateRequire(import.meta.url);`,
  },
});

const stat = fs.statSync(outFile);
console.log(`Built standalone MCP Server: ${outFile} (${(stat.size / 1024).toFixed(1)} KiB)`);
