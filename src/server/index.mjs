import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import {
  detectInstallations,
  inspectInstallation,
  addCustomPath,
  removeCustomPath,
} from '../core/detector.mjs';
import { applyLocalization, revertLocalization } from '../core/patcher.mjs';
import { loadDictionary, saveCustomDictionary } from '../core/dictionary.mjs';
import { parseDictionaryInput, importDictionary, exportDictionary } from '../core/dict-io.mjs';
import { getAiChineseRuleStatus, setAiChineseRule } from '../core/rule-manager.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://antigravity-cn/panel.html';

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=')) opts.dataDir = arg.slice('--data-dir='.length);
    else if (arg === '--data-dir' && argv[i + 1]) opts.dataDir = argv[++i];
    else if (arg.startsWith('--plugin-root=')) opts.pluginRoot = arg.slice('--plugin-root='.length);
    else if (arg === '--plugin-root' && argv[i + 1]) opts.pluginRoot = argv[++i];
  }
  return opts;
}

const cliOpts = parseCliArgs(process.argv.slice(2));

function inferPluginRoot() {
  const candidates = [
    cliOpts.pluginRoot,
    process.env.AGCN_PLUGIN_ROOT,
    path.resolve(__dirname, '..'),
    path.resolve(__dirname, '../..'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'plugin.json')) || fs.existsSync(path.join(dir, 'dict'))) {
      return path.resolve(dir);
    }
  }
  return path.resolve(__dirname, '..');
}

const PLUGIN_ROOT = inferPluginRoot();
const DATA_DIR = path.resolve(
  cliOpts.dataDir || process.env.AGCN_DATA_DIR || path.join(os.homedir(), '.antigravity-cn-data')
);
const DICT_DIR = path.join(PLUGIN_ROOT, 'dict');

fs.mkdirSync(DATA_DIR, { recursive: true });

function readPanelHtml() {
  const candidates = [
    process.env.AGCN_APP_HTML,
    path.join(PLUGIN_ROOT, 'dist', 'app.html'),
    path.resolve(__dirname, '../../dist/app.html'),
    path.resolve(__dirname, 'app.html'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf8');
    }
  }
  return `<!DOCTYPE html><html lang="zh-CN"><body><h3>未找到打包后的面板文件 dist/app.html，请先运行 npm run build。</h3></body></html>`;
}

function buildSnapshot(extra = {}) {
  const installations = detectInstallations({ dataDir: DATA_DIR });
  const dict = loadDictionary({ dictDir: DICT_DIR, dataDir: DATA_DIR });
  const aiRule = getAiChineseRuleStatus(PLUGIN_ROOT);

  return {
    platform: process.platform,
    pluginRoot: PLUGIN_ROOT,
    dataDir: DATA_DIR,
    installations,
    aiRule,
    dictionary: {
      categories: dict.categories,
      stats: dict.stats,
      custom: dict.custom,
    },
    ...extra,
  };
}

function summarizeSnapshotText(snap) {
  const lines = [];
  if (snap.installations.length === 0) {
    lines.push('未自动检测到 Antigravity 安装目录，可在面板中手动添加安装路径。');
  } else {
    lines.push(`共检测到 ${snap.installations.length} 个 Antigravity 程序：`);
    for (const item of snap.installations) {
      const statusText =
        item.status === 'localized'
          ? '已汉化'
          : item.status === 'pending_apply'
            ? '待重启生效'
            : '未汉化';
      lines.push(
        `- [${item.typeLabel}] ${item.productName} v${item.version} | 状态: ${statusText} | 备份: ${item.hasBackup ? '有' : '无'} | 路径: ${item.rootPath}`
      );
    }
  }
  lines.push(
    `词典词条: ${snap.dictionary.stats.totalExact} 条精确词条 + ${snap.dictionary.stats.totalPatterns} 条动态句式（含 ${snap.dictionary.stats.totalCustom} 条自定义词条）`
  );
  lines.push(`AI 默认中文回复规则: ${snap.aiRule.enabled ? '已开启' : '未开启'}`);
  return lines.join('\n');
}

function resolveTargets(targetId, targetPath, all) {
  if (targetPath) {
    const inspected = inspectInstallation(targetPath);
    if (!inspected) {
      throw new Error(`未能在路径 ${targetPath} 找到 Antigravity 2.0 或 Antigravity IDE`);
    }
    return [inspected];
  }
  const detected = detectInstallations({ dataDir: DATA_DIR });
  if (targetId) {
    const match = detected.find((d) => d.id === targetId);
    if (!match) throw new Error(`未找到 ID 为 ${targetId} 的安装实例，请重新扫描。`);
    return [match];
  }
  if (all || detected.length === 1) {
    if (detected.length === 0) {
      throw new Error('未自动检测到任何 Antigravity 安装目录，请先提供 targetPath 或在面板中添加自定义路径。');
    }
    return detected;
  }
  if (detected.length === 0) {
    throw new Error('未自动检测到任何 Antigravity 安装目录，请先提供 targetPath。');
  }
  return detected;
}

export function createServer() {
  const server = new McpServer(
    { name: 'antigravity-cn', version: '1.1.0' },
    { capabilities: { resources: {}, tools: {} } }
  );

  // 1. Register MCP App UI resource
  server.registerResource(
    'antigravity-cn-panel',
    APP_URI,
    {
      title: 'Antigravity 一键汉化控制台',
      description: 'Antigravity 2.0 与 Antigravity IDE 一键汉化、取消汉化与独立词典管理交互面板',
      mimeType: 'text/html;profile=mcp-app',
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: readPanelHtml(),
        },
      ],
    })
  );

  // 2. Entrypoint tool: Open main localization panel (accepts {})
  server.registerTool(
    'open_cn_panel',
    {
      title: '打开 Antigravity 汉化面板',
      description:
        '打开 Antigravity 一键汉化交互面板，查看检测到的 Antigravity 2.0 桌面端与 Antigravity IDE 状态、执行一键汉化或取消汉化、开关 AI 中文回复规则。',
      inputSchema: {},
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Antigravity 汉化' },
            { type: 'global', title: 'Antigravity 汉化' },
          ],
        },
      },
    },
    async () => {
      const snapshot = buildSnapshot({ initialTab: 'overview' });
      return {
        content: [{ type: 'text', text: summarizeSnapshotText(snapshot) }],
        structuredContent: snapshot,
      };
    }
  );

  // 2b. Dedicated entrypoint tool: Open standalone Dictionary Manager directly
  server.registerTool(
    'open_dict_panel',
    {
      title: '打开 Antigravity 词典管理',
      description: '直接打开独立词典管理面板，支持一键添加词条、自动识别多种格式批量导入与一键导出词典。',
      inputSchema: {},
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'Antigravity 词典' }],
        },
      },
    },
    async () => {
      const snapshot = buildSnapshot({ initialTab: 'dictionary' });
      return {
        content: [
          {
            type: 'text',
            text: `词典管理面板已打开：当前共 ${snapshot.dictionary.stats.totalExact} 条精确词条（含 ${snapshot.dictionary.stats.totalCustom} 条自定义）与 ${snapshot.dictionary.stats.totalPatterns} 条动态句式。`,
          },
        ],
        structuredContent: snapshot,
      };
    }
  );

  // 3. Detect installations (model + app)
  server.registerTool(
    'detect_installations',
    {
      title: '检测 Antigravity 安装状态',
      description: '扫描本机安装的 Antigravity 2.0 桌面端与 Antigravity IDE，返回版本、路径、汉化状态与备份信息。',
      inputSchema: {
        extraPath: z.string().optional().describe('可选：额外检查的自定义安装路径'),
      },
    },
    async ({ extraPath } = {}) => {
      const installations = detectInstallations({
        dataDir: DATA_DIR,
        extraPaths: extraPath ? [extraPath] : [],
      });
      const snapshot = buildSnapshot();
      snapshot.installations = installations;
      return {
        content: [{ type: 'text', text: summarizeSnapshotText(snapshot) }],
        structuredContent: snapshot,
      };
    }
  );

  // 4. One-click Apply Localization (model + app)
  server.registerTool(
    'apply_localization',
    {
      title: '一键汉化 Antigravity',
      description:
        '自动备份原版文件并对指定的（或全部检测到的）Antigravity 2.0 桌面端 / Antigravity IDE 执行中文本地化。',
      inputSchema: {
        targetId: z.string().optional().describe('指定要汉化的安装实例 ID（省略则处理全部检测到的实例）'),
        targetPath: z.string().optional().describe('指定要汉化的安装目录路径'),
        all: z.boolean().optional().describe('是否对全部检测到的 Antigravity 实例执行汉化'),
        enableAiRule: z.boolean().optional().describe('是否同时开启 AI 默认中文回复规则'),
      },
    },
    async ({ targetId, targetPath, all, enableAiRule } = {}) => {
      try {
        const targets = resolveTargets(targetId, targetPath, all);
        const results = [];
        for (const t of targets) {
          results.push(applyLocalization(t, { dictDir: DICT_DIR, dataDir: DATA_DIR }));
        }
        let ruleResult = null;
        if (typeof enableAiRule === 'boolean') {
          ruleResult = setAiChineseRule(PLUGIN_ROOT, enableAiRule);
        }
        const snapshot = buildSnapshot({ lastAction: { action: 'apply', results, ruleResult } });
        const summary = results.map((r) => r.message).join('\n') + (ruleResult ? `\n${ruleResult.message}` : '');
        return {
          content: [{ type: 'text', text: summary }],
          structuredContent: { ...snapshot, results, ruleResult },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: `汉化失败: ${err.message}` }],
        };
      }
    }
  );

  // 5. One-click Revert / Cancel Localization (model + app)
  server.registerTool(
    'revert_localization',
    {
      title: '取消汉化并还原原版',
      description:
        '一键取消 Antigravity 汉化，从原版无损备份中还原 app.asar / workbench.html / product.json，移除注入脚本。',
      inputSchema: {
        targetId: z.string().optional().describe('指定要取消汉化的安装实例 ID（省略则处理全部实例）'),
        targetPath: z.string().optional().describe('指定要取消汉化的安装目录路径'),
        all: z.boolean().optional().describe('是否对全部检测到的实例取消汉化'),
        disableAiRule: z.boolean().optional().describe('是否同时关闭 AI 默认中文回复规则'),
      },
    },
    async ({ targetId, targetPath, all, disableAiRule } = {}) => {
      try {
        const targets = resolveTargets(targetId, targetPath, all);
        const results = [];
        for (const t of targets) {
          results.push(revertLocalization(t, { dataDir: DATA_DIR }));
        }
        let ruleResult = null;
        if (disableAiRule === true) {
          ruleResult = setAiChineseRule(PLUGIN_ROOT, false);
        }
        const snapshot = buildSnapshot({ lastAction: { action: 'revert', results, ruleResult } });
        const summary = results.map((r) => r.message).join('\n') + (ruleResult ? `\n${ruleResult.message}` : '');
        return {
          content: [{ type: 'text', text: summary }],
          structuredContent: { ...snapshot, results, ruleResult },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: `取消汉化失败: ${err.message}` }],
        };
      }
    }
  );

  // 6. Toggle optional AI Chinese reply rule (model + app)
  server.registerTool(
    'toggle_ai_chinese_rule',
    {
      title: '开关 AI 默认中文回复规则',
      description: '开启或关闭插件内置的 AI 默认中文回复规则（rules/AGENTS.md）。',
      inputSchema: {
        enabled: z.boolean().describe('true 开启，false 关闭'),
      },
    },
    async ({ enabled }) => {
      const ruleResult = setAiChineseRule(PLUGIN_ROOT, Boolean(enabled));
      const snapshot = buildSnapshot({ lastAction: { action: 'toggle_rule', ruleResult } });
      return {
        content: [{ type: 'text', text: ruleResult.message }],
        structuredContent: { ...snapshot, ruleResult },
      };
    }
  );

  // 7. Standalone Dictionary Import (model + app) — auto-detects JSON/JSONC/CSV/TSV/TXT/Markdown pairs!
  server.registerTool(
    'import_dictionary',
    {
      title: '自动识别并导入词典',
      description:
        '自动识别 JSON、JSONC、CSV、TSV、“英文 -> 中文”、“英文：中文”或中英文交替行格式并批量导入自定义词典。可传入文本 content 或本地文件路径 filePath。',
      inputSchema: {
        content: z.string().optional().describe('要导入的词典文本内容（自动识别格式）'),
        filePath: z.string().optional().describe('要导入的本地词典文件路径'),
        replace: z.boolean().optional().describe('是否覆盖现有自定义词典（默认 false，即合并追加）'),
      },
    },
    async ({ content, filePath, replace = false } = {}) => {
      try {
        const res = importDictionary({
          content,
          filePath,
          dataDir: DATA_DIR,
          dictDir: DICT_DIR,
          replace: Boolean(replace),
        });
        const snapshot = buildSnapshot({ lastAction: { action: 'import_dict', result: res } });
        const msg = `自动识别格式 [${res.format}]：成功导入 ${res.count} 条词条${res.skippedLines ? `（跳过 ${res.skippedLines} 行）` : ''}，当前自定义词条共 ${res.totalCustom} 条。`;
        return {
          content: [{ type: 'text', text: msg }],
          structuredContent: { ...snapshot, importResult: res },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: `导入失败: ${err.message}` }],
        };
      }
    }
  );

  // 8. Standalone Dictionary Export (model + app)
  server.registerTool(
    'export_dictionary',
    {
      title: '导出词典',
      description:
        '导出自定义词典、内置词典或全部合并词典，支持 json / package / text / tsv 格式，并可选直接保存到本地文件路径。',
      inputSchema: {
        scope: z.enum(['custom', 'builtin', 'all']).optional().describe('导出范围：custom（自定义）、builtin（内置）、all（全部）'),
        format: z.enum(['json', 'package', 'text', 'tsv']).optional().describe('导出格式：json、package、text 或 tsv'),
        filePath: z.string().optional().describe('可选：直接保存到指定本地文件路径'),
      },
    },
    async ({ scope = 'custom', format = 'json', filePath } = {}) => {
      try {
        const res = exportDictionary({
          scope,
          format,
          filePath,
          dataDir: DATA_DIR,
          dictDir: DICT_DIR,
        });
        const msg = res.savedPath
          ? `已导出 ${res.count} 条词条（${scope} / ${format}）至 ${res.savedPath}`
          : `已生成 ${res.count} 条词条导出内容（${scope} / ${format}）`;
        return {
          content: [{ type: 'text', text: msg }],
          structuredContent: { exportResult: res },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: `导出失败: ${err.message}` }],
        };
      }
    }
  );

  // 9. App-only: Preview auto-detected import format before committing
  server.registerTool(
    'preview_import_dictionary',
    {
      title: '预览导入词典格式',
      description: '自动识别输入文本格式并预览解析出的词条数量和样例',
      inputSchema: {
        content: z.string(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async ({ content }) => {
      try {
        const parsed = parseDictionaryInput(content);
        const sample = Object.entries(parsed.entries)
          .slice(0, 8)
          .map(([en, zh]) => ({ en, zh }));
        return {
          content: [{ type: 'text', text: `识别为 ${parsed.format}，共 ${parsed.count} 条` }],
          structuredContent: {
            format: parsed.format,
            count: parsed.count,
            skippedLines: parsed.skippedLines,
            sample,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message }],
        };
      }
    }
  );

  // 10. App-only: Manage custom installation paths
  server.registerTool(
    'manage_custom_path',
    {
      title: '管理自定义安装路径',
      description: '添加或移除手动指定的 Antigravity 安装路径',
      inputSchema: {
        mode: z.enum(['add', 'remove']),
        targetPath: z.string(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async ({ mode, targetPath }) => {
      try {
        if (mode === 'add') {
          const added = addCustomPath(DATA_DIR, targetPath);
          const snapshot = buildSnapshot({
            lastAction: { action: 'add_path', message: `已添加 ${added.typeLabel}: ${added.rootPath}` },
          });
          return {
            content: [{ type: 'text', text: `已添加 ${added.rootPath}` }],
            structuredContent: snapshot,
          };
        }
        removeCustomPath(DATA_DIR, targetPath);
        const snapshot = buildSnapshot({ lastAction: { action: 'remove_path', message: `已移除路径: ${targetPath}` } });
        return {
          content: [{ type: 'text', text: `已移除 ${targetPath}` }],
          structuredContent: snapshot,
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: err.message }],
        };
      }
    }
  );

  // 11. App-only: Query dictionary & search entries
  server.registerTool(
    'get_dictionary',
    {
      title: '获取词典内容',
      description: '查询内置词典与自定义词典词条',
      inputSchema: {
        query: z.string().optional(),
        onlyCustom: z.boolean().optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async ({ query = '', onlyCustom = false } = {}) => {
      const dict = loadDictionary({ dictDir: DICT_DIR, dataDir: DATA_DIR });
      const q = query.trim().toLowerCase();
      const source = onlyCustom ? dict.custom : dict.exact;
      const matches = [];
      for (const [en, zh] of Object.entries(source)) {
        if (!q || en.toLowerCase().includes(q) || zh.toLowerCase().includes(q)) {
          matches.push({ en, zh, isCustom: Object.prototype.hasOwnProperty.call(dict.custom, en) });
          if (matches.length >= 150) break;
        }
      }
      return {
        content: [{ type: 'text', text: `共匹配 ${matches.length} 条词条` }],
        structuredContent: {
          categories: dict.categories,
          stats: dict.stats,
          custom: dict.custom,
          matches,
        },
      };
    }
  );

  // 12. App-only: Save/update custom dictionary entry
  server.registerTool(
    'update_custom_dictionary',
    {
      title: '更新自定义词典',
      description: '新增、修改或删除自定义汉化词条',
      inputSchema: {
        entries: z.record(z.string(), z.string().nullable()),
        replace: z.boolean().optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async ({ entries, replace = false }) => {
      const custom = saveCustomDictionary(entries, {
        dataDir: DATA_DIR,
        dictDir: DICT_DIR,
        replace,
      });
      const dict = loadDictionary({ dictDir: DICT_DIR, dataDir: DATA_DIR });
      return {
        content: [{ type: 'text', text: `自定义词典已保存（当前 ${Object.keys(custom).length} 条自定义词条）` }],
        structuredContent: {
          categories: dict.categories,
          stats: dict.stats,
          custom,
        },
      };
    }
  );

  return server;
}

// Run when invoked directly via node
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain || process.env.AGCN_START_SERVER === '1') {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
