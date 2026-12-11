# 一键拉起本项目的本机依赖（幂等，可重复执行）
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Check   只检查，不启动
#   powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -App     同时起应用（3000）
#
# 覆盖：Logto（Docker）、RAGFlow（Docker）、LightRAG + embedding（本机 Python）。
# 只负责「拉起」，不做健康等待轮询；调用方可用 -Check 复核。

param(
  [switch]$Check,
  [switch]$App
)

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$results = @()
$logFile = Join-Path $root "data\ops\autostart.log"

function Write-AutostartLog([string]$message) {
  try {
    $dir = Split-Path -Parent $logFile
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Add-Content -Path $logFile -Value ("{0} [autostart] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $message) -Encoding UTF8
  } catch {}
}

Write-AutostartLog ("begin (App=$App Check=$Check root=$root)")

function Test-Port([int]$port) {
  $conn = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
  return [bool]$conn
}

function Report([string]$name, [bool]$ok, [string]$detail) {
  $script:results += [pscustomobject]@{ 服务 = $name; 状态 = $(if ($ok) { "up" } else { "down" }); 说明 = $detail }
}

# 1. Docker 栈
$dockerOk = $false
try {
  docker info 2>$null | Out-Null
  $dockerOk = ($LASTEXITCODE -eq 0)
} catch { $dockerOk = $false }

if (-not $Check) {
  if ($dockerOk) {
    try {
      docker compose -f "$root\infra\logto\docker-compose.yml" up -d | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-AutostartLog "docker compose logto exited $LASTEXITCODE" }
      docker compose -f "$root\infra\ragflow\docker-compose.yml" up -d | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-AutostartLog "docker compose ragflow exited $LASTEXITCODE" }
    } catch {
      Write-AutostartLog "docker compose failed: $($_.Exception.Message)"
    }
  } else {
    Write-AutostartLog "docker engine not running; skip Logto/RAGFlow"
    Write-Host "Docker 未运行：请先启动 Docker Desktop，再重跑本脚本。" -ForegroundColor Yellow
  }
}

Report "Logto (3001)" (Test-Port 3001) "docker: logto + logto-postgres"
Report "RAGFlow (9380)" (Test-Port 9380) "docker: ragflow-server / es / mysql / minio / redis"

# 2. LightRAG + embedding（本机 Python）
$lightragUp = Test-Port 9621
$embeddingUp = Test-Port 9381

if (-not $Check -and ((-not $lightragUp) -or (-not $embeddingUp))) {
  # LightRAG 是可选依赖：它失败时不能让后面的桥接 / 运营循环 / 看门狗一起停。
  try {
    & "$root\infra\lightrag\start.ps1" | Out-Null
  } catch {
    Write-AutostartLog "LightRAG start failed (optional, continuing): $($_.Exception.Message)"
  }
  Start-Sleep -Seconds 3
  $lightragUp = Test-Port 9621
  $embeddingUp = Test-Port 9381
}

Report "LightRAG embedding (9381)" $embeddingUp "infra/lightrag/start.ps1"
Report "LightRAG server (9621)" $lightragUp "infra/lightrag/start.ps1"

# 3. 自媒体桥接 + 运营循环 + 看门狗：统一交给幂等自恢复脚本
#    （带健康检查、失败重试和 data/ops/autostart.log；不依赖 Docker / LightRAG）
function Test-PidFile([string]$file) {
  if (-not (Test-Path $file)) { return $false }
  $raw = Get-Content $file -ErrorAction SilentlyContinue | Select-Object -First 1
  $procId = 0
  if (-not [int]::TryParse($raw, [ref]$procId)) { return $false }
  return [bool](Get-Process -Id $procId -ErrorAction SilentlyContinue)
}

$opsDir = Join-Path $root "data\ops"
if (-not (Test-Path $opsDir)) { New-Item -ItemType Directory -Path $opsDir -Force | Out-Null }

$opsLauncher = Join-Path $root "scripts\ops-autostart.ps1"
if (-not $Check) {
  if (Test-Path $opsLauncher) {
    try {
      & $opsLauncher -Root $root -Quiet
      if ($LASTEXITCODE -ne 0) { Write-AutostartLog "ops-autostart exited $LASTEXITCODE" }
    } catch {
      Write-AutostartLog "ops-autostart failed: $($_.Exception.Message)"
    }
  } else {
    Write-AutostartLog "missing scripts\ops-autostart.ps1; ops services were not started"
  }
}

$bridgeUp = Test-Port 9400
Report "自媒体桥接 (9400)" $bridgeUp "scripts/ops-autostart.ps1"

$loopAlive = Test-PidFile (Join-Path $opsDir "loop.pid")
Report "运营循环" $loopAlive "scripts/ops-loop.mts，每 10 分钟"

$watchdogAlive = Test-PidFile (Join-Path $opsDir "watchdog.pid")
Report "保活看门狗" $watchdogAlive "scripts/ops-watchdog.mts，每 10 分钟"

# 4. 可选：应用本身
if ($App) {
  if (-not $Check -and -not (Test-Port 3000)) {
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "npm run dev > dev.log 2> dev.err.log" `
      -WorkingDirectory $root -WindowStyle Hidden
    Start-Sleep -Seconds 5
  }
  Report "应用 (3000)" (Test-Port 3000) "npm run dev"
}

Write-AutostartLog ("report: " + (($results | ForEach-Object { "$($_.服务)=$($_.状态)" }) -join "; "))

$results | Format-Table -AutoSize

$down = @($results | Where-Object { $_.状态 -eq "down" })
if ($down.Count -gt 0) {
  Write-Host ("未就绪：" + (($down | ForEach-Object { $_.服务 }) -join "、")) -ForegroundColor Yellow
  exit 1
}
Write-Host "全部就绪。" -ForegroundColor Green
exit 0
