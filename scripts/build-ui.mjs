import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const jsResult = await esbuild.build({
  entryPoints: [path.join(root, 'src', 'ui', 'app.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  write: false,
});

const bundledJs = jsResult.outputFiles[0].text;
const cssText = fs.readFileSync(path.join(root, 'src', 'ui', 'styles.css'), 'utf8');
const htmlTemplate = fs.readFileSync(path.join(root, 'src', 'ui', 'index.html'), 'utf8');

const finalHtml = htmlTemplate
  .replace('/* __INLINE_CSS__ */', () => cssText)
  .replace('/* __INLINE_JS__ */', () => bundledJs);

const outDir = path.join(root, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'app.html');
fs.writeFileSync(outPath, finalHtml, 'utf8');
console.log(`Built single-file MCP App UI: ${outPath} (${(Buffer.byteLength(finalHtml, 'utf8') / 1024).toFixed(1)} KiB)`);
