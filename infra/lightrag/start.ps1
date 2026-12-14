# 启动 / 检查 LightRAG 链路：embedding 服务(9381) + lightrag-server(9621)
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File infra\lightrag\start.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File infra\lightrag\start.ps1 -Check
#   powershell -NoProfile -ExecutionPolicy Bypass -File infra\lightrag\start.ps1 -DryRun
#
# 幂等：端口已在监听时不重复启动。日志统一写 data\ops\。
# 必须设置 PYTHONUTF8 / PYTHONIOENCODING：stdout 被重定向到日志时，Python 默认
# 用 GBK 编码，启动横幅里的 emoji 会触发 UnicodeEncodeError 直接退出。

param(
  [switch]$Check,
  [switch]$DryRun
)

$ErrorActionPreference = "Continue"
$here = $PSScriptRoot
$root = Split-Path -Parent (Split-Path -Parent $here)
$opsDir = Join-Path $root "data\ops"
$python = Join-Path $here ".venv\Scripts\python.exe"
$server = Join-Path $here ".venv\Scripts\lightrag-server.exe"
$modelDir = Join-Path $here "models\bge-large-zh-v1.5"

$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"

function Test-Port {
  param([int]$Port)
  try {
    return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1)
  } catch {
    return $false
  }
}

$embeddingUp = Test-Port 9381
$lightragUp = Test-Port 9621

if ($Check) {
  Write-Host ("embedding 9381: {0}" -f $(if ($embeddingUp) { "up" } else { "down" }))
  Write-Host ("lightrag  9621: {0}" -f $(if ($lightragUp) { "up" } else { "down" }))
  if ($embeddingUp -and $lightragUp) { exit 0 }
  exit 1
}

if ($DryRun) {
  if ($embeddingUp) {
    Write-Host "embedding 9381 已在监听，将跳过。"
  } elseif (-not (Test-Path $python)) {
    Write-Host "缺少 $python；先创建 infra\lightrag\.venv。"
  } elseif (-not (Test-Path $modelDir)) {
    Write-Host "缺少 embedding 模型 $modelDir；不会启动 embedding。"
  } else {
    Write-Host "将启动 embedding: $python -m uvicorn embedding_server:app --host 127.0.0.1 --port 9381"
  }
  if ($lightragUp) {
    Write-Host "lightrag 9621 已在监听，将跳过。"
  } elseif (-not (Test-Path $server)) {
    Write-Host "缺少 $server；先安装 infra\lightrag\requirements.txt。"
  } else {
    Write-Host "将启动 lightrag: $server"
  }
  exit 0
}

if (-not (Test-Path $opsDir)) {
  New-Item -ItemType Directory -Path $opsDir -Force | Out-Null
}

function Start-Hidden {
  param(
    [string]$FilePath,
    [string[]]$Arguments,
    [string]$OutLog,
    [string]$ErrLog
  )
  Start-Process -FilePath $FilePath -ArgumentList $Arguments -WorkingDirectory $here `
    -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $opsDir $OutLog) `
    -RedirectStandardError (Join-Path $opsDir $ErrLog) `
    -ErrorAction SilentlyContinue | Out-Null
}

if (-not $embeddingUp) {
  if (-not (Test-Path $python)) {
    Write-Host "缺少 $python；跳过 embedding（先运行 npm run bootstrap）。" -ForegroundColor Yellow
  } elseif (-not (Test-Path $modelDir)) {
    Write-Host "缺少 embedding 模型 $modelDir；跳过 embedding。" -ForegroundColor Yellow
  } else {
    Start-Hidden -FilePath $python `
      -Arguments @("-m", "uvicorn", "embedding_server:app", "--host", "127.0.0.1", "--port", "9381") `
      -OutLog "embedding.out.log" -ErrLog "embedding.err.log"
    Write-Host "embedding 启动中：http://127.0.0.1:9381/health（日志 data\ops\embedding.*.log）"
  }
} else {
  Write-Host "embedding 9381 已在监听，跳过。"
}

if (-not $lightragUp) {
  if (-not (Test-Path $server)) {
    Write-Host "缺少 $server；跳过 lightrag（先运行 npm run bootstrap）。" -ForegroundColor Yellow
  } else {
    Start-Hidden -FilePath $server -Arguments @() -OutLog "lightrag.out.log" -ErrLog "lightrag.err.log"
    Write-Host "lightrag 启动中：http://127.0.0.1:9621/health（日志 data\ops\lightrag.*.log）"
  }
} else {
  Write-Host "lightrag 9621 已在监听，跳过。"
}

Write-Host "提示：首次启动加载模型可能需要几十秒；用 -Check 复核。"
exit 0
