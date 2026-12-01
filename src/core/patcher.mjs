import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  readAsarHeader,
  listAsarFiles,
  getAsarEntry,
  readAsarFile,
  repackAsarWithPatches,
  sha256File,
} from './asar.mjs';
import { loadDictionary } from './dictionary.mjs';
import { generateRuntimeScript } from './runtime-gen.mjs';
import {
  inspectInstallation,
  INJECT_MARKER,
  META_ENTRY_NAME,
  BACKUP_SUFFIX,
  STAGED_SUFFIX,
} from './detector.mjs';
import { createDeferredHelper } from './deferred.mjs';

const PLUGIN_VERSION = '1.0.0';
const RUNTIME_FILENAME = 'ag-cn-i18n.js';

function getManifestPath(dataDir, targetId) {
  return path.join(dataDir, 'manifests', `${targetId}.json`);
}

function saveManifest(dataDir, targetId, manifest) {
  if (!dataDir) return;
  const p = getManifestPath(dataDir, targetId);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

function readManifest(dataDir, targetId) {
  if (!dataDir) return null;
  const p = getManifestPath(dataDir, targetId);
  try {
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function removeManifest(dataDir, targetId) {
  if (!dataDir) return;
  const p = getManifestPath(dataDir, targetId);
  try {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {}
}

/**
 * Safely localize quoted `label: "..."` entries in Electron main-process menu files.
 * Never modifies identifiers, keys, or multi-line strings.
 */
export function patchMenuLabelsInJs(sourceText, menusDict) {
  if (!menusDict || Object.keys(menusDict).length === 0) {
    return { code: sourceText, replacements: 0 };
  }
  let replacements = 0;
  const patched = sourceText.replace(
    /(\blabel\s*:\s*)(["'])([^"'\\\r\n]{1,80})\2/g,
    (full, prefix, quote, rawLabel) => {
      // Strip Electron accelerator '&' when checking dictionary
      const cleanKey = rawLabel.replace(/&/g, '');
      const zh = menusDict[rawLabel] || menusDict[cleanKey];
      if (!zh || zh === rawLabel) return full;
      replacements += 1;
      return `${prefix}${quote}${zh}${quote}`;
    }
  );
  return { code: patched, replacements };
}

/**
 * Inject `<script src="./ag-cn-i18n.js"></script>` with deterministic marker into an HTML document.
 */
export function injectScriptIntoHtml(html, scriptRelSrc = `./${RUNTIME_FILENAME}`) {
  // Remove any previous injection cleanly
  const cleaned = removeInjectedScriptFromHtml(html);
  const tag = `\n<!-- ${INJECT_MARKER}_START -->\n<script src="${scriptRelSrc}"></script>\n<!-- ${INJECT_MARKER}_END -->\n`;

  if (/<\/body>/i.test(cleaned)) {
    return cleaned.replace(/<\/body>/i, `${tag}</body>`);
  }
  if (/<\/head>/i.test(cleaned)) {
    return cleaned.replace(/<\/head>/i, `${tag}</head>`);
  }
  return cleaned + tag;
}

export function removeInjectedScriptFromHtml(html) {
  return html.replace(
    new RegExp(`\\r?\\n?<!--\\s*${INJECT_MARKER}_START\\s*-->[\\s\\S]*?<!--\\s*${INJECT_MARKER}_END\\s*-->\\r?\\n?`, 'g'),
    ''
  );
}

/**
 * Inline the self-contained i18n runtime directly into an Electron renderer preload script.
 * Note: Electron sandboxed preloads CANNOT require() relative local files, so inlining is required.
 */
export function injectInlineIntoPreload(jsText, runtimeJs) {
  const cleaned = jsText.replace(
    new RegExp(`\\r?\\n?\\/\\*\\s*${INJECT_MARKER}_START\\s*\\*\\/[\\s\\S]*?\\/\\*\\s*${INJECT_MARKER}_END\\s*\\*\\/\\r?\\n?`, 'g'),
    ''
  );
  const snippet = `\n/* ${INJECT_MARKER}_START */\ntry {\n${runtimeJs}\n} catch (_) {}\n/* ${INJECT_MARKER}_END */\n`;
  return cleaned + snippet;
}

/**
 * Find the likely Antigravity executable in the installation root for optional relaunch.
 */
function guessExecutablePath(rootPath) {
  if (process.platform === 'win32') {
    const candidates = ['Antigravity.exe', 'antigravity.exe', 'Antigravity IDE.exe'];
    for (const name of candidates) {
      const full = path.join(rootPath, name);
      if (fs.existsSync(full)) return full;
    }
  } else if (process.platform === 'darwin') {
    if (rootPath.endsWith('.app')) return rootPath;
  }
  return '';
}

/**
 * Compute VS Code product.json checksum matching the existing algorithm length (MD5 vs SHA-256).
 */
function computeVscodeChecksum(filePath, existingChecksum = '') {
  const algo = existingChecksum && existingChecksum.length <= 24 ? 'md5' : 'sha256';
  const buf = fs.readFileSync(filePath);
  return crypto.createHash(algo).update(buf).digest('base64').replace(/=+$/, '');
}

/**
 * Apply localization to an Antigravity 2.0 Electron `app.asar` installation.
 */
function applyToElectronApp(target, { dictDir, dataDir }) {
  const dictionary = loadDictionary({ dictDir, dataDir });
  const asarPath = target.targetFile;
  const backupPath = target.backupPath;
  const stagedPath = target.stagedPath;

  // Determine pristine source:
  // - If current app.asar is ALREADY localized and backup exists -> read from pristine backup!
  // - Otherwise (fresh install or newly updated unlocalized app.asar) -> backup current app.asar first.
  let sourceAsar = asarPath;
  if (target.localized && fs.existsSync(backupPath)) {
    sourceAsar = backupPath;
  } else {
    // Always preserve pristine backup (or refresh if app.asar was replaced by an official update)
    fs.copyFileSync(asarPath, backupPath);
    sourceAsar = backupPath;
  }

  const originalHash = sha256File(sourceAsar);
  const parsed = readAsarHeader(sourceAsar);
  const allFiles = listAsarFiles(parsed.header);

  const replacements = new Map();
  const runtimeJs = generateRuntimeScript(dictionary, {
    version: PLUGIN_VERSION,
    targetType: 'antigravity-app',
  });
  const runtimeBuf = Buffer.from(runtimeJs, 'utf8');

  // 1. Find renderer HTML files inside app.asar (exclude node_modules)
  const htmlFiles = allFiles.filter(
    ({ path: p, entry }) =>
      !entry.unpacked &&
      p.toLowerCase().endsWith('.html') &&
      !p.startsWith('node_modules/') &&
      !p.includes('/node_modules/')
  );

  const patchedHtmlFiles = [];
  const patchedPreloadFiles = [];
  const runtimeDirsWritten = new Set();

  for (const { path: htmlPath } of htmlFiles) {
    const htmlBuf = readAsarFile(sourceAsar, htmlPath, parsed);
    const htmlStr = htmlBuf.toString('utf8');
    const dir = path.posix.dirname(htmlPath);
    const runtimeEntryPath = dir === '.' ? RUNTIME_FILENAME : `${dir}/${RUNTIME_FILENAME}`;

    if (!runtimeDirsWritten.has(runtimeEntryPath)) {
      replacements.set(runtimeEntryPath, runtimeBuf);
      runtimeDirsWritten.add(runtimeEntryPath);
    }

    const patchedHtml = injectScriptIntoHtml(htmlStr, `./${RUNTIME_FILENAME}`);
    replacements.set(htmlPath, Buffer.from(patchedHtml, 'utf8'));
    patchedHtmlFiles.push(htmlPath);
  }

  // 1b. Inline runtime into primary Electron renderer preload script
  // (Antigravity 2.0 serves web UI externally and runs dist/preload.js in a sandboxed preload where relative require() is blocked)
  const preloadCandidates = ['dist/preload.js', 'preload.js', 'out/preload.js', 'build/preload.js'];
  for (const preloadPath of preloadCandidates) {
    const entry = getAsarEntry(parsed.header, preloadPath);
    if (!entry || entry.files || entry.unpacked) continue;
    const preloadBuf = readAsarFile(sourceAsar, preloadPath, parsed);
    const preloadStr = preloadBuf.toString('utf8');

    const patchedPreload = injectInlineIntoPreload(preloadStr, runtimeJs);
    replacements.set(preloadPath, Buffer.from(patchedPreload, 'utf8'));
    patchedPreloadFiles.push(preloadPath);
  }

  // 2. Patch native Electron menu labels in main-process JS files (safe exact label:"..." match)
  const patchedMenuFiles = [];
  let totalMenuReplacements = 0;

  const mainJsCandidates = allFiles.filter(({ path: p, entry }) => {
    if (entry.unpacked || entry.size > 4 * 1024 * 1024) return false;
    if (p.startsWith('node_modules/') || p.includes('/node_modules/')) return false;
    const lower = p.toLowerCase();
    if (!/\.(c?m?js)$/.test(lower)) return false;
    return /(^|\/)(main|index|menu|tray|electron|app)[^/]*\.c?m?js$/i.test(lower);
  });

  const menuDict = { ...dictionary.exact, ...dictionary.menus };
  for (const { path: jsPath } of mainJsCandidates) {
    const jsBuf = readAsarFile(sourceAsar, jsPath, parsed);
    const jsText = jsBuf.toString('utf8');
    if (!jsText.includes('label')) continue;
    const { code, replacements: count } = patchMenuLabelsInJs(jsText, menuDict);
    if (count > 0) {
      replacements.set(jsPath, Buffer.from(code, 'utf8'));
      patchedMenuFiles.push({ path: jsPath, count });
      totalMenuReplacements += count;
    }
  }

  // 3. Embed metadata marker inside app.asar so status detection is 100% reliable
  const meta = {
    plugin: 'antigravity-cn',
    version: PLUGIN_VERSION,
    appliedAt: new Date().toISOString(),
    originalSha256: originalHash,
    dictionaryStats: dictionary.stats,
    patchedHtmlFiles,
    patchedPreloadFiles,
    patchedMenuFiles,
    totalMenuReplacements,
  };
  replacements.set(META_ENTRY_NAME, Buffer.from(JSON.stringify(meta, null, 2), 'utf8'));

  // 4. Repack to staging file and verify archive integrity before touching live app.asar
  repackAsarWithPatches(sourceAsar, stagedPath, replacements);

  // Verify the newly staged ASAR parses cleanly and contains our metadata
  const verified = readAsarHeader(stagedPath);
  if (!getAsarEntry(verified.header, META_ENTRY_NAME)) {
    throw new Error('校验失败：生成的汉化 app.asar 缺少元数据标记');
  }

  saveManifest(dataDir, target.id, {
    id: target.id,
    type: target.type,
    rootPath: target.rootPath,
    targetFile: asarPath,
    backupPath,
    originalSha256: originalHash,
    appliedAt: meta.appliedAt,
  });

  const injectedEntryCount = patchedHtmlFiles.length + patchedPreloadFiles.length;

  // 5. Try replacing live app.asar immediately; fallback to safe deferred script if locked
  try {
    fs.renameSync(stagedPath, asarPath);
    return {
      ok: true,
      status: 'localized',
      targetId: target.id,
      type: target.type,
      rootPath: target.rootPath,
      backupPath,
      originalSha256: originalHash,
      patchedHtmlCount: patchedHtmlFiles.length,
      patchedPreloadCount: patchedPreloadFiles.length,
      menuReplacements: totalMenuReplacements,
      dictionaryCount: dictionary.stats.totalExact,
      needsRestart: true,
      message: `汉化成功！已自动备份原版至 ${backupPath}，覆盖 ${injectedEntryCount} 个界面入口与 ${totalMenuReplacements} 处原生菜单项。请重启 Antigravity 生效。`,
    };
  } catch (err) {
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
      const helper = createDeferredHelper({
        dataDir,
        action: 'apply',
        targetFile: asarPath,
        backupPath,
        stagedPath,
        executableHint: guessExecutablePath(target.rootPath),
      });
      return {
        ok: true,
        status: 'pending_apply',
        targetId: target.id,
        type: target.type,
        rootPath: target.rootPath,
        backupPath,
        stagedPath,
        deferredScript: helper.scriptPath,
        deferredCommand: helper.command,
        patchedHtmlCount: patchedHtmlFiles.length,
        patchedPreloadCount: patchedPreloadFiles.length,
        menuReplacements: totalMenuReplacements,
        dictionaryCount: dictionary.stats.totalExact,
        needsRestart: true,
        message: `汉化包已生成并暂存（因 Antigravity 正在运行并占用 app.asar）。请运行脚本完成替换并重启：${helper.scriptPath}`,
      };
    }
    // Clean up staged file on unexpected error
    try {
      if (fs.existsSync(stagedPath)) fs.unlinkSync(stagedPath);
    } catch {}
    throw err;
  }
}

/**
 * Revert localization on an Antigravity 2.0 Electron `app.asar` installation.
 */
function revertElectronApp(target, { dataDir }) {
  const asarPath = target.targetFile;
  const backupPath = target.backupPath;
  const stagedPath = target.stagedPath;

  // Remove any pending staged file first
  if (fs.existsSync(stagedPath)) {
    try {
      fs.unlinkSync(stagedPath);
    } catch {}
  }

  if (!fs.existsSync(backupPath)) {
    if (!target.localized) {
      return {
        ok: true,
        status: 'unlocalized',
        targetId: target.id,
        type: target.type,
        rootPath: target.rootPath,
        message: '该程序当前已是原版（未汉化状态），无需还原。',
      };
    }
    throw new Error(`未找到原版备份文件 ${backupPath}，无法自动还原。`);
  }

  // Verify backup integrity against saved manifest if available
  const manifest = readManifest(dataDir, target.id);
  const backupHash = sha256File(backupPath);
  if (manifest?.originalSha256 && manifest.originalSha256 !== backupHash) {
    throw new Error('备份文件 SHA-256 校验不一致，已中止还原以保护原文件。');
  }

  try {
    fs.copyFileSync(backupPath, asarPath);
    // Verify restored archive header parses cleanly
    readAsarHeader(asarPath);
    fs.unlinkSync(backupPath);
    removeManifest(dataDir, target.id);
    return {
      ok: true,
      status: 'unlocalized',
      targetId: target.id,
      type: target.type,
      rootPath: target.rootPath,
      restoredSha256: backupHash,
      needsRestart: true,
      message: '已成功取消汉化并无损还原为原版 app.asar！请重启 Antigravity 生效。',
    };
  } catch (err) {
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
      const helper = createDeferredHelper({
        dataDir,
        action: 'revert',
        targetFile: asarPath,
        backupPath,
        stagedPath,
        executableHint: guessExecutablePath(target.rootPath),
      });
      return {
        ok: true,
        status: 'pending_revert',
        targetId: target.id,
        type: target.type,
        rootPath: target.rootPath,
        backupPath,
        deferredScript: helper.scriptPath,
        deferredCommand: helper.command,
        needsRestart: true,
        message: `检测到 Antigravity 正在运行并占用 app.asar。请运行脚本完成无损还原并重启：${helper.scriptPath}`,
      };
    }
    throw err;
  }
}

/**
 * Apply localization to an Antigravity IDE (VS Code-based) installation.
 */
function applyToIde(target, { dictDir, dataDir }) {
  const dictionary = loadDictionary({ dictDir, dataDir });
  const wbPath = target.targetFile;
  const wbDir = path.dirname(wbPath);
  const wbBackupPath = target.backupPath;
  const runtimePath = path.join(wbDir, RUNTIME_FILENAME);
  const productJsonPath = target.productJsonPath;
  const productBackupPath = `${productJsonPath}${BACKUP_SUFFIX}`;

  // 1. Preserve pristine workbench.html backup
  let sourceHtml;
  if (target.localized && fs.existsSync(wbBackupPath)) {
    sourceHtml = fs.readFileSync(wbBackupPath, 'utf8');
  } else {
    fs.copyFileSync(wbPath, wbBackupPath);
    sourceHtml = fs.readFileSync(wbBackupPath, 'utf8');
  }
  const originalWbHash = sha256File(wbBackupPath);

  // 2. Write runtime JS script alongside workbench.html
  const runtimeJs = generateRuntimeScript(dictionary, {
    version: PLUGIN_VERSION,
    targetType: 'antigravity-ide',
  });
  fs.writeFileSync(runtimePath, runtimeJs, 'utf8');

  // 3. Inject script tag into workbench.html
  const patchedHtml = injectScriptIntoHtml(sourceHtml, `./${RUNTIME_FILENAME}`);
  fs.writeFileSync(wbPath, patchedHtml, 'utf8');

  // 4. Update product.json checksum if present (prevents "installation appears to be corrupt" banner)
  let updatedChecksum = false;
  if (fs.existsSync(productJsonPath)) {
    const srcProductPath = fs.existsSync(productBackupPath) ? productBackupPath : productJsonPath;
    if (!fs.existsSync(productBackupPath)) {
      fs.copyFileSync(productJsonPath, productBackupPath);
    }
    try {
      const product = JSON.parse(fs.readFileSync(srcProductPath, 'utf8'));
      const checksumKey = target.workbenchRelPath.replace(/^out\//, '').replace(/\\/g, '/');
      if (product.checksums && Object.prototype.hasOwnProperty.call(product.checksums, checksumKey)) {
        product.checksums[checksumKey] = computeVscodeChecksum(wbPath, product.checksums[checksumKey]);
        fs.writeFileSync(productJsonPath, JSON.stringify(product, null, '\t') + '\n', 'utf8');
        updatedChecksum = true;
      }
    } catch {
      // Non-fatal if product.json has no checksums
    }
  }

  saveManifest(dataDir, target.id, {
    id: target.id,
    type: target.type,
    rootPath: target.rootPath,
    targetFile: wbPath,
    backupPath: wbBackupPath,
    runtimePath,
    productJsonPath,
    productBackupPath,
    originalSha256: originalWbHash,
    appliedAt: new Date().toISOString(),
  });

  return {
    ok: true,
    status: 'localized',
    targetId: target.id,
    type: target.type,
    rootPath: target.rootPath,
    backupPath: wbBackupPath,
    originalSha256: originalWbHash,
    updatedChecksum,
    dictionaryCount: dictionary.stats.totalExact,
    needsRestart: true,
    message: `Antigravity IDE 汉化成功！已备份原版 workbench.html${updatedChecksum ? ' 并同步更新校验值' : ''}。请重启 IDE 生效。`,
  };
}

/**
 * Revert localization on an Antigravity IDE (VS Code-based) installation.
 */
function revertIde(target, { dataDir }) {
  const wbPath = target.targetFile;
  const wbDir = path.dirname(wbPath);
  const wbBackupPath = target.backupPath;
  const runtimePath = path.join(wbDir, RUNTIME_FILENAME);
  const productJsonPath = target.productJsonPath;
  const productBackupPath = `${productJsonPath}${BACKUP_SUFFIX}`;

  if (fs.existsSync(wbBackupPath)) {
    fs.copyFileSync(wbBackupPath, wbPath);
    fs.unlinkSync(wbBackupPath);
  } else if (fs.existsSync(wbPath)) {
    // Fallback: strip injection tags cleanly if backup was manually deleted
    const current = fs.readFileSync(wbPath, 'utf8');
    fs.writeFileSync(wbPath, removeInjectedScriptFromHtml(current), 'utf8');
  }

  if (fs.existsSync(runtimePath)) {
    fs.unlinkSync(runtimePath);
  }

  if (fs.existsSync(productBackupPath)) {
    fs.copyFileSync(productBackupPath, productJsonPath);
    fs.unlinkSync(productBackupPath);
  }

  removeManifest(dataDir, target.id);

  return {
    ok: true,
    status: 'unlocalized',
    targetId: target.id,
    type: target.type,
    rootPath: target.rootPath,
    needsRestart: true,
    message: '已成功取消 Antigravity IDE 汉化并无损还原原版文件！请重启 IDE 生效。',
  };
}

/**
 * Public API: Apply localization to a resolved installation or path.
 */
export function applyLocalization(targetOrPath, options = {}) {
  const target = typeof targetOrPath === 'string' ? inspectInstallation(targetOrPath) : targetOrPath;
  if (!target) {
    throw new Error(`无法识别有效的 Antigravity 安装目录: ${targetOrPath}`);
  }
  const dataDir = options.dataDir || path.join(process.cwd(), '.agcn-data');
  if (target.type === 'antigravity-app') {
    return applyToElectronApp(target, { ...options, dataDir });
  }
  if (target.type === 'antigravity-ide') {
    return applyToIde(target, { ...options, dataDir });
  }
  throw new Error(`不支持的目标类型: ${target.type}`);
}

/**
 * Public API: Revert localization (取消汉化) on a resolved installation or path.
 */
export function revertLocalization(targetOrPath, options = {}) {
  const target = typeof targetOrPath === 'string' ? inspectInstallation(targetOrPath) : targetOrPath;
  if (!target) {
    throw new Error(`无法识别有效的 Antigravity 安装目录: ${targetOrPath}`);
  }
  const dataDir = options.dataDir || path.join(process.cwd(), '.agcn-data');
  if (target.type === 'antigravity-app') {
    return revertElectronApp(target, { ...options, dataDir });
  }
  if (target.type === 'antigravity-ide') {
    return revertIde(target, { ...options, dataDir });
  }
  throw new Error(`不支持的目标类型: ${target.type}`);
}
