import fs from 'node:fs';
import path from 'node:path';
import { loadDictionary, saveCustomDictionary, DEFAULT_DICT_DIR } from './dictionary.mjs';

const CJK_RE = /[\u4e00-\u9fff]/;

function stripMarkdownWrapper(s) {
  let out = String(s || '').trim();
  // Remove leading list bullets (- , * , • )
  out = out.replace(/^[-*•]\s+/, '').trim();
  // Strip matching **...**, *...*, `...`
  if ((out.startsWith('**') && out.endsWith('**') && out.length > 4) ||
      (out.startsWith('__') && out.endsWith('__') && out.length > 4)) {
    out = out.slice(2, -2).trim();
  } else if ((out.startsWith('*') && out.endsWith('*') && out.length > 2) ||
             (out.startsWith('`') && out.endsWith('`') && out.length > 2)) {
    out = out.slice(1, -1).trim();
  }
  return out;
}

function unquoteCsvCell(cell) {
  const s = String(cell || '').trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1).replace(/""/g, '"');
  }
  return s;
}

function parseCsvLine(line) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

/**
 * Strip UTF-8 BOM and simple trailing commas so JSON/JSONC pastes parse cleanly.
 */
function tryParseJson(raw) {
  const cleaned = raw.replace(/^\uFEFF/, '').trim();
  if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    // Tolerate trailing commas in JSONC
    try {
      const noTrailing = cleaned.replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(noTrailing);
    } catch {
      return null;
    }
  }
}

function extractEntriesFromJson(parsed) {
  const entries = {};
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (Array.isArray(item) && item.length >= 2) {
        const en = String(item[0] ?? '').trim();
        const zh = String(item[1] ?? '').trim();
        if (en && zh) entries[en] = zh;
      } else if (item && typeof item === 'object') {
        const en = String(item.en ?? item.source ?? item.key ?? item.original ?? '').trim();
        const zh = String(item.zh ?? item.target ?? item.value ?? item.translation ?? '').trim();
        if (en && zh) entries[en] = zh;
      }
    }
    return { format: 'json-array', entries };
  }

  if (parsed && typeof parsed === 'object') {
    // Support wrapped export package: { format: "antigravity-cn-dict", entries: { ... } }
    const container =
      parsed.entries && typeof parsed.entries === 'object' && !Array.isArray(parsed.entries)
        ? parsed.entries
        : parsed.exact && typeof parsed.exact === 'object' && !Array.isArray(parsed.exact)
          ? parsed.exact
          : parsed.custom && typeof parsed.custom === 'object' && !Array.isArray(parsed.custom)
            ? parsed.custom
            : parsed;

    const format = container !== parsed ? 'antigravity-cn-package' : 'json-map';
    for (const [k, v] of Object.entries(container)) {
      if (typeof v !== 'string') continue;
      const en = k.trim();
      const zh = v.trim();
      if (en && zh) entries[en] = zh;
    }
    return { format, entries };
  }
  return null;
}

/**
 * Split a single bilingual line using priority delimiters:
 * 1) Tab (\t)
 * 2) Arrows (->, =>, →)
 * 3) Chinese colon (：)
 * 4) Equals (=)
 * 5) ASCII colon (:) when right-hand side contains CJK characters
 */
function splitBilingualLine(line) {
  const s = line.trim();
  if (!s) return null;

  // 1. Tab separated
  if (s.includes('\t')) {
    const parts = s.split('\t').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      return { en: stripMarkdownWrapper(parts[0]), zh: stripMarkdownWrapper(parts.slice(1).join(' ')), kind: 'tsv' };
    }
  }

  // 2. Explicit arrows (->, =>, →)
  const arrowMatch = s.match(/^(.+?)\s*(?:->|=>|→)\s*(.+)$/);
  if (arrowMatch) {
    return {
      en: stripMarkdownWrapper(arrowMatch[1]),
      zh: stripMarkdownWrapper(arrowMatch[2]),
      kind: 'delimited-text',
    };
  }

  // 3. Chinese full-width colon (：) — prefer last split if right side has CJK
  const zhColonIdx = s.indexOf('：');
  if (zhColonIdx > 0) {
    const left = stripMarkdownWrapper(s.slice(0, zhColonIdx));
    const right = stripMarkdownWrapper(s.slice(zhColonIdx + 1));
    if (left && right && !CJK_RE.test(left) && CJK_RE.test(right)) {
      return { en: left, zh: right, kind: 'delimited-text' };
    }
  }

  // 4. Equals (=)
  const eqIdx = s.indexOf('=');
  if (eqIdx > 0) {
    const left = stripMarkdownWrapper(s.slice(0, eqIdx));
    const right = stripMarkdownWrapper(s.slice(eqIdx + 1));
    if (left && right && !CJK_RE.test(left) && CJK_RE.test(right)) {
      return { en: left, zh: right, kind: 'delimited-text' };
    }
  }

  // 5. ASCII colon (:) where right side contains Chinese (find the colon separating English and Chinese)
  if (s.includes(':')) {
    const matches = [...s.matchAll(/:\s*/g)];
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i];
      const left = stripMarkdownWrapper(s.slice(0, m.index));
      const right = stripMarkdownWrapper(s.slice(m.index + m[0].length));
      if (left && right && !CJK_RE.test(left) && CJK_RE.test(right)) {
        return { en: left, zh: right, kind: 'delimited-text' };
      }
    }
  }

  return null;
}

/**
 * Smart auto-detecting dictionary parser.
 * Supports: JSON object, JSONC, antigravity-cn package JSON, JSON array, CSV, TSV,
 * delimited text (`En -> 中`, `En = 中`, `En：中`, `En: 中`), and alternating English/Chinese lines (including Markdown bold/italic).
 */
export function parseDictionaryInput(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('输入内容为空，请粘贴词典内容或选择词典文件。');
  }

  // 1. Try JSON / JSONC first
  const jsonParsed = tryParseJson(rawText);
  if (jsonParsed !== null) {
    const extracted = extractEntriesFromJson(jsonParsed);
    if (extracted && Object.keys(extracted.entries).length > 0) {
      return {
        format: extracted.format,
        entries: extracted.entries,
        count: Object.keys(extracted.entries).length,
        skippedLines: 0,
      };
    }
  }

  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('//'));

  const entries = {};
  let detectedKinds = new Set();
  let skippedLines = 0;

  // 2. Check if CSV (lines have commas and quotes or header `en,zh`)
  const looksLikeCsv =
    lines.length >= 1 &&
    lines.every((l) => {
      const cells = parseCsvLine(l);
      return cells.length >= 2 && cells.length <= 4;
    }) &&
    lines.some((l) => l.includes(',') && !l.includes('->') && !l.includes('\t'));

  if (looksLikeCsv) {
    let startIdx = 0;
    const firstCells = parseCsvLine(lines[0]).map((c) => unquoteCsvCell(c).toLowerCase());
    if (
      (firstCells[0] === 'en' || firstCells[0] === 'english' || firstCells[0] === 'source' || firstCells[0] === '原文') &&
      (firstCells[1] === 'zh' || firstCells[1] === 'chinese' || firstCells[1] === 'target' || firstCells[1] === '译文')
    ) {
      startIdx = 1;
    }
    for (let i = startIdx; i < lines.length; i++) {
      const cells = parseCsvLine(lines[i]);
      const en = unquoteCsvCell(cells[0]);
      const zh = unquoteCsvCell(cells[1]);
      if (en && zh) entries[en] = zh;
      else skippedLines++;
    }
    if (Object.keys(entries).length > 0) {
      return {
        format: 'csv',
        entries,
        count: Object.keys(entries).length,
        skippedLines,
      };
    }
  }

  // 3. Mixed line-by-line parser: handles delimited lines AND alternating English/Chinese pairs!
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Skip optional TSV header
    if (i === 0 && /^en\tzh$/i.test(line)) {
      i++;
      continue;
    }

    const split = splitBilingualLine(line);
    if (split && split.en && split.zh) {
      entries[split.en] = split.zh;
      detectedKinds.add(split.kind);
      i++;
      continue;
    }

    // Check alternating pair: current line is English (no CJK), next line contains CJK
    const cleanCurr = stripMarkdownWrapper(line);
    if (i + 1 < lines.length && cleanCurr && !CJK_RE.test(cleanCurr)) {
      const nextSplit = splitBilingualLine(lines[i + 1]);
      const cleanNext = stripMarkdownWrapper(lines[i + 1]);
      if (!nextSplit && cleanNext && CJK_RE.test(cleanNext)) {
        entries[cleanCurr] = cleanNext;
        detectedKinds.add('bilingual-pairs');
        i += 2;
        continue;
      }
    }

    skippedLines++;
    i++;
  }

  const count = Object.keys(entries).length;
  if (count === 0) {
    throw new Error(
      '未能自动识别出有效词条。支持格式：JSON 对象、JSON 数组、CSV/TSV、“英文 -> 中文”、“英文：中文”或英文/中文交替行。'
    );
  }

  const format =
    detectedKinds.size === 1
      ? [...detectedKinds][0]
      : detectedKinds.size > 1
        ? 'mixed-text'
        : 'text';

  return { format, entries, count, skippedLines };
}

/**
 * Format dictionary entries for export.
 */
export function formatDictionaryExport(entries, { format = 'json', scope = 'custom', version = '1.1.0' } = {}) {
  const sortedEntries = {};
  for (const key of Object.keys(entries || {}).sort((a, b) => a.localeCompare(b))) {
    sortedEntries[key] = entries[key];
  }
  const count = Object.keys(sortedEntries).length;

  if (format === 'package') {
    return {
      ext: '.json',
      mimeType: 'application/json',
      count,
      content:
        JSON.stringify(
          {
            format: 'antigravity-cn-dict',
            version,
            scope,
            exportedAt: new Date().toISOString(),
            count,
            entries: sortedEntries,
          },
          null,
          2
        ) + '\n',
    };
  }

  if (format === 'text') {
    const lines = Object.entries(sortedEntries).map(([en, zh]) => `${en} -> ${zh}`);
    return {
      ext: '.txt',
      mimeType: 'text/plain',
      count,
      content: lines.join('\n') + (lines.length ? '\n' : ''),
    };
  }

  if (format === 'tsv') {
    const lines = ['en\tzh', ...Object.entries(sortedEntries).map(([en, zh]) => `${en}\t${zh}`)];
    return {
      ext: '.tsv',
      mimeType: 'text/tab-separated-values',
      count,
      content: lines.join('\n') + '\n',
    };
  }

  return {
    ext: '.json',
    mimeType: 'application/json',
    count,
    content: JSON.stringify(sortedEntries, null, 2) + '\n',
  };
}

/**
 * Import dictionary from raw text or file path into custom dictionary (or built-in target file).
 */
export function importDictionary({
  content = null,
  filePath = null,
  dataDir = null,
  dictDir = DEFAULT_DICT_DIR,
  replace = false,
  targetBuiltinFile = null,
} = {}) {
  let raw = content;
  if (!raw && filePath) {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`找不到要导入的词典文件: ${resolved}`);
    }
    raw = fs.readFileSync(resolved, 'utf8');
  }

  const parsed = parseDictionaryInput(raw);

  if (targetBuiltinFile) {
    const builtinPath = path.join(dictDir, targetBuiltinFile);
    const existing = fs.existsSync(builtinPath) ? JSON.parse(fs.readFileSync(builtinPath, 'utf8')) : {};
    const merged = replace ? { ...parsed.entries } : { ...existing, ...parsed.entries };
    fs.writeFileSync(builtinPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
    return {
      ...parsed,
      savedTo: builtinPath,
      totalInTarget: Object.keys(merged).length,
    };
  }

  const updated = saveCustomDictionary(parsed.entries, { dataDir, dictDir, replace });
  return {
    ...parsed,
    totalCustom: Object.keys(updated).length,
  };
}

/**
 * Export dictionary (custom / builtin / all) in desired format and optionally write to disk.
 */
export function exportDictionary({
  scope = 'custom', // 'custom' | 'builtin' | 'all'
  format = 'json', // 'json' | 'package' | 'text' | 'tsv'
  filePath = null,
  dataDir = null,
  dictDir = DEFAULT_DICT_DIR,
} = {}) {
  const dict = loadDictionary({ dictDir, dataDir });
  let sourceEntries = {};

  if (scope === 'custom') {
    sourceEntries = dict.custom;
  } else if (scope === 'builtin') {
    const builtInOnly = loadDictionary({ dictDir, dataDir: null });
    sourceEntries = builtInOnly.exact;
  } else {
    sourceEntries = dict.exact;
  }

  const formatted = formatDictionaryExport(sourceEntries, { format, scope });

  let savedPath = null;
  if (filePath) {
    savedPath = path.resolve(filePath);
    fs.mkdirSync(path.dirname(savedPath), { recursive: true });
    fs.writeFileSync(savedPath, formatted.content, 'utf8');
  }

  return {
    scope,
    format,
    ...formatted,
    savedPath,
  };
}
