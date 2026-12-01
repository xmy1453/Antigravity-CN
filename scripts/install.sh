#!/usr/bin/env bash
set -euo pipefail

PLUGIN_NAME="antigravity-cn"
SOURCE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TARGET_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_NAME}"

if [[ "${1:-}" == "--uninstall" ]]; then
  if [[ -d "${TARGET_DIR}" ]]; then
    rm -rf "${TARGET_DIR}"
    echo "已卸载插件目录: ${TARGET_DIR}"
  else
    echo "插件未安装: ${TARGET_DIR}"
  fi
  exit 0
fi

if [[ ! -f "${SOURCE_DIR}/dist/server.mjs" || ! -f "${SOURCE_DIR}/dist/app.html" ]]; then
  echo "正在构建插件产物..."
  (cd "${SOURCE_DIR}" && npm run build)
fi

echo "正在安装 Antigravity 一键汉化插件至: ${TARGET_DIR}"
mkdir -p "${TARGET_DIR}"

for item in plugin.json mcp_config.json README.md assets skills dict dist; do
  if [[ -e "${SOURCE_DIR}/${item}" ]]; then
    rm -rf "${TARGET_DIR}/${item}"
    cp -R "${SOURCE_DIR}/${item}" "${TARGET_DIR}/${item}"
  fi
done

echo ""
echo "安装成功！插件路径: ${TARGET_DIR}"
echo "Antigravity 会自动发现该插件，你可以在左侧栏、侧边面板 (+) 菜单或对话中直接打开「Antigravity 汉化」面板。"
