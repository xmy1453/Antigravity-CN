---
name: antigravity-cn
description: 一键汉化或取消汉化 Antigravity 2.0 桌面端与 Antigravity IDE，打开汉化交互面板、独立词典导入导出工具或开关 AI 默认中文回复规则。当用户说“汉化 Antigravity”、“打开汉化面板”、“取消汉化”、“导入词典”、“导出词典”时激活。
---

# Antigravity 一键汉化技能

本技能由 `antigravity-cn` 插件提供，配合内置的 MCP App 交互面板实现 **Antigravity 2.0 桌面端**与 **Antigravity IDE** 的安全本地化、无损还原与独立词典管理。

## 可用工具与操作流程

1. **打开可视化汉化面板**（默认入口）：
   - 调用 `open_cn_panel` 工具（参数 `{}`），查看安装状态并一键汉化 / 取消汉化。

2. **打开独立词典管理面板**：
   - 调用 `open_dict_panel` 工具（参数 `{}`），直接进入独立词典中心（一键添加、自动识别导入、一键导出）。

3. **执行一键汉化 / 取消汉化**：
   - 扫描：`detect_installations`
   - 汉化：`apply_localization`（可传 `all: true`、`targetId`、`targetPath`、`enableAiRule`）
   - 还原：`revert_localization`（可传 `all: true`、`targetId`、`targetPath`、`disableAiRule`）
   - 若返回 `status: "pending_apply"` 或 `"pending_revert"`，向用户展示生成的 `deferredScript` 路径与一键执行命令。

4. **词典自动识别导入与导出**：
   - 导入：`import_dictionary`（传 `content` 或 `filePath`，支持自动识别 JSON/JSONC/CSV/TSV/`英文 -> 中文`/`英文：中文`/Markdown 交替行，默认合并，`replace: true` 覆盖）。
   - 导出：`export_dictionary`（传 `scope: "custom" | "builtin" | "all"`、`format: "json" | "package" | "text" | "tsv"` 及可选 `filePath`）。

5. **开关 AI 默认中文回复规则**：
   - 调用 `toggle_ai_chinese_rule`（`enabled: true` 或 `false`）。

## 安全约束

- 绝不删除原版 `.agcn.bak` 备份文件（仅由 `revert_localization` 在校验并成功还原后自动清理）。
- 若未自动检测到安装目录，引导用户在面板中添加自定义安装路径。
