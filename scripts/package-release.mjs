import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const releaseRoot = path.join(root, 'release');
const bundleName = `antigravity-cn-v${pkg.version}`;
const stageDir = path.join(releaseRoot, bundleName);
const zipPath = path.join(releaseRoot, `${bundleName}.zip`);

const includePaths = [
  'plugin.json',
  'mcp_config.json',
  'package.json',
  'LICENSE',
  'README.md',
  'assets',
  'skills',
  'dict',
  'dist',
  'scripts/install.ps1',
  'scripts/install.sh',
  'src/cli.mjs',
  'src/dict-cli.mjs',
  'src/core',
];

fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(zipPath, { force: true });
fs.mkdirSync(stageDir, { recursive: true });

for (const rel of includePaths) {
  const src = path.join(root, rel);
  const dst = path.join(stageDir, rel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required package file: ${rel}`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

if (process.platform === 'win32') {
  const escSrc = stageDir.replace(/'/g, "''");
  const escZip = zipPath.replace(/'/g, "''");
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `$ProgressPreference = 'SilentlyContinue'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${escSrc}', '${escZip}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
    ],
    { stdio: 'inherit' }
  );
} else {
  execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: stageDir, stdio: 'inherit' });
}

const zipSize = (fs.statSync(zipPath).size / 1024).toFixed(1);
console.log(`Packaged release folder: ${stageDir}`);
console.log(`Packaged release archive: ${zipPath} (${zipSize} KiB)`);
