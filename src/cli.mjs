#!/usr/bin/env node
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  detectInstallations,
  inspectInstallation,
  addCustomPath,
  removeCustomPath,
} from './core/detector.mjs';
import { applyLocalization, revertLocalization } from './core/patcher.mjs';
import { loadDictionary } from './core/dictionary.mjs';
import { getAiChineseRuleStatus, setAiChineseRule } from './core/rule-manager.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const DICT_DIR = path.join(PLUGIN_ROOT, 'dict');
const DATA_DIR = process.env.AGCN_DATA_DIR || path.join(os.homedir(), '.antigravity-cn-data');

function printHelp() {
  console.log(`
Antigravity 一键汉化命令行工具 (antigravity-cn)

用法:
  node src/cli.mjs status                    检测本机 Antigravity 2.0 / IDE 安装及汉化状态
  node src/cli.mjs apply [--path <dir>]      一键汉化（自动创建无损备份）
  node src/cli.mjs revert [--path <dir>]     一键取消汉化并无损还原原版
  node src/cli.mjs add-path <dir>            添加自定义安装路径
  node src/cli.mjs remove-path <dir>         移除自定义安装路径
  node src/cli.mjs rule <on|off|status>      开启/关闭 AI 默认中文回复规则
`);
}

function getFlagValue(args, flag) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  const prefix = `${flag}=`;
  const eq = args.find((a) => a.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : null;
}

const [, , cmd = 'status', ...rest] = process.argv;

try {
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    process.exit(0);
  }

  if (cmd === 'status') {
    const items = detectInstallations({ dataDir: DATA_DIR });
    const dict = loadDictionary({ dictDir: DICT_DIR, dataDir: DATA_DIR });
    const rule = getAiChineseRuleStatus(PLUGIN_ROOT);
    console.log('=== Antigravity 汉化状态 ===');
    if (items.length === 0) {
      console.log('未检测到默认路径下的 Antigravity 安装。可用 `add-path <目录>` 手动指定。');
    } else {
      for (const item of items) {
        console.log(`- [${item.typeLabel}] ${item.productName} v${item.version}`);
        console.log(`  路径: ${item.rootPath}`);
        console.log(`  状态: ${item.status} | 备份: ${item.hasBackup ? '有' : '无'} | 占用锁定: ${item.locked ? '是' : '否'}`);
      }
    }
    console.log(`词典: ${dict.stats.totalExact} 条精确词条, ${dict.stats.totalPatterns} 条动态句式, ${dict.stats.totalCustom} 条自定义`);
    console.log(`AI 中文回复规则: ${rule.enabled ? '已开启' : '未开启'}`);
  } else if (cmd === 'apply') {
    const customPath = getFlagValue(rest, '--path');
    const targets = customPath
      ? [inspectInstallation(customPath)].filter(Boolean)
      : detectInstallations({ dataDir: DATA_DIR });
    if (targets.length === 0) {
      throw new Error('未找到可汉化的 Antigravity 安装目录，请使用 --path <安装目录> 指定。');
    }
    for (const t of targets) {
      const res = applyLocalization(t, { dictDir: DICT_DIR, dataDir: DATA_DIR });
      console.log(`[${res.status}] ${res.message}`);
      if (res.deferredCommand) {
        console.log(`  待执行命令: ${res.deferredCommand}`);
      }
    }
  } else if (cmd === 'revert') {
    const customPath = getFlagValue(rest, '--path');
    const targets = customPath
      ? [inspectInstallation(customPath)].filter(Boolean)
      : detectInstallations({ dataDir: DATA_DIR });
    if (targets.length === 0) {
      throw new Error('未找到 Antigravity 安装目录，请使用 --path <安装目录> 指定。');
    }
    for (const t of targets) {
      const res = revertLocalization(t, { dataDir: DATA_DIR });
      console.log(`[${res.status}] ${res.message}`);
      if (res.deferredCommand) {
        console.log(`  待执行命令: ${res.deferredCommand}`);
      }
    }
  } else if (cmd === 'add-path') {
    if (!rest[0]) throw new Error('请提供安装目录路径');
    const added = addCustomPath(DATA_DIR, rest[0]);
    console.log(`已添加 [${added.typeLabel}] ${added.rootPath}`);
  } else if (cmd === 'remove-path') {
    if (!rest[0]) throw new Error('请提供要移除的路径');
    removeCustomPath(DATA_DIR, rest[0]);
    console.log(`已移除路径: ${rest[0]}`);
  } else if (cmd === 'rule') {
    const mode = rest[0] || 'status';
    if (mode === 'on') console.log(setAiChineseRule(PLUGIN_ROOT, true).message);
    else if (mode === 'off') console.log(setAiChineseRule(PLUGIN_ROOT, false).message);
    else console.log(`AI 中文回复规则当前状态: ${getAiChineseRuleStatus(PLUGIN_ROOT).enabled ? '已开启' : '未开启'}`);
  } else {
    printHelp();
    process.exit(1);
  }
} catch (err) {
  console.error(`错误: ${err.message}`);
  process.exit(1);
}
