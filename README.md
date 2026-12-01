# Antigravity 一键汉化插件（`antigravity-cn`）

专为 **Windows**（同时兼容 macOS / Linux）上的 **Antigravity 2.0 桌面端** 与 **Antigravity IDE** 打造的中文本地化插件。内置 **975+ 条精选词条与 33 条动态句式**，全面覆盖主界面、设置全套二级页面、快捷键、模型配额、浏览器、通知、账号与原生菜单，并提供**可视化控制面板**、**独立词典自动识别导入/导出**与**一键无损取消汉化**。

---

## 核心特性

- **双端自动检测**：自动识别本机安装的 **Antigravity 2.0 桌面端**（Electron `app.asar`）与 **Antigravity IDE**（VS Code 架构），也支持手动添加非默认盘符的安装目录。
- **开箱即用，零第三方依赖**：仓库已预构建独立的单文件 `dist/server.mjs` 与 `dist/app.html`，无需安装第三方 ASAR 打包工具或下载外部依赖，离线即可使用。
- **一键无损备份与取消汉化**：
  - 首次汉化自动将原版 `app.asar`（或 IDE 的 `workbench.html` / `product.json`）备份为 `.agcn.bak` 并记录 SHA-256。
  - 重复应用汉化始终基于原版备份重新生成，绝不叠加污染。
  - 点击 **取消汉化** 自动校验备份完整性并逐字节无损还原原版，彻底清理注入内容。
- **独立词典中心（一键添加 / 自动识别导入 / 一键导出）**：
  - 支持单条词条回车一键添加、编辑与删除。
  - 批量导入**自动识别格式**：无需手动转换，支持标准 JSON、JSONC、词典包 JSON、CSV、TSV、`英文 -> 中文`、`英文：中文`、`英文 = 中文` 以及 Markdown 中英文交替行。
  - 支持按范围（仅自定义 / 全部词典 / 仅内置）和格式（JSON / 词典包 / 纯文本 / TSV）一键复制、下载或直接保存到本地路径。
- **可选 AI 中文回复规则**：面板内置一键开关，可随时开启或关闭 AI 默认简体中文回复规则（`rules/AGENTS.md`）。

---

## Windows 快速使用指南

### 前置条件

- Windows 10 / Windows 11
- 已安装 [Node.js](https://nodejs.org/)（建议 v20 及以上，用于运行插件服务与命令行工具）
- 已安装 Antigravity 2.0 桌面端或 Antigravity IDE

---

### 第一步：获取并一键安装插件

1. 下载并解压发布包（或 `git clone` 本仓库到本地，例如 `D:\Agent\antigravity\CN`）。
2. 在项目根目录打开 **PowerShell**，运行一键安装脚本：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

> 脚本会自动将插件安装到 `%USERPROFILE%\.gemini\config\plugins\antigravity-cn\`。
> Antigravity 会自动发现并加载插件，**无需重启**。

---

### 第二步：在 Antigravity 中一键汉化

1. 打开 Antigravity 左侧栏，或点击辅助面板右上角的 **`+`** 菜单，选择 **「Antigravity 汉化」**（或在对话中直接输入：`打开 Antigravity 汉化面板`）。
2. 面板会自动扫描你本机的 Antigravity 安装目录（默认位于 `%LOCALAPPDATA%\Programs\antigravity`）。如安装在其他盘符，可在页面下方手动添加目录路径。
3. 点击 **「一键全部汉化」**（或单个程序卡片上的 **「一键汉化」**）：
   - **情况 A（目标程序未运行，例如汉化 Antigravity IDE）**：直接完成备份与汉化，重启目标程序即可生效。
   - **情况 B（正在运行的 Antigravity 2.0 自身被占用）**：Windows 会锁定正在运行的 `app.asar`，此时插件会自动完成原版备份、生成并校验暂存包，并在页面顶部黄色提示栏给出**一键完成脚本路径**（`一键完成汉化并重启.cmd`）。
4. 双击该 `.cmd` 脚本（或点击 **「复制执行命令」** 在 PowerShell 中执行），脚本会提示关闭 Antigravity、自动完成替换并重新启动。重启后即可看到完整的中文界面！

---

### 第三步：如何取消汉化（一键无损还原）

1. 打开 **「Antigravity 汉化」** 面板，点击 **「取消汉化」**（或 **「取消全部汉化」**）。
2. 若目标程序正在运行，按顶部提示运行生成的 **`一键取消汉化并重启.cmd`** 脚本即可。
3. 还原完成后会自动校验原版 SHA-256 并删除临时备份标记，程序恢复为 100% 原版英文界面。

---

## 独立词典管理（添加 / 自动识别导入 / 导出）

词典功能已完全解耦，支持 **独立面板** 与 **独立命令行** 两种方式管理。

### 方式一：通过独立可视化面板

- 在辅助面板 `+` 菜单直接打开 **「Antigravity 词典」**，或在汉化面板中切换到 **「独立词典中心」** 标签页：
  - **一键添加**：输入英文原文和中文译文，按回车即可保存。
  - **自动识别批量导入**：点击 **「选择文件导入」**（支持 `.json` / `.txt` / `.md` / `.csv` / `.tsv`）或直接将文本粘贴进输入框，点击 **「识别预览」** 可查看自动识别出的格式与条数，点击 **「自动识别并一键导入」** 立即写入自定义词典。
  - **一键导出**：选择导出范围（仅自定义 / 全部 / 仅内置）与格式（JSON / 词典包 / 纯文本 / TSV），支持 **一键复制**、**一键下载导出** 或 **直接保存到本地路径**。

> 修改或导入自定义词条后，回到 **「一键汉化」** 页面点击 **「重新应用汉化」** 即可应用到客户端界面。

### 方式二：通过独立命令行（`src/dict-cli.mjs`）

```powershell
# 查看各分类词条数量统计
node src/dict-cli.mjs stats

# 一键添加单条自定义词条（加 --builtin 可直接写入仓库内置词典）
node src/dict-cli.mjs add "New Feature" "新功能"

# 删除单条自定义词条
node src/dict-cli.mjs remove "New Feature"

# 搜索词条
node src/dict-cli.mjs search "快捷键"

# 自动识别格式并批量导入（支持 JSON/JSONC/CSV/TSV/TXT/Markdown 交替行）
node src/dict-cli.mjs import D:\my-words.txt
node src/dict-cli.mjs import D:\my-words.json --replace

# 导出词典到文件
node src/dict-cli.mjs export D:\custom-dict.json --scope custom --format json
node src/dict-cli.mjs export D:\all-dict.txt --scope all --format text
node src/dict-cli.mjs export D:\dict-pack.json --scope all --format package
```

### 支持自动识别的导入格式示例

- **JSON 对象 / JSONC**：`{ "Settings": "设置", "New Tab": "新建标签页" }`
- **插件词典包 JSON**：`{ "format": "antigravity-cn-dict", "entries": { ... } }`
- **JSON 数组**：`[{"en": "Settings", "zh": "设置"}]` 或 `[["Settings", "设置"]]`
- **CSV / TSV 表格**：`Settings,设置` 或 `Settings<Tab>设置`
- **分隔符文本**：`Copy Project Name：复制项目名称`、`Delete Project -> 删除项目`、`Save = 保存`
- **中英文交替行 / Markdown**：
  ```markdown
  **Submit Prompt (Alternate to Enter)**
  提交提示词（Enter 键替代）
  ```

---

## 主程序命令行（关闭 Antigravity 后直接运行）

如果你希望在彻底退出 Antigravity 之后直接通过终端完成汉化或还原（无需触发延迟脚本）：

```powershell
# 检测本机安装状态与词典统计
node src/cli.mjs status

# 一键汉化
node src/cli.mjs apply

# 指定非默认安装目录汉化
node src/cli.mjs apply --path "D:\Software\Antigravity"

# 一键取消汉化并还原原版
node src/cli.mjs revert

# 开关 AI 默认中文回复规则
node src/cli.mjs rule on
node src/cli.mjs rule off
```

---

## 卸载插件

> 如果当前已汉化界面，建议先点击 **「取消汉化」** 还原原版程序，再卸载插件。

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -Uninstall
```

---

## 开发者构建与打包发布

如果你修改了源码或扩充了 `dict/*.json` 内置词典：

```powershell
# 安装开发依赖（esbuild / MCP SDK）
npm install

# 重新构建单文件面板 (dist/app.html) 与 MCP 服务 (dist/server.mjs)
npm run build

# 运行全部自动化测试
npm test

# 打包发布 zip 压缩包至 release/antigravity-cn-v1.1.0.zip
npm run package

# 更新本机已安装的全局插件
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

## 项目目录说明

```text
.
├── plugin.json                 # Antigravity 插件清单
├── mcp_config.json             # MCP Server 配置
├── assets/logo.svg             # 插件图标
├── skills/antigravity-cn/      # 对话技能定义 (SKILL.md)
├── dict/                       # 内置离线词典（按页面/功能分模块）
│   ├── common.json             # 通用界面与导航
│   ├── settings.json           # 设置与权限管理
│   ├── subpages.json           # 二级菜单、模型用量、快捷键与详情页
│   ├── agent.json              # 智能体与对话面板
│   ├── menus.json              # 原生系统菜单与弹窗
│   ├── ide.json                # Antigravity IDE 工作台
│   ├── patterns.json           # 动态句式与时长本地化规则
│   └── custom.json             # 仓库默认自定义扩展槽
├── src/
│   ├── core/                   # 核心引擎（ASAR、检测器、补丁器、词典导入导出）
│   ├── server/index.mjs        # MCP App 服务端
│   ├── ui/                     # 交互面板前端源码
│   ├── cli.mjs                 # 汉化/还原命令行工具
│   └── dict-cli.mjs            # 独立词典管理命令行工具
├── dist/                       # 预构建单文件产物（零 node_modules 依赖运行）
├── scripts/                    # 构建、打包与跨平台安装脚本
└── tests/core.test.mjs         # 自动化测试套件
```

## 常见问题（Windows）

1. **PowerShell 提示“无法加载脚本，因为在此系统上禁止运行脚本”**
   - 请务必使用带 `-ExecutionPolicy Bypass` 的完整命令：
     `powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1`
2. **Antigravity 官方自动更新后变回英文了怎么办？**
   - 官方更新会覆盖新的 `app.asar`，插件会自动检测到新版并重新创建对应版本的原版备份。只需再次点击 **「一键汉化」** 即可。
3. **重装或更新插件后，面板还是旧版本怎么办？**
   - 在 Antigravity 的 **MCP Servers** 设置中点击重启 `antigravity-cn_localizer` 服务，或重启 Antigravity 即可加载最新版本。

---

## 开源许可协议

本项目采用 **[CC BY-NC-SA 4.0（署名-非商业性使用-相同方式共享 4.0 国际许可协议）](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)** 开源，详见 [LICENSE](./LICENSE)：

- **禁止任何商业用途（NC）**：不得将本项目代码、词典或衍生作品用于任何商业盈利行为。
- **必须标注来源（BY）**：使用、分发或二次修改时，必须明确标注原项目仓库地址 [https://github.com/xmy1453/Antigravity-CN](https://github.com/xmy1453/Antigravity-CN) 并说明是否进行了修改。
- **相同方式共享（SA）**：任何基于本项目的修改、二次打包或词典扩展版本，均必须继续遵循 **CC BY-NC-SA 4.0** 协议开源。



## 插件实现原理

**本插件本质上是纯本地、纯离线的界面显示层翻译，具体只做以下两件事：**

Antigravity 2.0 桌面端（resources/app.asar）**
解包本地 app.asar（先完整备份为 app.asar.agcn.bak），在渲染层预加载脚本 dist/preload.js 末尾内联一段轻量的 DOM 监听脚本（MutationObserver），在界面渲染后把匹配词典的英文界面文字、placeholder、title 等替换为中文；
将 dist/menu.js 等原生菜单定义中的 label: "..." 替换为中文，并按标准重算 ASAR 块的 SHA-256 后重新打包。
Antigravity IDE（VS Code 架构）
在 workbench.html 引入本地 ag-cn-i18n.js 脚本并同步更新 product.json 的本地文件校验值，避免“安装似乎已损坏”的提示。

它完全没有触碰的部分：
不修改 language_server.exe 核心后端程序；
不拦截、不篡改任何网络请求、API 报文、登录凭据（Token）、模型配额或计费逻辑；
不绕过任何权限/付费限制，也不发起任何联网请求。
## 会导致 Antigravity 账号封禁吗？

客观结论：正常个人使用几乎不会导致封号，但从合规和技术角度有两个边界需要了解。
为什么通常不会封号
汉化只发生在你本机界面的前端 DOM 显示层（效果类似浏览器网页翻译扩展），发往 Google 服务器的网络请求、认证信息、模型调用与原版完全一致，没有触发反作弊或滥用风控的行为特征。
社区里针对 VS Code 系 / Electron 客户端（如 Cursor、Antigravity 等）的本地词典汉化方案一直非常常见，通常不会因此封禁账号。
需要注意的两个潜在风险
未来版本的完整性校验（不会封号，但可能无法启动）：修改本地 app.asar 会改变安装包哈希。如果未来某个官方版本开启更严格的 Electron 完整性保护（ASAR Integrity Fuse）或强签名校验，最坏结果一般是软件启动报错或闪退，而不是封号。遇到这种情况只需运行本插件的 「取消汉化」（或 node src/cli.mjs revert）即可逐字节还原为原版。
服务条款（ToS）合规性：大多数商业软件的通用条款都原则性禁止修改客户端分发文件。虽然实际极少因纯界面汉化处罚个人用户，但如果你使用的是公司合规受控电脑或对企业账号政策非常敏感，建议：
点击 「取消汉化」 保持客户端原版；
仅使用插件自带的 「AI 默认中文回复规则」（走官方原生 rules/AGENTS.md 插件规范，不改任何客户端文件，零风险）。