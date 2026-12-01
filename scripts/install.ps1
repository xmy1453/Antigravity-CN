param(
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$PluginName = 'antigravity-cn'
$SourceDir = Split-Path -Parent $PSScriptRoot
$TargetDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\$PluginName"

if ($Uninstall) {
    if (Test-Path -LiteralPath $TargetDir) {
        Remove-Item -LiteralPath $TargetDir -Recurse -Force
        Write-Host "已卸载插件目录: $TargetDir" -ForegroundColor Green
    } else {
        Write-Host "插件未安装: $TargetDir" -ForegroundColor Yellow
    }
    exit 0
}

# Ensure build artifacts exist
$ServerFile = Join-Path $SourceDir "dist\server.mjs"
$PanelFile = Join-Path $SourceDir "dist\app.html"
if (-not (Test-Path -LiteralPath $ServerFile) -or -not (Test-Path -LiteralPath $PanelFile)) {
    Write-Host "正在构建插件产物..." -ForegroundColor Cyan
    Push-Location $SourceDir
    try {
        npm run build
    } finally {
        Pop-Location
    }
}

Write-Host "正在安装 Antigravity 一键汉化插件至: $TargetDir" -ForegroundColor Cyan
New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

$ItemsToCopy = @(
    'plugin.json',
    'mcp_config.json',
    'README.md',
    'assets',
    'skills',
    'dict',
    'dist'
)

foreach ($item in $ItemsToCopy) {
    $src = Join-Path $SourceDir $item
    $dst = Join-Path $TargetDir $item
    if (Test-Path -LiteralPath $src) {
        if (Test-Path -LiteralPath $dst) {
            Remove-Item -LiteralPath $dst -Recurse -Force
        }
        Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
    }
}

Write-Host ""
Write-Host "安装成功！" -ForegroundColor Green
Write-Host "插件路径: $TargetDir"
Write-Host "Antigravity 会自动发现该插件，无需重启。你可以在左侧栏、侧边面板 (+) 菜单或对话中直接打开「Antigravity 汉化」面板。"
