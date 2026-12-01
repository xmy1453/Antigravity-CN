import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

import {
  createAsarFromFiles,
  readAsarHeader,
  readAsarFile,
  sha256File,
  getAsarEntry,
} from '../src/core/asar.mjs';
import { inspectInstallation } from '../src/core/detector.mjs';
import { applyLocalization, revertLocalization } from '../src/core/patcher.mjs';
import { saveCustomDictionary, loadDictionary } from '../src/core/dictionary.mjs';
import { parseDictionaryInput, importDictionary, exportDictionary } from '../src/core/dict-io.mjs';
import { getAiChineseRuleStatus, setAiChineseRule } from '../src/core/rule-manager.mjs';

function mkTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Antigravity 2.0 (app.asar): full apply, custom dict re-apply, and lossless byte-for-byte revert', () => {
  const tmp = mkTempDir('agcn-app-test-');
  const dataDir = path.join(tmp, 'data');
  const appRoot = path.join(tmp, 'Antigravity');
  const resourcesDir = path.join(appRoot, 'resources');
  const asarPath = path.join(resourcesDir, 'app.asar');
  const binaryPayload = crypto.randomBytes(64 * 1024);

  try {
    createAsarFromFiles(
      {
        'package.json': JSON.stringify({ name: 'antigravity', productName: 'Antigravity', version: '2.36.0' }),
        'dist/index.html': '<!doctype html><html><head><title>Antigravity</title></head><body><div id="root"></div></body></html>',
        'dist/main.js': `const menu = [{ label: "Settings" }, { label: 'Check for Updates...' }, { label: "Quit Antigravity" }];`,
        'assets/icon.bin': binaryPayload,
      },
      asarPath
    );

    const originalSha = sha256File(asarPath);

    // 1. Inspect before localization
    const before = inspectInstallation(appRoot);
    assert.equal(before.type, 'antigravity-app');
    assert.equal(before.version, '2.36.0');
    assert.equal(before.localized, false);
    assert.equal(before.hasBackup, false);

    // 2. Apply localization
    const applyRes = applyLocalization(before, { dataDir });
    assert.equal(applyRes.ok, true);
    assert.equal(applyRes.status, 'localized');
    assert.equal(applyRes.patchedHtmlCount, 1);
    assert.equal(applyRes.menuReplacements, 3);
    assert.equal(fs.existsSync(before.backupPath), true);

    // Verify patched contents inside app.asar
    const patchedHeader = readAsarHeader(asarPath);
    assert.ok(getAsarEntry(patchedHeader.header, 'ag-cn-meta.json'));
    assert.ok(getAsarEntry(patchedHeader.header, 'dist/ag-cn-i18n.js'));

    const patchedHtml = readAsarFile(asarPath, 'dist/index.html', patchedHeader).toString('utf8');
    assert.match(patchedHtml, /<script src="\.\/ag-cn-i18n\.js"><\/script>/);

    const patchedMain = readAsarFile(asarPath, 'dist/main.js', patchedHeader).toString('utf8');
    assert.match(patchedMain, /label: "设置"/);
    assert.match(patchedMain, /label: '检查更新\.\.\.'/);
    assert.match(patchedMain, /label: "退出 Antigravity"/);

    // Untouched binary asset must remain byte-for-byte identical
    const extractedBin = readAsarFile(asarPath, 'assets/icon.bin', patchedHeader);
    assert.equal(Buffer.compare(extractedBin, binaryPayload), 0);

    // 3. Add custom dictionary entry and re-apply (must patch cleanly from pristine backup without duplicate script tags!)
    saveCustomDictionary({ 'Custom Feature': '自定义特性' }, { dataDir });
    const dict = loadDictionary({ dataDir });
    assert.equal(dict.exact['Custom Feature'], '自定义特性');

    const mid = inspectInstallation(appRoot);
    assert.equal(mid.localized, true);
    assert.equal(mid.hasBackup, true);

    const reapplyRes = applyLocalization(mid, { dataDir });
    assert.equal(reapplyRes.ok, true);
    const reHtml = readAsarFile(asarPath, 'dist/index.html').toString('utf8');
    assert.equal((reHtml.match(/ag-cn-i18n\.js/g) || []).length, 1);
    const reRuntime = readAsarFile(asarPath, 'dist/ag-cn-i18n.js').toString('utf8');
    assert.ok(reRuntime.includes('自定义特性'));

    // 4. Revert localization (取消汉化) -> must match original SHA-256 byte-for-byte!
    const revertRes = revertLocalization(inspectInstallation(appRoot), { dataDir });
    assert.equal(revertRes.ok, true);
    assert.equal(revertRes.status, 'unlocalized');
    assert.equal(sha256File(asarPath), originalSha);
    assert.equal(fs.existsSync(before.backupPath), false);

    const after = inspectInstallation(appRoot);
    assert.equal(after.localized, false);
    assert.equal(after.hasBackup, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Antigravity 2.37+ (preload-based app.asar without HTML): injects dist/preload.js & localizes dist/menu.js and reverts cleanly', async () => {
  const tmp = mkTempDir('agcn-preload-test-');
  const dataDir = path.join(tmp, 'data');
  const appRoot = path.join(tmp, 'Antigravity237');
  const asarPath = path.join(appRoot, 'resources', 'app.asar');

  try {
    createAsarFromFiles(
      {
        'package.json': JSON.stringify({ name: 'antigravity', productName: 'Antigravity', version: '2.37.0' }),
        'dist/preload.js': '"use strict";\nObject.defineProperty(exports, "__esModule", { value: true });\n',
        'dist/menu.js': "const items = [{ label: 'New Window' }, { label: 'Docs' }, { label: 'Connect to WSL' }];",
      },
      asarPath
    );

    const originalSha = sha256File(asarPath);
    const applyRes = applyLocalization(appRoot, { dataDir });
    assert.equal(applyRes.ok, true);
    assert.equal(applyRes.patchedHtmlCount, 0);
    assert.equal(applyRes.patchedPreloadCount, 1);
    assert.equal(applyRes.menuReplacements, 3);

    const h = readAsarHeader(asarPath);
    const preload = readAsarFile(asarPath, 'dist/preload.js', h).toString('utf8');
    // Must inline runtime directly — sandboxed Electron preloads cannot require('./ag-cn-i18n.js')
    assert.ok(!preload.includes("require('./ag-cn-i18n.js')"), 'must not use relative require in sandboxed preload');
    assert.match(preload, /ANTIGRAVITY_CN_RUNTIME/);
    assert.match(preload, /__ANTIGRAVITY_CN__/);

    // Execute the patched preload inside a strict vm context mimicking Electron sandbox:true
    const vm = await import('node:vm');
    const samples = [
      { raw: 'New Conversation', expected: '新建对话' },
      { raw: 'Models & Usage', expected: '模型与用量' },
      { raw: 'Plan', expected: '订阅方案' },
      { raw: 'Your plan: Google AI Pro', expected: '当前套餐：Google AI Pro' },
      { raw: 'Upgrade to AI Ultra', expected: '升级到 AI Ultra' },
      {
        raw: 'Plans the work, makes design decisions, and reviews the result. Pick a top-tier model. You can also pick one per conversation from the Orchestrator row in the model menu.',
        expected: '负责规划任务、制定设计决策并审查最终结果。建议选择顶级推理模型，您也可以在模型菜单的“编排器”一栏中为单个对话单独指定。',
      },
      {
        raw: 'You have used some of your weekly limit, it will fully refresh in 6 days, 22 hours.',
        expected: '您已使用部分每周配额，将在 6 天 22 小时 后完全重置。',
      },
      {
        raw: 'You have used some of your 5-hour limit, it will fully refresh in 3 hours, 55 minutes.',
        expected: '您已使用部分 5 小时配额，将在 3 小时 55 分钟 后完全重置。',
      },
      { raw: 'Interface Layout', expected: '界面布局' },
      { raw: 'Software Engineering', expected: '软件工程模式' },
      { raw: 'Prevent sleep', expected: '防止电脑休眠' },
      { raw: 'Open Conversation Picker', expected: '打开对话选择器' },
      { raw: 'Enable notifications for agent', expected: '启用智能体通知' },
      { raw: 'Browser actuation rules', expected: '浏览器操作规则' },
      { raw: 'Give Feedback', expected: '提交反馈' },
      { raw: 'Enable telemetry', expected: '启用遥测数据' },
      { raw: 'By using this app, you agree to its ', expected: '使用本应用即表示您同意其 ' },
      { raw: 'Group By', expected: '分组方式' },
      { raw: 'Sort Conversations', expected: '对话排序' },
      { raw: 'Mark All as Read', expected: '全部标为已读' },
    ];
    const nodes = samples.map((s) => ({
      nodeType: 3,
      nodeValue: s.raw,
      parentElement: { nodeType: 1, tagName: 'SPAN' },
    }));
    const fakeDoc = {
      readyState: 'complete',
      documentElement: { nodeType: 1, tagName: 'HTML', hasAttribute: () => false },
      body: { nodeType: 1, tagName: 'BODY', hasAttribute: () => false },
      addEventListener() {},
      createTreeWalker() {
        let i = 0;
        return {
          nextNode() {
            return i < nodes.length ? nodes[i++] : null;
          },
        };
      },
    };
    const sandboxWin = { addEventListener() {} };
    vm.runInNewContext(preload, {
      exports: {},
      window: sandboxWin,
      document: fakeDoc,
      NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
      setTimeout: () => 0,
      require: (id) => {
        throw new Error(`Sandboxed preload cannot require: ${id}`);
      },
    });
    for (let i = 0; i < samples.length; i++) {
      assert.equal(nodes[i].nodeValue, samples[i].expected);
    }
    assert.equal(sandboxWin.__ANTIGRAVITY_CN__.isEnabled(), true);

    const menu = readAsarFile(asarPath, 'dist/menu.js', h).toString('utf8');
    assert.match(menu, /label: '新建窗口'/);
    assert.match(menu, /label: '文档'/);
    assert.match(menu, /label: '连接到 WSL'/);

    const revertRes = revertLocalization(appRoot, { dataDir });
    assert.equal(revertRes.ok, true);
    assert.equal(sha256File(asarPath), originalSha);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Antigravity IDE (VS Code workbench): apply with checksum update and lossless revert', () => {
  const tmp = mkTempDir('agcn-ide-test-');
  const dataDir = path.join(tmp, 'data');
  const ideRoot = path.join(tmp, 'Antigravity IDE');
  const appDir = path.join(ideRoot, 'resources', 'app');
  const wbDir = path.join(appDir, 'out', 'vs', 'code', 'electron-sandbox', 'workbench');
  const wbPath = path.join(wbDir, 'workbench.html');
  const productPath = path.join(appDir, 'product.json');

  try {
    fs.mkdirSync(wbDir, { recursive: true });
    const origWbHtml = '<!DOCTYPE html><html><body><script src="./workbench.js"></script></body></html>';
    fs.writeFileSync(wbPath, origWbHtml, 'utf8');

    const origChecksum = crypto.createHash('sha256').update(origWbHtml).digest('base64').replace(/=+$/, '');
    const origProduct = JSON.stringify(
      {
        nameLong: 'Antigravity IDE',
        version: '1.99.0',
        checksums: {
          'vs/code/electron-sandbox/workbench/workbench.html': origChecksum,
        },
      },
      null,
      '\t'
    );
    fs.writeFileSync(productPath, origProduct, 'utf8');
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ version: '1.99.0' }), 'utf8');

    const origWbSha = sha256File(wbPath);
    const origProdSha = sha256File(productPath);

    // Detect
    const target = inspectInstallation(ideRoot);
    assert.equal(target.type, 'antigravity-ide');
    assert.equal(target.localized, false);

    // Apply
    const applyRes = applyLocalization(target, { dataDir });
    assert.equal(applyRes.ok, true);
    assert.equal(applyRes.updatedChecksum, true);
    assert.equal(fs.existsSync(path.join(wbDir, 'ag-cn-i18n.js')), true);

    const updatedProduct = JSON.parse(fs.readFileSync(productPath, 'utf8'));
    const expectedNewChecksum = crypto
      .createHash('sha256')
      .update(fs.readFileSync(wbPath))
      .digest('base64')
      .replace(/=+$/, '');
    assert.equal(
      updatedProduct.checksums['vs/code/electron-sandbox/workbench/workbench.html'],
      expectedNewChecksum
    );

    assert.equal(inspectInstallation(ideRoot).localized, true);

    // Revert
    const revertRes = revertLocalization(inspectInstallation(ideRoot), { dataDir });
    assert.equal(revertRes.ok, true);
    assert.equal(sha256File(wbPath), origWbSha);
    assert.equal(sha256File(productPath), origProdSha);
    assert.equal(fs.existsSync(path.join(wbDir, 'ag-cn-i18n.js')), false);
    assert.equal(inspectInstallation(ideRoot).localized, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AI Chinese reply rule toggle creates and removes rules/AGENTS.md cleanly', () => {
  const tmp = mkTempDir('agcn-rule-test-');
  try {
    assert.equal(getAiChineseRuleStatus(tmp).enabled, false);
    setAiChineseRule(tmp, true);
    assert.equal(getAiChineseRuleStatus(tmp).enabled, true);
    assert.equal(fs.existsSync(path.join(tmp, 'rules', 'AGENTS.md')), true);

    setAiChineseRule(tmp, false);
    assert.equal(getAiChineseRuleStatus(tmp).enabled, false);
    assert.equal(fs.existsSync(path.join(tmp, 'rules', 'AGENTS.md')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Bundled MCP server (dist/server.mjs) serves SEP-1865 MCP App tools and ui:// HTML resource', async () => {
  const serverPath = path.resolve('dist/server.mjs');
  assert.equal(fs.existsSync(serverPath), true, 'dist/server.mjs must be built before running tests');

  const tmpData = mkTempDir('agcn-mcp-data-');
  const child = spawn(process.execPath, [serverPath, `--plugin-root=${process.cwd()}`, `--data-dir=${tmpData}`], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const responses = new Map();
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && responses.has(msg.id)) {
          responses.get(msg.id)(msg);
          responses.delete(msg.id);
        }
      } catch {}
    }
  });

  const rpc = (id, method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 5000);
      responses.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  try {
    const initRes = await rpc(1, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' },
    });
    assert.equal(initRes.result.serverInfo.name, 'antigravity-cn');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const toolsRes = await rpc(2, 'tools/list');
    const tools = toolsRes.result.tools;
    const panelTool = tools.find((t) => t.name === 'open_cn_panel');
    assert.ok(panelTool, 'open_cn_panel tool should exist');
    assert.equal(panelTool._meta?.ui?.resourceUri, 'ui://antigravity-cn/panel.html');
    assert.equal(panelTool._meta?.['com.google.antigravity/ui']?.entrypoints?.length, 2);

    const appOnlyTool = tools.find((t) => t.name === 'update_custom_dictionary');
    assert.deepEqual(appOnlyTool._meta?.ui?.visibility, ['app']);

    const resList = await rpc(3, 'resources/list');
    const uiRes = resList.result.resources.find((r) => r.uri === 'ui://antigravity-cn/panel.html');
    assert.ok(uiRes, 'ui://antigravity-cn/panel.html resource should be listed');
    assert.equal(uiRes.mimeType, 'text/html;profile=mcp-app');

    const readRes = await rpc(4, 'resources/read', { uri: 'ui://antigravity-cn/panel.html' });
    const html = readRes.result.contents[0].text;
    assert.ok(html.includes('Antigravity 一键汉化'));
    assert.ok(html.length > 5000 && html.length < 10 * 1024 * 1024);

    // Calling open_cn_panel with empty {} must succeed (required for entrypoints!)
    const callRes = await rpc(5, 'tools/call', { name: 'open_cn_panel', arguments: {} });
    assert.ok(!callRes.result.isError);
    assert.ok(callRes.result.structuredContent);
    assert.ok(callRes.result.structuredContent.dictionary.stats.totalExact > 950);

    // Dedicated open_dict_panel entrypoint opens dictionary tab
    const dictPanelRes = await rpc(6, 'tools/call', { name: 'open_dict_panel', arguments: {} });
    assert.ok(!dictPanelRes.result.isError);
    assert.equal(dictPanelRes.result.structuredContent.initialTab, 'dictionary');

    // Auto-detect import & export via MCP tools
    const impRes = await rpc(7, 'tools/call', {
      name: 'import_dictionary',
      arguments: { content: 'Alpha Action -> 阿尔法操作\nBeta Setting：贝塔设置' },
    });
    assert.ok(!impRes.result.isError);
    assert.equal(impRes.result.structuredContent.importResult.count, 2);

    const expRes = await rpc(8, 'tools/call', {
      name: 'export_dictionary',
      arguments: { scope: 'custom', format: 'json' },
    });
    assert.ok(!expRes.result.isError);
    const exportedJson = JSON.parse(expRes.result.structuredContent.exportResult.content);
    assert.equal(exportedJson['Alpha Action'], '阿尔法操作');
    assert.equal(exportedJson['Beta Setting'], '贝塔设置');
  } finally {
    child.kill();
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});

test('Standalone dictionary auto-detect parser & file import/export support all formats', () => {
  const tmp = mkTempDir('agcn-dict-io-');
  const dataDir = path.join(tmp, 'data');

  try {
    // 1. JSONC with trailing comma
    const pJsonc = parseDictionaryInput('{ "Foo": "福", "Bar": "巴", }');
    assert.equal(pJsonc.format, 'json-map');
    assert.equal(pJsonc.entries.Foo, '福');

    // 2. JSON array
    const pArr = parseDictionaryInput('[{"en": "Save", "zh": "保存"}, ["Quit", "退出"]]');
    assert.equal(pArr.format, 'json-array');
    assert.equal(pArr.entries.Save, '保存');
    assert.equal(pArr.entries.Quit, '退出');

    // 3. CSV with header
    const pCsv = parseDictionaryInput('en,zh\n"Hello, World","你好，世界"\nSettings,设置');
    assert.equal(pCsv.format, 'csv');
    assert.equal(pCsv.entries['Hello, World'], '你好，世界');
    assert.equal(pCsv.entries.Settings, '设置');

    // 4. Mixed delimited text + Markdown alternating bilingual pairs
    const mixed = `
**Submit Prompt**
提交提示词
*Enter always submits.*
*回车键始终提交。*
Terminal: Select All：终端：全选
Copy Project Name -> 复制项目名称
`;
    const pMixed = parseDictionaryInput(mixed);
    assert.equal(pMixed.count, 4);
    assert.equal(pMixed.entries['Submit Prompt'], '提交提示词');
    assert.equal(pMixed.entries['Enter always submits.'], '回车键始终提交。');
    assert.equal(pMixed.entries['Terminal: Select All'], '终端：全选');
    assert.equal(pMixed.entries['Copy Project Name'], '复制项目名称');

    // 5. File export -> package JSON -> file re-import round-trip
    const importRes = importDictionary({ content: mixed, dataDir });
    assert.equal(importRes.totalCustom, 4);

    const exportFile = path.join(tmp, 'exported-pack.json');
    const exp = exportDictionary({ scope: 'custom', format: 'package', filePath: exportFile, dataDir });
    assert.equal(exp.count, 4);
    assert.equal(fs.existsSync(exportFile), true);

    const dataDir2 = path.join(tmp, 'data2');
    const reImp = importDictionary({ filePath: exportFile, dataDir: dataDir2 });
    assert.equal(reImp.format, 'antigravity-cn-package');
    assert.equal(reImp.count, 4);
    assert.equal(loadDictionary({ dataDir: dataDir2 }).custom['Terminal: Select All'], '终端：全选');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
