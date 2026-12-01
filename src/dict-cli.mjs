#!/usr/bin/env node
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { loadDictionary, saveCustomDictionary } from './core/dictionary.mjs';
import { importDictionary, exportDictionary } from './core/dict-io.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const DICT_DIR = path.join(PLUGIN_ROOT, 'dict');
const DATA_DIR =
  process.env.AGCN_DATA_DIR ||
  path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'antigravity-cn');

function printHelp() {
  console.log(`
Antigravity 独立词典管理工具 (antigravity-cn-dict)

用法:
  node src/dict-cli.mjs stats                                   查看词典分类统计
  node src/dict-cli.mjs add "<English>" "<中文>" [--builtin]    一键添加/覆盖单条词条
  node src/dict-cli.mjs remove "<English>"                      删除自定义词条
  node src/dict-cli.mjs search "<关键词>"                        检索内置与自定义词条
  node src/dict-cli.mjs import <文件路径> [--replace] [--builtin]
                                                                自动识别格式并批量导入
                                                                (支持 JSON/JSONC/CSV/TSV/TXT/Markdown)
  node src/dict-cli.mjs export [输出文件] [--scope custom|builtin|all] [--format json|package|text|tsv]
                                                                导出词典（省略输出文件则打印到终端）

说明:
  默认读写自定义词典目录: ${DATA_DIR}
  添加 --builtin 参数时直接写入仓库内置词典 dict/subpages.json。
`);
}

function getFlag(args, name, fallback = null) {
  const idx = args.indexOf(name);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('--')) return args[idx + 1];
  const prefix = `${name}=`;
  const eq = args.find((a) => a.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : fallback;
}

const [, , cmd = 'stats', ...rest] = process.argv;

try {
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    process.exit(0);
  }

  if (cmd === 'stats') {
    const dict = loadDictionary({ dictDir: DICT_DIR, dataDir: DATA_DIR });
    console.log('=== Antigravity 词典统计 ===');
    for (const c of dict.categories) {
      console.log(`- ${c.label} (${c.key}): ${c.count} 条`);
    }
    console.log(`- 动态句式 (patterns): ${dict.stats.totalPatterns} 条`);
    console.log(`- 用户自定义 (custom): ${dict.stats.totalCustom} 条`);
    console.log(`合计去重精确词条: ${dict.stats.totalExact} 条`);
  } else if (cmd === 'add') {
    const positionals = rest.filter((a) => !a.startsWith('--'));
    const [en, zh] = positionals;
    if (!en || !zh) throw new Error('请提供英文原文和中文译文，例如：add "New Tab" "新建标签页"');
    const isBuiltin = rest.includes('--builtin');
    if (isBuiltin) {
      const res = importDictionary({
        content: JSON.stringify({ [en]: zh }),
        dictDir: DICT_DIR,
        targetBuiltinFile: 'subpages.json',
      });
      console.log(`已写入内置词典 (${res.savedTo}): ${en} -> ${zh}`);
    } else {
      const updated = saveCustomDictionary({ [en]: zh }, { dataDir: DATA_DIR, dictDir: DICT_DIR });
      console.log(`已添加自定义词条: ${en} -> ${zh}（当前自定义共 ${Object.keys(updated).length} 条）`);
    }
  } else if (cmd === 'remove') {
    const en = rest.find((a) => !a.startsWith('--'));
    if (!en) throw new Error('请提供要删除的英文原文');
    const updated = saveCustomDictionary({ [en]: null }, { dataDir: DATA_DIR, dictDir: DICT_DIR });
    console.log(`已删除自定义词条: ${en}（当前自定义剩余 ${Object.keys(updated).length} 条）`);
  } else if (cmd === 'search') {
    const q = (rest.find((a) => !a.startsWith('--')) || '').toLowerCase();
    const dict = loadDictionary({ dictDir: DICT_DIR, dataDir: DATA_DIR });
    let count = 0;
    for (const [en, zh] of Object.entries(dict.exact)) {
      if (!q || en.toLowerCase().includes(q) || zh.toLowerCase().includes(q)) {
        const tag = Object.prototype.hasOwnProperty.call(dict.custom, en) ? ' [自定义]' : '';
        console.log(`${en}  =>  ${zh}${tag}`);
        count++;
        if (count >= 100) {
          console.log('... (仅显示前 100 条匹配结果)');
          break;
        }
      }
    }
    if (count === 0) console.log('未找到匹配的词条。');
  } else if (cmd === 'import') {
    const filePath = rest.find((a) => !a.startsWith('--'));
    if (!filePath) throw new Error('请指定要导入的词典文件路径');
    const replace = rest.includes('--replace');
    const isBuiltin = rest.includes('--builtin');
    const res = importDictionary({
      filePath,
      dataDir: DATA_DIR,
      dictDir: DICT_DIR,
      replace,
      targetBuiltinFile: isBuiltin ? 'subpages.json' : null,
    });
    console.log(`自动识别格式: ${res.format}`);
    console.log(`成功导入 ${res.count} 条词条（跳过 ${res.skippedLines} 行非词条内容）`);
    if (res.savedTo) console.log(`已合并写入内置词典: ${res.savedTo}`);
    else console.log(`当前自定义词典总数: ${res.totalCustom} 条`);
  } else if (cmd === 'export') {
    const outFile = rest.find((a) => !a.startsWith('--')) || null;
    const scope = getFlag(rest, '--scope', 'custom');
    const format = getFlag(rest, '--format', 'json');
    const res = exportDictionary({
      scope,
      format,
      filePath: outFile,
      dataDir: DATA_DIR,
      dictDir: DICT_DIR,
    });
    if (res.savedPath) {
      console.log(`已导出 ${res.count} 条词条 (${res.scope} / ${res.format}) 至: ${res.savedPath}`);
    } else {
      process.stdout.write(res.content);
    }
  } else {
    printHelp();
    process.exit(1);
  }
} catch (err) {
  console.error(`错误: ${err.message}`);
  process.exit(1);
}
