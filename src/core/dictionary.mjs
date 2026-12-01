import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DICT_DIR = path.resolve(__dirname, '../../dict');

const CATEGORY_FILES = [
  { key: 'common', file: 'common.json', label: '通用界面与导航' },
  { key: 'settings', file: 'settings.json', label: '设置与权限管理' },
  { key: 'subpages', file: 'subpages.json', label: '二级菜单与详情页' },
  { key: 'agent', file: 'agent.json', label: '智能体与对话面板' },
  { key: 'menus', file: 'menus.json', label: '原生系统菜单与托盘' },
  { key: 'ide', file: 'ide.json', label: 'IDE 工作台与扩展' },
];

function safeReadJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function getCustomDictPath(dataDir) {
  if (!dataDir) return path.join(DEFAULT_DICT_DIR, 'custom.json');
  return path.join(dataDir, 'custom-dict.json');
}

/**
 * Load all built-in dictionary categories, regex patterns, and user custom overrides.
 */
export function loadDictionary({ dictDir = DEFAULT_DICT_DIR, dataDir = null } = {}) {
  const exact = {};
  const menus = {};
  const categories = [];

  for (const cat of CATEGORY_FILES) {
    const filePath = path.join(dictDir, cat.file);
    const data = safeReadJson(filePath, {});
    const count = Object.keys(data).length;
    categories.push({ key: cat.key, label: cat.label, count });
    Object.assign(exact, data);
    if (cat.key === 'menus') {
      Object.assign(menus, data);
    }
  }

  // Built-in repo custom.json
  const repoCustom = safeReadJson(path.join(dictDir, 'custom.json'), {});
  Object.assign(exact, repoCustom);

  // Persistent user dataDir custom-dict.json (highest priority)
  const userCustomPath = dataDir ? getCustomDictPath(dataDir) : null;
  const userCustom = userCustomPath ? safeReadJson(userCustomPath, {}) : {};
  Object.assign(exact, userCustom);
  // Allow user custom entries to also override menu items
  for (const [k, v] of Object.entries(userCustom)) {
    if (k in menus) menus[k] = v;
  }

  const patterns = safeReadJson(path.join(dictDir, 'patterns.json'), []).filter(
    (p) => p && typeof p.pattern === 'string' && typeof p.replacement === 'string'
  );

  return {
    exact,
    menus,
    patterns,
    custom: { ...repoCustom, ...userCustom },
    categories,
    stats: {
      totalExact: Object.keys(exact).length,
      totalMenus: Object.keys(menus).length,
      totalPatterns: patterns.length,
      totalCustom: Object.keys({ ...repoCustom, ...userCustom }).length,
    },
  };
}

/**
 * Save user custom dictionary entries (merges or replaces).
 */
export function saveCustomDictionary(entries, { dataDir = null, dictDir = DEFAULT_DICT_DIR, replace = false } = {}) {
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
    throw new Error('自定义词典必须是键值对对象 { "English": "中文" }');
  }
  const targetPath = dataDir ? getCustomDictPath(dataDir) : path.join(dictDir, 'custom.json');
  const current = replace ? {} : safeReadJson(targetPath, {});

  for (const [key, val] of Object.entries(entries)) {
    const k = String(key).trim();
    if (!k) continue;
    if (val === null || val === undefined || String(val).trim() === '') {
      delete current[k];
    } else {
      current[k] = String(val);
    }
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, JSON.stringify(current, null, 2) + '\n', 'utf8');
  return current;
}
