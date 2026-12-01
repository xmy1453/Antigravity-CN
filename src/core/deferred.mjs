import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates a safe, transparent deferred-apply / deferred-revert script
 * for when Antigravity is currently running and locking resources/app.asar on Windows
 * (or requires restart on macOS/Linux).
 */
export function createDeferredHelper({
  dataDir,
  action, // 'apply' | 'revert'
  targetFile,
  backupPath,
  stagedPath,
  executableHint = '',
}) {
  const pendingDir = path.join(dataDir, 'pending');
  fs.mkdirSync(pendingDir, { recursive: true });

  if (process.platform === 'win32') {
    const ps1Path = path.join(pendingDir, `${action}-pending.ps1`);
    const cmdPath = path.join(pendingDir, action === 'apply' ? '一键完成汉化并重启.cmd' : '一键取消汉化并重启.cmd');

    const esc = (s) => String(s).replace(/'/g, "''");
    const isApply = action === 'apply';

    const ps1Content = `# Antigravity 汉化插件 - 安全延迟${isApply ? '应用' : '还原'}脚本
$ErrorActionPreference = 'Stop'
$targetFile = '${esc(targetFile)}'
$backupPath = '${esc(backupPath)}'
$stagedPath = '${esc(stagedPath || '')}'
$exeHint = '${esc(executableHint)}'

Write-Host "==========================================" -ForegroundColor Cyan
Write-Host " Antigravity 汉化插件 - ${isApply ? '应用中文汉化' : '取消汉化并无损还原'}" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "正在检查 Antigravity 文件占用状态..."

function Test-FileUnlocked([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $true }
    try {
        $stream = [System.IO.File]::Open($Path, 'Open', 'ReadWrite', 'None')
        $stream.Close()
        return $true
    } catch {
        return $false
    }
}

if (-not (Test-FileUnlocked $targetFile)) {
    Write-Host "检测到 Antigravity 正在运行并占用 app.asar。" -ForegroundColor Yellow
    $ans = Read-Host "是否立即关闭 Antigravity 进程以继续？(Y/N，默认 Y)"
    if ($ans -eq '' -or $ans -match '^[Yy]') {
        Get-Process | Where-Object { $_.ProcessName -match 'antigravity' } | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    } else {
        Write-Host "请手动完全退出 Antigravity，脚本将自动等待文件解锁..." -ForegroundColor Yellow
    }
}

$tries = 0
while (-not (Test-FileUnlocked $targetFile)) {
    $tries++
    if ($tries -gt 60) {
        Write-Host "等待超时：文件仍被占用，请完全退出 Antigravity 后重试。" -ForegroundColor Red
        pause
        exit 1
    }
    Start-Sleep -Seconds 1
}

${
  isApply
    ? `if (-not (Test-Path -LiteralPath $stagedPath)) {
    Write-Host "未找到待应用的汉化包：$stagedPath" -ForegroundColor Red
    pause
    exit 1
}
if (-not (Test-Path -LiteralPath $backupPath)) {
    Write-Host "正在创建原版无损备份..." -ForegroundColor Gray
    Copy-Item -LiteralPath $targetFile -Destination $backupPath -Force
}
Write-Host "正在写入汉化后的 app.asar..." -ForegroundColor Green
Move-Item -LiteralPath $stagedPath -Destination $targetFile -Force
Write-Host "汉化已完成！" -ForegroundColor Green`
    : `if (-not (Test-Path -LiteralPath $backupPath)) {
    Write-Host "未找到原版备份文件：$backupPath" -ForegroundColor Red
    pause
    exit 1
}
Write-Host "正在从原版备份无损还原 app.asar..." -ForegroundColor Green
Copy-Item -LiteralPath $backupPath -Destination $targetFile -Force
Remove-Item -LiteralPath $backupPath -Force -ErrorAction SilentlyContinue
if ($stagedPath -and (Test-Path -LiteralPath $stagedPath)) {
    Remove-Item -LiteralPath $stagedPath -Force -ErrorAction SilentlyContinue
}
Write-Host "已成功取消汉化并还原为原版！" -ForegroundColor Green`
}

if ($exeHint -and (Test-Path -LiteralPath $exeHint)) {
    Write-Host "正在重新启动 Antigravity..." -ForegroundColor Cyan
    Start-Process -FilePath $exeHint
}
Start-Sleep -Seconds 2
`;

    // Write UTF-8 with BOM so Windows PowerShell 5.1 reads Chinese cleanly
    fs.writeFileSync(ps1Path, '\uFEFF' + ps1Content, 'utf8');

    const cmdContent = `@echo off\r\nchcp 65001 >nul\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "${ps1Path}"\r\n`;
    fs.writeFileSync(cmdPath, cmdContent, 'utf8');

    return {
      scriptPath: cmdPath,
      ps1Path,
      command: `powershell -NoProfile -ExecutionPolicy Bypass -File "${ps1Path}"`,
    };
  }

  // macOS / Linux shell script
  const shPath = path.join(pendingDir, `${action}-pending.sh`);
  const isApply = action === 'apply';
  const shContent = `#!/usr/bin/env bash
set -euo pipefail
TARGET="${targetFile}"
BACKUP="${backupPath}"
STAGED="${stagedPath || ''}"

echo "正在执行 Antigravity ${isApply ? '汉化应用' : '取消汉化还原'}..."
${
  isApply
    ? `if [ ! -f "$BACKUP" ]; then cp -p "$TARGET" "$BACKUP"; fi
mv -f "$STAGED" "$TARGET"
echo "汉化已完成，请重新启动 Antigravity！"`
    : `if [ ! -f "$BACKUP" ]; then echo "未找到备份文件: $BACKUP"; exit 1; fi
cp -p "$BACKUP" "$TARGET"
rm -f "$BACKUP" "$STAGED"
echo "已成功取消汉化并还原为原版，请重新启动 Antigravity！"`
}
`;
  fs.writeFileSync(shPath, shContent, { encoding: 'utf8', mode: 0o755 });
  return {
    scriptPath: shPath,
    command: `bash "${shPath}"`,
  };
}
