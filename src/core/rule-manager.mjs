import fs from 'node:fs';
import path from 'node:path';

const RULE_MARKER = '<!-- ANTIGRAVITY_CN_AI_RULE -->';

const DEFAULT_RULE_CONTENT = `${RULE_MARKER}
# 中文交互规则（由 Antigravity 汉化插件管理）

- 默认使用流畅、自然的**简体中文**与用户沟通，包括回复正文、思考摘要、实施计划、任务清单和代码注释。
- 保留专有名词、命令行指令、API 名称、文件路径、变量名及报错原文，不强行直译技术标识符。
- 若用户在当前对话中明确要求使用其他语言，则遵从用户当前指令。
`;

export function getRuleFilePath(pluginRoot) {
  return path.join(pluginRoot, 'rules', 'AGENTS.md');
}

export function getAiChineseRuleStatus(pluginRoot) {
  const rulePath = getRuleFilePath(pluginRoot);
  if (!fs.existsSync(rulePath)) {
    return { enabled: false, rulePath };
  }
  try {
    const content = fs.readFileSync(rulePath, 'utf8');
    return {
      enabled: content.includes(RULE_MARKER) || content.trim().length > 0,
      managed: content.includes(RULE_MARKER),
      rulePath,
    };
  } catch {
    return { enabled: false, rulePath };
  }
}

export function setAiChineseRule(pluginRoot, enabled) {
  const rulePath = getRuleFilePath(pluginRoot);
  if (enabled) {
    fs.mkdirSync(path.dirname(rulePath), { recursive: true });
    fs.writeFileSync(rulePath, DEFAULT_RULE_CONTENT, 'utf8');
    return {
      enabled: true,
      rulePath,
      message: '已开启 AI 默认中文回复规则（下一轮对话生效）',
    };
  }

  if (fs.existsSync(rulePath)) {
    fs.unlinkSync(rulePath);
    // Clean up empty rules dir so plugin loader stays tidy
    const rulesDir = path.dirname(rulePath);
    try {
      if (fs.readdirSync(rulesDir).length === 0) {
        fs.rmdirSync(rulesDir);
      }
    } catch {}
  }
  return {
    enabled: false,
    rulePath,
    message: '已关闭 AI 默认中文回复规则',
  };
}
