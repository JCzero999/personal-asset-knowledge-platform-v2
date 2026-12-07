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
    docker compose -f "$root\infra\logto\docker-compose.yml" up -d | Out-Null
    docker compose -f "$root\infra\ragflow\docker-compose.yml" up -d | Out-Null
  } else {
    Write-Host "Docker 未运行：请先启动 Docker Desktop，再重跑本脚本。" -ForegroundColor Yellow
  }
}

Report "Logto (3001)" (Test-Port 3001) "docker: logto + logto-postgres"
Report "RAGFlow (9380)" (Test-Port 9380) "docker: ragflow-server / es / mysql / minio / redis"

# 2. LightRAG + embedding（本机 Python）
$lightragUp = Test-Port 9621
$embeddingUp = Test-Port 9381

if (-not $Check -and ((-not $lightragUp) -or (-not $embeddingUp))) {
  & "$root\infra\lightrag\start.ps1" | Out-Null
  Start-Sleep -Seconds 3
  $lightragUp = Test-Port 9621
  $embeddingUp = Test-Port 9381
}

Report "LightRAG embedding (9381)" $embeddingUp "infra/lightrag/start.ps1"
Report "LightRAG server (9621)" $lightragUp "infra/lightrag/start.ps1"

# 3. 自媒体桥接 + 运营循环（媒体模块自己拉起自己）
$node = (Get-Command node -ErrorAction SilentlyContinue).Source

function Test-PidFile([string]$file) {
  if (-not (Test-Path $file)) { return $false }
  $raw = Get-Content $file -ErrorAction SilentlyContinue | Select-Object -First 1
  $procId = 0
  if (-not [int]::TryParse($raw, [ref]$procId)) { return $false }
  return [bool](Get-Process -Id $procId -ErrorAction SilentlyContinue)
}

$opsDir = Join-Path $root "data\ops"
if (-not (Test-Path $opsDir)) { New-Item -ItemType Directory -Path $opsDir -Force | Out-Null }

$bridgeUp = Test-Port 9400
if (-not $Check -and -not $bridgeUp -and $node) {
  Start-Process -FilePath $node -ArgumentList "node_modules/tsx/dist/cli.mjs", "scripts/media-bridge.mts" `
    -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $opsDir "bridge.out.log") `
    -RedirectStandardError (Join-Path $opsDir "bridge.err.log")
  Start-Sleep -Seconds 4
  $bridgeUp = Test-Port 9400
}
Report "自媒体桥接 (9400)" $bridgeUp "scripts/media-bridge.mts"

$loopAlive = Test-PidFile (Join-Path $opsDir "loop.pid")
if (-not $Check -and -not $loopAlive -and $node) {
  Start-Process -FilePath $node -ArgumentList "node_modules/tsx/dist/cli.mjs", "scripts/ops-loop.mts" `
    -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $opsDir "loop.out.log") `
    -RedirectStandardError (Join-Path $opsDir "loop.err.log")
  Start-Sleep -Seconds 3
  $loopAlive = Test-PidFile (Join-Path $opsDir "loop.pid")
}
Report "运营循环" $loopAlive "scripts/ops-loop.mts，每 10 分钟"

# 3b. 保活看门狗：运营循环自己停了也能提醒。只检查心跳，告警状态单独存放。
$watchdogAlive = Test-PidFile (Join-Path $opsDir "watchdog.pid")
if (-not $Check -and -not $watchdogAlive -and $node) {
  Start-Process -FilePath $node -ArgumentList "node_modules/tsx/dist/cli.mjs", "scripts/ops-watchdog.mts" `
    -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $opsDir "watchdog.out.log") `
    -RedirectStandardError (Join-Path $opsDir "watchdog.err.log")
  Start-Sleep -Seconds 2
  $watchdogAlive = Test-PidFile (Join-Path $opsDir "watchdog.pid")
}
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

$results | Format-Table -AutoSize

$down = @($results | Where-Object { $_.状态 -eq "down" })
if ($down.Count -gt 0) {
  Write-Host ("未就绪：" + (($down | ForEach-Object { $_.服务 }) -join "、")) -ForegroundColor Yellow
  exit 1
}
Write-Host "全部就绪。" -ForegroundColor Green
exit 0
