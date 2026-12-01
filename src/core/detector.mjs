import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { readAsarHeader, getAsarEntry, readAsarFile } from './asar.mjs';

export const INJECT_MARKER = 'ANTIGRAVITY_CN_INJECT';
export const META_ENTRY_NAME = 'ag-cn-meta.json';
export const BACKUP_SUFFIX = '.agcn.bak';
export const STAGED_SUFFIX = '.agcn.staged';

const IDE_WORKBENCH_CANDIDATES = [
  'out/vs/code/electron-sandbox/workbench/workbench.html',
  'out/vs/code/electron-browser/workbench/workbench.html',
  'out/vs/code/electron-sandbox/workbench/workbench.esm.html',
];

function getConfigPath(dataDir) {
  return path.join(dataDir, 'config.json');
}

export function loadPluginConfig(dataDir) {
  if (!dataDir) return { customPaths: [] };
  const cfgPath = getConfigPath(dataDir);
  try {
    if (!fs.existsSync(cfgPath)) return { customPaths: [] };
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return {
      customPaths: Array.isArray(parsed.customPaths) ? parsed.customPaths : [],
    };
  } catch {
    return { customPaths: [] };
  }
}

export function savePluginConfig(dataDir, config) {
  if (!dataDir) return config;
  const cfgPath = getConfigPath(dataDir);
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
  return config;
}

export function addCustomPath(dataDir, targetPath) {
  const normalized = path.resolve(String(targetPath || '').trim());
  if (!normalized || !fs.existsSync(normalized)) {
    throw new Error(`路径不存在: ${targetPath}`);
  }
  const inspected = inspectInstallation(normalized);
  if (!inspected) {
    throw new Error(`未能在此路径下识别出 Antigravity 2.0 (app.asar) 或 Antigravity IDE (resources/app): ${normalized}`);
  }
  const cfg = loadPluginConfig(dataDir);
  const key = normalizePathKey(inspected.rootPath);
  if (!cfg.customPaths.some((p) => normalizePathKey(p) === key)) {
    cfg.customPaths.push(inspected.rootPath);
    savePluginConfig(dataDir, cfg);
  }
  return inspected;
}

export function removeCustomPath(dataDir, targetPath) {
  const cfg = loadPluginConfig(dataDir);
  const key = normalizePathKey(path.resolve(String(targetPath || '').trim()));
  cfg.customPaths = cfg.customPaths.filter((p) => normalizePathKey(p) !== key);
  savePluginConfig(dataDir, cfg);
  return cfg;
}

export function normalizePathKey(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function makeTargetId(rootPath) {
  return crypto.createHash('sha1').update(normalizePathKey(rootPath)).digest('hex').slice(0, 12);
}

/**
 * Test whether a file is writable right now or locked by a running process (Windows EBUSY/EPERM).
 */
export function checkFileLocked(filePath) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const fd = fs.openSync(filePath, 'r+');
    fs.closeSync(fd);
    return false;
  } catch (err) {
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
      return true;
    }
    return false;
  }
}

function findIdeWorkbench(appDir) {
  for (const rel of IDE_WORKBENCH_CANDIDATES) {
    const full = path.join(appDir, rel);
    if (fs.existsSync(full)) return { rel, full };
  }
  return null;
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Resolve a user-supplied or discovered path into a normalized installation descriptor.
 * Accepts: app root, .app bundle, resources/, resources/app/, resources/app.asar, or executable path.
 */
export function inspectInstallation(inputPath) {
  if (!inputPath || !fs.existsSync(inputPath)) return null;
  let current = path.resolve(inputPath);
  const stat = fs.statSync(current);

  if (stat.isFile()) {
    const base = path.basename(current).toLowerCase();
    if (base === 'app.asar') {
      return buildAppDescriptor(path.dirname(current), current);
    }
    current = path.dirname(current);
  }

  // Handle macOS .app bundle
  if (current.endsWith('.app') && fs.existsSync(path.join(current, 'Contents', 'Resources'))) {
    current = path.join(current, 'Contents', 'Resources');
  }

  // Candidate resources directories
  const resourcesCandidates = [];
  const baseLower = path.basename(current).toLowerCase();
  if (baseLower === 'resources') {
    resourcesCandidates.push(current);
  } else if (baseLower === 'app' && path.basename(path.dirname(current)).toLowerCase() === 'resources') {
    resourcesCandidates.push(path.dirname(current));
  } else {
    resourcesCandidates.push(path.join(current, 'resources'));
    resourcesCandidates.push(path.join(current, 'Resources'));
    resourcesCandidates.push(path.join(current, 'Contents', 'Resources'));
    resourcesCandidates.push(current);
  }

  for (const resDir of resourcesCandidates) {
    if (!fs.existsSync(resDir)) continue;

    // 1. Check Antigravity IDE (VS Code loose resources/app)
    const looseAppDir = path.join(resDir, 'app');
    if (fs.existsSync(looseAppDir) && fs.statSync(looseAppDir).isDirectory()) {
      const wb = findIdeWorkbench(looseAppDir);
      if (wb) {
        return buildIdeDescriptor(resDir, looseAppDir, wb);
      }
    }

    // 2. Check Antigravity 2.0 Electron (resources/app.asar)
    const asarPath = path.join(resDir, 'app.asar');
    if (fs.existsSync(asarPath) && fs.statSync(asarPath).isFile()) {
      return buildAppDescriptor(resDir, asarPath);
    }
  }

  return null;
}

function buildAppDescriptor(resourcesDir, asarPath) {
  const rootPath = path.basename(resourcesDir).toLowerCase() === 'resources'
    ? path.dirname(resourcesDir)
    : resourcesDir;

  let version = 'unknown';
  let productName = 'Antigravity 2.0';
  let localized = false;
  let meta = null;

  try {
    const parsed = readAsarHeader(asarPath);
    if (getAsarEntry(parsed.header, 'package.json')) {
      const pkg = JSON.parse(readAsarFile(asarPath, 'package.json', parsed).toString('utf8'));
      if (pkg.version) version = pkg.version;
      if (pkg.productName) productName = pkg.productName;
    }
    if (getAsarEntry(parsed.header, META_ENTRY_NAME)) {
      localized = true;
      try {
        meta = JSON.parse(readAsarFile(asarPath, META_ENTRY_NAME, parsed).toString('utf8'));
      } catch {}
    }
  } catch {
    // Non-fatal if archive inspection fails
  }

  const backupPath = `${asarPath}${BACKUP_SUFFIX}`;
  const stagedPath = `${asarPath}${STAGED_SUFFIX}`;
  const hasBackup = fs.existsSync(backupPath);
  const hasStaged = fs.existsSync(stagedPath);
  const locked = checkFileLocked(asarPath);

  let status = localized ? 'localized' : 'unlocalized';
  if (hasStaged) status = 'pending_apply';

  return {
    id: makeTargetId(rootPath),
    type: 'antigravity-app',
    typeLabel: 'Antigravity 2.0 桌面端',
    productName,
    version,
    rootPath,
    resourcesDir,
    targetFile: asarPath,
    backupPath,
    stagedPath,
    hasBackup,
    hasStaged,
    localized,
    locked,
    status,
    meta,
  };
}

function buildIdeDescriptor(resourcesDir, appDir, wb) {
  const rootPath = path.basename(resourcesDir).toLowerCase() === 'resources'
    ? path.dirname(resourcesDir)
    : resourcesDir;

  const pkg = readJsonSafe(path.join(appDir, 'package.json'));
  const product = readJsonSafe(path.join(appDir, 'product.json'));
  const version = pkg?.version || product?.version || 'unknown';
  const productName = product?.nameLong || product?.nameShort || 'Antigravity IDE';

  const wbHtml = fs.existsSync(wb.full) ? fs.readFileSync(wb.full, 'utf8') : '';
  const localized = wbHtml.includes(INJECT_MARKER);
  const backupPath = `${wb.full}${BACKUP_SUFFIX}`;
  const hasBackup = fs.existsSync(backupPath);
  const locked = checkFileLocked(wb.full);

  return {
    id: makeTargetId(rootPath),
    type: 'antigravity-ide',
    typeLabel: 'Antigravity IDE (VS Code 架构)',
    productName,
    version,
    rootPath,
    resourcesDir,
    appDir,
    targetFile: wb.full,
    workbenchRelPath: wb.rel,
    productJsonPath: path.join(appDir, 'product.json'),
    backupPath,
    hasBackup,
    hasStaged: false,
    localized,
    locked,
    status: localized ? 'localized' : 'unlocalized',
    meta: null,
  };
}

/**
 * Enumerate standard OS candidate installation directories for Antigravity 2.0 and Antigravity IDE.
 */
export function getStandardCandidatePaths() {
  const home = os.homedir();
  const candidates = [];

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

    const directDirs = [
      path.join(localAppData, 'Programs', 'antigravity'),
      path.join(localAppData, 'Programs', 'Antigravity'),
      path.join(localAppData, 'Programs', 'Antigravity IDE'),
      path.join(localAppData, 'Programs', 'antigravity-ide'),
      path.join(localAppData, 'Antigravity'),
      path.join(programFiles, 'Antigravity'),
      path.join(programFiles, 'Antigravity IDE'),
      path.join(programFilesX86, 'Antigravity'),
    ];
    candidates.push(...directDirs);

    // Scan %LOCALAPPDATA%\Programs for any folder containing "antigravity"
    const programsDir = path.join(localAppData, 'Programs');
    try {
      if (fs.existsSync(programsDir)) {
        for (const entry of fs.readdirSync(programsDir)) {
          if (entry.toLowerCase().includes('antigravity')) {
            candidates.push(path.join(programsDir, entry));
          }
        }
      }
    } catch {}

    // Scan Squirrel-style %LOCALAPPDATA%\Antigravity\app-*
    const squirrelRoot = path.join(localAppData, 'Antigravity');
    try {
      if (fs.existsSync(squirrelRoot)) {
        for (const entry of fs.readdirSync(squirrelRoot)) {
          if (entry.startsWith('app-')) {
            candidates.push(path.join(squirrelRoot, entry));
          }
        }
      }
    } catch {}
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Antigravity.app',
      '/Applications/Antigravity IDE.app',
      path.join(home, 'Applications', 'Antigravity.app'),
      path.join(home, 'Applications', 'Antigravity IDE.app')
    );
  } else {
    candidates.push(
      '/opt/Antigravity',
      '/opt/antigravity',
      '/opt/Antigravity IDE',
      '/usr/share/antigravity',
      '/usr/share/antigravity-ide',
      '/usr/lib/antigravity',
      path.join(home, '.local', 'share', 'antigravity')
    );
  }

  return candidates;
}

/**
 * Auto-detect all Antigravity 2.0 and Antigravity IDE installations (standard + user custom paths).
 */
export function detectInstallations({ dataDir = null, extraPaths = [] } = {}) {
  const cfg = loadPluginConfig(dataDir);
  const allCandidates = [...getStandardCandidatePaths(), ...cfg.customPaths, ...extraPaths];
  const seen = new Set();
  const found = [];

  for (const candidate of allCandidates) {
    if (!candidate) continue;
    try {
      const desc = inspectInstallation(candidate);
      if (!desc) continue;
      const key = normalizePathKey(desc.targetFile);
      if (seen.has(key)) continue;
      seen.add(key);
      desc.isCustom = cfg.customPaths.some((p) => normalizePathKey(p) === normalizePathKey(desc.rootPath));
      found.push(desc);
    } catch {
      // Ignore inaccessible candidate paths
    }
  }

  return found;
}
