<#
.SYNOPSIS
  新电脑一键初始化（Windows / PowerShell 5.1+）。

.DESCRIPTION
  在 git clone 之后运行一次，按顺序检查并准备：
    前置工具 → 依赖 → .env.local → infra/*/.env → Docker → LightRAG → 数据库
    → 生产构建 / next start / 媒体桥 / 运营循环 / 看门狗 → 自检汇总。

  默认生产模式：先 next build（源码未变且 .next 可用时跳过），再 next start。
  开发时用 -Dev 启动 next dev。生产模式避免 Next dev 渲染子进程长时间运行后
  崩溃、EPIPE 与 /workspace 500。

  幂等：已在运行的服务不会重复启动；已有配置不会被覆盖；不删 node_modules、
  不删 data/、不杀进程、不执行 docker compose down / -v。
  闲鱼相关容器与服务永远不启动。

.PARAMETER Check
  只检查，不修改任何文件、不启动任何进程。

.PARAMETER DryRun
  检查并打印“将会做什么”，不修改任何文件、不启动任何进程。

.PARAMETER SkipInstall
  跳过 node_modules 检查与 npm 安装。

.PARAMETER SkipDocker
  跳过 Docker Desktop 启动与 Logto / RAGFlow compose。

.PARAMETER SkipLightRag
  跳过 Python venv、embedding 模型与 LightRAG 启动。

.PARAMETER SkipModelDownload
  LightRAG venv 存在但 embedding 模型缺失时，不自动下载，只给出命令。

.PARAMETER SkipApp
  跳过应用服务（默认 3000）的检查、构建与启动。

.PARAMETER Dev
  开发模式：不构建，直接 next dev。只在改代码时使用；日常运行请用默认生产模式。

.PARAMETER SkipBuild
  生产模式下跳过 next build，直接使用现有 .next。没有 .next/BUILD_ID 时会失败，
  不会启动一个没有构建产物的 next start。

.PARAMETER ListenPort
  可选（别名 -AppPort）：覆盖应用端口（默认取 APP_URL 的端口，通常是 3000）。
  仅用于换端口验证或临时并存，不会修改 .env.local。

.PARAMETER SkipOps
  跳过媒体桥 / 运营循环 / 看门狗的检查与启动。

.PARAMETER SkipDoctor
  跳过最后的 npm run doctor 汇总。

.PARAMETER WaitSeconds
  Docker 引擎、应用健康检查等单步等待上限，默认 300 秒。

.PARAMETER DockerWaitSeconds
  docker compose 容器 healthy 等待上限，默认 600 秒。

.PARAMETER Python
  可选：用于创建 LightRAG venv 的 Python 可执行文件完整路径。
  默认先试 `py -3.12`，再试 `python`（要求 3.10–3.12）。

.EXAMPLE
  npm run bootstrap
  npm run bootstrap:check
  npm run bootstrap:dry-run

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bootstrap.ps1 -SkipDocker -SkipLightRag
#>
[CmdletBinding()]
param(
  [switch]$Check,
  [switch]$DryRun,
  [switch]$SkipInstall,
  [switch]$SkipDocker,
  [switch]$SkipLightRag,
  [switch]$SkipModelDownload,
  [switch]$SkipApp,
  [switch]$SkipOps,
  [switch]$SkipDoctor,
  [switch]$Dev,
  [switch]$SkipBuild,
  [Alias("AppPort")]
  [int]$ListenPort = 0,
  [int]$WaitSeconds = 300,
  [int]$DockerWaitSeconds = 600,
  [string]$Python = ""
)

$ErrorActionPreference = "Continue"
try {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $OutputEncoding = [System.Text.Encoding]::UTF8
} catch {}

# Python 子进程统一 UTF-8，避免 GBK 控制台把启动横幅里的 emoji 变成
# UnicodeEncodeError（详见 docs/ONBOARDING_AGENT.md §4.10）。
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"

$script:Root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$script:OpsDir = Join-Path $script:Root "data\ops"
$script:LogFile = Join-Path $script:OpsDir "bootstrap.log"

if ($Check) {
  $script:Mode = "check"
} elseif ($DryRun) {
  $script:Mode = "dry-run"
} else {
  $script:Mode = "apply"
}
$script:CanWrite = ($script:Mode -eq "apply")
$script:Results = @()
$script:Env = @{}
$script:NodeExe = ""
$script:NpmCmd = ""
$script:DockerCli = ""
$script:DockerDesktop = ""
$script:DbPath = ""

function Write-LogLine {
  param([string]$Message)
  if (-not $script:CanWrite) { return }
  try {
    if (-not (Test-Path $script:OpsDir)) {
      New-Item -ItemType Directory -Path $script:OpsDir -Force | Out-Null
    }
    Add-Content -Path $script:LogFile -Value ("{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message) -Encoding UTF8
  } catch {}
}

function Add-Result {
  param(
    [string]$Step,
    [string]$Status,
    [string]$Detail
  )
  $script:Results += [pscustomobject]@{ 步骤 = $Step; 状态 = $Status; 说明 = $Detail }
  $color = "Gray"
  if ($Status -eq "OK") { $color = "Green" }
  elseif ($Status -eq "WARN") { $color = "Yellow" }
  elseif ($Status -eq "FAIL") { $color = "Red" }
  elseif ($Status -eq "PLAN") { $color = "Cyan" }
  elseif ($Status -eq "SKIP") { $color = "DarkGray" }
  Write-Host ("[{0}] {1} · {2}" -f $Status, $Step, $Detail) -ForegroundColor $color
  Write-LogLine ("[{0}] {1} · {2}" -f $Status, $Step, $Detail)
}

function Write-Section {
  param([string]$Title)
  Write-Host ""
  Write-Host ("── " + $Title + " ──") -ForegroundColor White
  Write-LogLine ("== " + $Title)
}

function Write-Plan {
  param([string]$Step, [string]$Detail)
  Add-Result $Step "PLAN" $Detail
}

function Test-Port {
  param([int]$Port)
  try {
    $conn = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
    return [bool]$conn
  } catch {
    return $false
  }
}

function Get-PortOwner {
  param([int]$Port)
  try {
    $conn = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $conn) { return "" }
    $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
    if ($proc) { return ("pid {0} {1}" -f $proc.Id, $proc.ProcessName) }
    return ("pid {0}" -f $conn.OwningProcess)
  } catch {
    return ""
  }
}

function Get-HttpStatus {
  param(
    [string]$Url,
    [hashtable]$Headers = @{},
    [int]$TimeoutSec = 5
  )
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -Headers $Headers -TimeoutSec $TimeoutSec -ErrorAction Stop
    return [int]$response.StatusCode
  } catch {
    try {
      if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
        return [int]$_.Exception.Response.StatusCode
      }
    } catch {}
    return 0
  }
}

function Get-AppHealth {
  param([string]$BaseUrl)
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri ($BaseUrl.TrimEnd("/") + "/api/health") -TimeoutSec 15 -ErrorAction Stop
    $text = [string]$response.Content
    $ok = ($response.StatusCode -eq 200 -and $text -match '"status"\s*:\s*"ok"')
    return [pscustomobject]@{ Ok = $ok; Status = [int]$response.StatusCode; Detail = $text }
  } catch {
    return [pscustomobject]@{ Ok = $false; Status = 0; Detail = $_.Exception.Message }
  }
}

function Wait-ForPort {
  param([int]$Port, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Port $Port) { return $true }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Wait-ForHttp {
  param([string]$Url, [int]$Seconds, [hashtable]$Headers = @{})
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $status = Get-HttpStatus -Url $Url -Headers $Headers -TimeoutSec 3
    if ($status -ge 200 -and $status -lt 400) { return $true }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Wait-ForApp {
  param([string]$BaseUrl, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $health = Get-AppHealth $BaseUrl
    if ($health.Ok) { return $health }
    Start-Sleep -Seconds 3
  }
  return (Get-AppHealth $BaseUrl)
}

function Read-EnvFile {
  param([string]$Path)
  $map = @{}
  if (-not (Test-Path $Path)) { return $map }
  foreach ($line in (Get-Content -Path $Path -ErrorAction SilentlyContinue)) {
    $trimmed = ([string]$line).Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
    $match = [regex]::Match($trimmed, '^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$')
    if (-not $match.Success) { continue }
    $value = $match.Groups[2].Value.Trim()
    if ($value.Length -ge 2) {
      $first = $value.Substring(0, 1)
      $last = $value.Substring($value.Length - 1, 1)
      if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
        $value = $value.Substring(1, $value.Length - 2)
      }
    }
    $map[$match.Groups[1].Value] = $value
  }
  return $map
}

function Get-EnvValue {
  param($Map, [string]$Key)
  if ($null -ne $Map -and $Map.ContainsKey($Key)) { return [string]$Map[$Key] }
  return ""
}

function Get-NewestSourceTime {
  # 影响 next build 产物的源码目录与根配置。测试、脚本、data 不参与判断，
  # 避免改测试或写日志触发无意义的重建。
  $roots = @("src", "public", "drizzle")
  $newest = [datetime]::MinValue
  foreach ($rel in $roots) {
    $dir = Join-Path $script:Root $rel
    if (-not (Test-Path $dir)) { continue }
    $items = Get-ChildItem -LiteralPath $dir -Recurse -File -Force -ErrorAction SilentlyContinue
    foreach ($item in $items) {
      if ($item.LastWriteTimeUtc -gt $newest) { $newest = $item.LastWriteTimeUtc }
    }
  }
  $configs = @(
    "package.json", "package-lock.json", "next.config.js", "next.config.mjs",
    "next.config.ts", "tsconfig.json", "middleware.ts", "middleware.js",
    "instrumentation.ts", "instrumentation.js", ".env.local"
  )
  foreach ($rel in $configs) {
    $file = Join-Path $script:Root $rel
    if (-not (Test-Path $file)) { continue }
    $item = Get-Item -LiteralPath $file -ErrorAction SilentlyContinue
    if ($item -and $item.LastWriteTimeUtc -gt $newest) { $newest = $item.LastWriteTimeUtc }
  }
  return $newest
}

function Get-BuildState {
  $buildIdPath = Join-Path $script:Root ".next\BUILD_ID"
  if (-not (Test-Path $buildIdPath)) {
    return [pscustomobject]@{
      Exists = $false
      Stale = $true
      Reason = "缺少 .next\BUILD_ID"
      BuildTime = $null
    }
  }
  $buildTime = (Get-Item -LiteralPath $buildIdPath).LastWriteTimeUtc
  $newest = Get-NewestSourceTime
  if ($newest -ne [datetime]::MinValue -and $newest -gt $buildTime) {
    return [pscustomobject]@{
      Exists = $true
      Stale = $true
      Reason = ("源码 {0:yyyy-MM-dd HH:mm:ss} 晚于构建 {1:yyyy-MM-dd HH:mm:ss}" -f $newest.ToLocalTime(), $buildTime.ToLocalTime())
      BuildTime = $buildTime
    }
  }
  return [pscustomobject]@{
    Exists = $true
    Stale = $false
    Reason = ("构建时间 {0:yyyy-MM-dd HH:mm:ss}" -f $buildTime.ToLocalTime())
    BuildTime = $buildTime
  }
}

function Convert-ToVersion {
  param([string]$Text)
  if (-not $Text) { return $null }
  $clean = $Text.Trim()
  if ($clean.StartsWith("v")) { $clean = $clean.Substring(1) }
  try { return [version]$clean } catch { return $null }
}

function Find-Executable {
  param([string]$Name, [string[]]$Fallbacks = @())
  $command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  foreach ($candidate in $Fallbacks) {
    if ($candidate -and (Test-Path $candidate)) { return $candidate }
  }
  return ""
}

function Find-DockerDesktop {
  $candidates = @()
  if ($env:ProgramFiles) {
    $candidates += (Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe")
  }
  $programFilesX86 = [Environment]::GetEnvironmentVariable("ProgramFiles(x86)")
  if ($programFilesX86) {
    $candidates += (Join-Path $programFilesX86 "Docker\Docker\Docker Desktop.exe")
  }
  if ($env:LOCALAPPDATA) {
    $candidates += (Join-Path $env:LOCALAPPDATA "Docker\Docker Desktop.exe")
    $candidates += (Join-Path $env:LOCALAPPDATA "Programs\DockerDesktop\Docker Desktop.exe")
  }
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path $candidate)) { return $candidate }
  }
  try {
    $registry = Get-ItemProperty "HKLM:\SOFTWARE\Docker Inc.\Docker\1.0" -ErrorAction SilentlyContinue
    if ($registry -and $registry.AppPath -and (Test-Path $registry.AppPath)) {
      return [string]$registry.AppPath
    }
  } catch {}
  return ""
}

function Invoke-Logged {
  param(
    [string]$FilePath,
    [string[]]$Arguments,
    [string]$LogName
  )
  if (-not (Test-Path $script:OpsDir)) {
    New-Item -ItemType Directory -Path $script:OpsDir -Force | Out-Null
  }
  $logPath = Join-Path $script:OpsDir $LogName
  Write-Host ("  > {0} {1}" -f $FilePath, ($Arguments -join " ")) -ForegroundColor DarkGray
  Write-LogLine ("run: $FilePath $($Arguments -join ' ')")
  & $FilePath @Arguments 2>&1 | Tee-Object -FilePath $logPath | ForEach-Object { Write-Host ([string]$_) }
  $code = $LASTEXITCODE
  Write-LogLine ("exit: $code (log: $logPath)")
  return $code
}

function Start-Background {
  param(
    [string]$FilePath,
    [string[]]$Arguments,
    [string]$OutLog,
    [string]$ErrLog
  )
  if (-not (Test-Path $script:OpsDir)) {
    New-Item -ItemType Directory -Path $script:OpsDir -Force | Out-Null
  }
  $outPath = Join-Path $script:OpsDir $OutLog
  $errPath = Join-Path $script:OpsDir $ErrLog
  Write-Host ("  > start {0} {1}" -f $FilePath, ($Arguments -join " ")) -ForegroundColor DarkGray
  Write-LogLine ("start: $FilePath $($Arguments -join ' ') -> $outPath")
  try {
    return Start-Process -FilePath $FilePath -ArgumentList $Arguments -WorkingDirectory $script:Root `
      -WindowStyle Hidden -RedirectStandardOutput $outPath -RedirectStandardError $errPath `
      -PassThru -ErrorAction Stop
  } catch {
    Write-LogLine ("start failed: $($_.Exception.Message)")
    return $null
  }
}

function Test-DockerEngine {
  if (-not $script:DockerCli) { return $false }
  & $script:DockerCli info --format "{{.ServerVersion}}" 2>$null | Out-Null
  return ($LASTEXITCODE -eq 0)
}

function Get-ContainerState {
  param([string]$Name)
  if (-not $script:DockerCli) { return "no-docker" }
  $output = & $script:DockerCli inspect --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' $Name 2>$null
  if ($LASTEXITCODE -ne 0) { return "missing" }
  $text = [string]($output | Select-Object -First 1)
  if (-not $text) { return "missing" }
  return $text
}

function Wait-Containers {
  param([string[]]$Names, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  $last = @{}
  while ((Get-Date) -lt $deadline) {
    $all = $true
    $parts = @()
    foreach ($name in $Names) {
      $state = Get-ContainerState $name
      $last[$name] = $state
      $parts += ("$name=$state")
      $split = $state.Split("|")
      $status = $split[0]
      $health = "none"
      if ($split.Length -gt 1) { $health = $split[1] }
      $ok = ($status -eq "running" -and ($health -eq "healthy" -or $health -eq "none"))
      if (-not $ok) { $all = $false }
    }
    if ($all) {
      return [pscustomobject]@{ Ok = $true; Detail = ($parts -join "; ") }
    }
    Start-Sleep -Seconds 5
  }
  $detailParts = @()
  foreach ($name in $Names) {
    $detailParts += ("$name=$($last[$name])")
  }
  return [pscustomobject]@{ Ok = $false; Detail = ($detailParts -join "; ") }
}

function Test-PidFile {
  param([string]$File, [string]$ScriptName = "")
  if (-not (Test-Path $File)) { return $false }
  $raw = Get-Content -Path $File -ErrorAction SilentlyContinue | Select-Object -First 1
  $processId = 0
  if (-not [int]::TryParse(([string]$raw).Trim(), [ref]$processId)) { return $false }
  $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
  if (-not $process) { return $false }
  if (-not $ScriptName) { return $true }
  try {
    $info = Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction Stop
    if ($info -and $info.CommandLine -and ($info.CommandLine -notlike "*$ScriptName*")) {
      return $false
    }
  } catch {}
  return $true
}

function Get-OpsStatus {
  $bridgeDetail = "down"
  if (Test-Port 9400) {
    $token = Get-EnvValue $script:Env "MEDIA_BRIDGE_TOKEN"
    if ($token) {
      $status = Get-HttpStatus -Url "http://127.0.0.1:9400/health" -Headers @{ Authorization = "Bearer $token" }
      if ($status -eq 200) { $bridgeDetail = "up (health 200)" }
      else { $bridgeDetail = "port up, health $status" }
    } else {
      $bridgeDetail = "port up, token missing"
    }
  }
  $loop = Test-PidFile (Join-Path $script:OpsDir "loop.pid") "ops-loop.mts"
  $watchdog = Test-PidFile (Join-Path $script:OpsDir "watchdog.pid") "ops-watchdog.mts"
  $statusAge = -1
  $statusFile = Join-Path $script:OpsDir "status.json"
  if (Test-Path $statusFile) {
    $statusAge = [math]::Round(((Get-Date) - (Get-Item $statusFile).LastWriteTime).TotalMinutes, 1)
  }
  return [pscustomobject]@{
    Bridge = $bridgeDetail
    Loop = $loop
    Watchdog = $watchdog
    StatusAgeMinutes = $statusAge
  }
}

function Resolve-DbPath {
  $fromProcess = [Environment]::GetEnvironmentVariable("DATABASE_PATH")
  if ($fromProcess -and $fromProcess.Trim()) {
    $raw = $fromProcess.Trim()
    if ([System.IO.Path]::IsPathRooted($raw)) { return $raw }
    return [System.IO.Path]::GetFullPath((Join-Path $script:Root $raw))
  }
  $fromFile = Get-EnvValue $script:Env "DATABASE_PATH"
  if ($fromFile) {
    if ([System.IO.Path]::IsPathRooted($fromFile)) { return $fromFile }
    return [System.IO.Path]::GetFullPath((Join-Path $script:Root $fromFile))
  }
  return (Join-Path $script:Root "data\app.db")
}

function Invoke-DbCheck {
  param([switch]$ExpectReady)
  $checkScript = Join-Path $script:Root "scripts\bootstrap-db-check.mjs"
  if (-not (Test-Path $checkScript)) {
    return [pscustomobject]@{ Code = 1; Text = "缺少 scripts\bootstrap-db-check.mjs" }
  }
  if (-not $script:NodeExe) {
    return [pscustomobject]@{ Code = 1; Text = "node 不可用" }
  }
  $arguments = @($checkScript)
  if ($ExpectReady) { $arguments += "--expect-ready" }
  if ($script:CanWrite) {
    $logPath = Join-Path $script:OpsDir "db-check.log"
    $output = & $script:NodeExe @arguments 2>&1 | Tee-Object -FilePath $logPath
  } else {
    $output = & $script:NodeExe @arguments 2>&1
  }
  $code = $LASTEXITCODE
  $text = ($output | Out-String).Trim()
  return [pscustomobject]@{ Code = $code; Text = $text }
}

function Show-Tail {
  param([string]$Text, [int]$Lines = 30)
  $all = [regex]::Split($Text, "\r?\n")
  $start = [Math]::Max(0, $all.Length - $Lines)
  for ($i = $start; $i -lt $all.Length; $i++) {
    if ($all[$i]) { Write-Host ("  " + $all[$i]) }
  }
}

function Invoke-Doctor {
  $tsx = Join-Path $script:Root "node_modules\tsx\dist\cli.mjs"
  if (-not (Test-Path $tsx) -or -not $script:NodeExe) {
    return [pscustomobject]@{ Code = -1; Text = "node_modules/tsx 未安装" }
  }
  $arguments = @($tsx, "scripts/doctor.mts")
  if ($script:CanWrite) {
    $logPath = Join-Path $script:OpsDir "doctor.log"
    $output = & $script:NodeExe @arguments 2>&1 | Tee-Object -FilePath $logPath
  } else {
    $output = & $script:NodeExe @arguments 2>&1
  }
  $code = $LASTEXITCODE
  $text = ($output | Out-String).Trim()
  return [pscustomobject]@{ Code = $code; Text = $text }
}

function Find-LightRagPython {
  if ($Python) {
    if (Test-Path $Python) {
      return [pscustomobject]@{ Exe = $Python; Args = @() }
    }
    Write-Host ("  ! -Python 指定的文件不存在：{0}" -f $Python) -ForegroundColor Yellow
  }
  $pyLauncher = Get-Command py.exe -ErrorAction SilentlyContinue
  if ($pyLauncher) {
    & $pyLauncher.Source -3.12 -c "import sys" 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
      return [pscustomobject]@{ Exe = $pyLauncher.Source; Args = @("-3.12") }
    }
  }
  $pythonCmd = Get-Command python.exe -ErrorAction SilentlyContinue
  if ($pythonCmd) {
    $versionText = & $pythonCmd.Source -c "import sys; print('.'.join(map(str, sys.version_info[:2])))" 2>$null
    $version = Convert-ToVersion ([string]$versionText).Trim()
    if ($version -and $version -ge [version]"3.10" -and $version -le [version]"3.12.99") {
      return [pscustomobject]@{ Exe = $pythonCmd.Source; Args = @() }
    }
  }
  return $null
}

function Invoke-PipInstall {
  param([string]$VenvPython, [string]$Requirements)
  return (Invoke-Logged -FilePath $VenvPython -Arguments @("-m", "pip", "install", "--disable-pip-version-check", "-r", $Requirements) -LogName "lightrag-pip.log")
}

function Invoke-ModelDownload {
  param([string]$VenvPython, [string]$ModelDir)
  $escaped = $ModelDir.Replace("'", "''")
  $code = @"
from huggingface_hub import snapshot_download
snapshot_download(repo_id='BAAI/bge-large-zh-v1.5', local_dir=r'$escaped')
print('model ready:', r'$escaped')
"@
  Write-Host "  > 下载 BAAI/bge-large-zh-v1.5（首次约 1.3 GB，可用 HF_ENDPOINT 镜像）" -ForegroundColor DarkGray
  Write-LogLine ("download embedding model to $ModelDir")
  & $VenvPython -c $code 2>&1 | Tee-Object -FilePath (Join-Path $script:OpsDir "lightrag-model.log") | ForEach-Object { Write-Host ([string]$_) }
  return $LASTEXITCODE
}

# ───────────────────────────── 启动 ─────────────────────────────

Write-Host ""
Write-Host "PAKP bootstrap" -ForegroundColor Cyan
Write-Host ("模式：{0}（check=只读，dry-run=只打印计划，apply=执行）" -f $script:Mode)
Write-Host ("仓库：{0}" -f $script:Root)
if ($script:CanWrite) {
  if (-not (Test-Path $script:OpsDir)) {
    New-Item -ItemType Directory -Path $script:OpsDir -Force | Out-Null
  }
  Write-LogLine ("bootstrap begin mode=$($script:Mode) root=$($script:Root)")
}

if (-not (Test-Path (Join-Path $script:Root "package.json"))) {
  Add-Result "仓库" "FAIL" "当前目录不是项目根目录（找不到 package.json）：$($script:Root)"
  Write-Host "bootstrap 已中止。" -ForegroundColor Red
  exit 1
}
Set-Location -Path $script:Root
Add-Result "仓库" "OK" $script:Root

# ───────────────────────────── 1. 前置检查 ─────────────────────────────

Write-Section "1/9 前置检查"

$nodeVersionText = ""
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if ($nodeCmd) {
  $script:NodeExe = $nodeCmd.Source
  $nodeVersionText = (& $script:NodeExe --version 2>$null | Select-Object -First 1)
  $nodeVersion = Convert-ToVersion ([string]$nodeVersionText)
  if ($nodeVersion -and $nodeVersion -ge [version]"20.9.0") {
    Add-Result "Node" "OK" ("$nodeVersionText（要求 >= 20.9）")
  } else {
    Add-Result "Node" "FAIL" ("$nodeVersionText 低于 20.9；安装 Node 20 LTS 或更高：https://nodejs.org/en/download")
  }
} else {
  Add-Result "Node" "FAIL" "未找到 node.exe；安装 Node 20 LTS 或更高：https://nodejs.org/en/download"
}

$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if ($npmCmd) {
  $script:NpmCmd = $npmCmd.Source
  $npmVersion = (& $script:NpmCmd --version 2>$null | Select-Object -First 1)
  Add-Result "npm" "OK" ([string]$npmVersion)
} else {
  Add-Result "npm" "FAIL" "未找到 npm.cmd；重新安装 Node.js 时会自带 npm"
}

$gitCmd = Get-Command git.exe -ErrorAction SilentlyContinue
if ($gitCmd) {
  $gitVersion = (& $gitCmd.Source --version 2>$null | Select-Object -First 1)
  Add-Result "git" "OK" ([string]$gitVersion)
} else {
  Add-Result "git" "FAIL" "未找到 git.exe；安装 Git for Windows：https://git-scm.com/download/win"
}

$executionPolicy = "Unknown"
try {
  $executionPolicy = [string](Get-ExecutionPolicy -Scope CurrentUser)
} catch {}
if ($executionPolicy -in @("Restricted", "AllSigned")) {
  Add-Result "PowerShell 执行策略" "WARN" ("CurrentUser={0}；npm run bootstrap 用 -ExecutionPolicy Bypass，不受影响；直接运行 .ps1 前可执行 Set-ExecutionPolicy -Scope CurrentUser RemoteSigned" -f $executionPolicy)
} else {
  Add-Result "PowerShell 执行策略" "OK" ("CurrentUser={0}" -f $executionPolicy)
}

$script:DockerCli = Find-Executable -Name "docker.exe" -Fallbacks @(
  (Join-Path $env:LOCALAPPDATA "Programs\DockerDesktop\resources\bin\docker.exe"),
  (Join-Path $env:ProgramFiles "Docker\Docker\resources\bin\docker.exe")
)
$script:DockerDesktop = Find-DockerDesktop
if ($script:DockerCli) {
  $dockerVersion = (& $script:DockerCli --version 2>$null | Select-Object -First 1)
  Add-Result "Docker CLI" "OK" ([string]$dockerVersion)
} else {
  Add-Result "Docker CLI" "WARN" "未找到 docker.exe；Logto / RAGFlow 将跳过，应用仍可降级运行。安装：https://www.docker.com/products/docker-desktop/"
}
if ($script:DockerDesktop) {
  Add-Result "Docker Desktop" "OK" $script:DockerDesktop
} else {
  Add-Result "Docker Desktop" "WARN" "未找到 Docker Desktop.exe；需要内容底座时安装：https://www.docker.com/products/docker-desktop/"
}

$lightragVenvPython = Join-Path $script:Root "infra\lightrag\.venv\Scripts\python.exe"
$lightragServerExe = Join-Path $script:Root "infra\lightrag\.venv\Scripts\lightrag-server.exe"
if ((Test-Path $lightragVenvPython) -and (Test-Path $lightragServerExe)) {
  Add-Result "Python / LightRAG venv" "OK" ("已存在：{0}" -f $lightragVenvPython)
} else {
  $pythonInfo = Find-LightRagPython
  if ($pythonInfo) {
    $pythonVersion = (& $pythonInfo.Exe @($pythonInfo.Args + @("-c", "import sys; print(sys.version)")) 2>$null | Select-Object -First 1)
    Add-Result "Python / LightRAG venv" "WARN" ("未创建 venv；可用 Python：{0} {1}（LightRAG 需要 3.10–3.12）" -f $pythonInfo.Exe, $pythonVersion)
  } else {
    Add-Result "Python / LightRAG venv" "WARN" "未找到 Python 3.10–3.12；LightRAG 将跳过。安装 Python 3.12：https://www.python.org/downloads/windows/"
  }
}

$portList = @(3000, 3001, 3002, 9380, 9381, 9400, 9621, 18080, 9000)
$portParts = @()
$portBusy = 0
foreach ($port in $portList) {
  if (Test-Port $port) {
    $portBusy++
    $owner = Get-PortOwner $port
    if ($owner) { $portParts += ("{0}=up({1})" -f $port, $owner) }
    else { $portParts += ("{0}=up" -f $port) }
  } else {
    $portParts += ("{0}=down" -f $port)
  }
}
$portDetail = ($portParts -join "; ") + "；9000 是闲鱼工具端口，bootstrap 永不启动它"
if ($portBusy -gt 0) {
  Add-Result "端口" "WARN" $portDetail
} else {
  Add-Result "端口" "OK" $portDetail
}

# ───────────────────────────── 2. 依赖 ─────────────────────────────

Write-Section "2/9 Node 依赖"

$requiredDeps = @(
  "node_modules\next\dist\bin\next",
  "node_modules\tsx\dist\cli.mjs",
  "node_modules\better-sqlite3\package.json",
  "node_modules\typescript\bin\tsc",
  "node_modules\vitest\vitest.mjs"
)
function Get-MissingDeps {
  $missing = @()
  foreach ($relative in $requiredDeps) {
    if (-not (Test-Path (Join-Path $script:Root $relative))) { $missing += $relative }
  }
  return $missing
}

$missingDeps = Get-MissingDeps
if ($missingDeps.Count -eq 0) {
  Add-Result "npm 依赖" "OK" "关键依赖已安装（不重装、不删 node_modules）"
} elseif ($SkipInstall) {
  Add-Result "npm 依赖" "SKIP" ("已指定 -SkipInstall；缺少：" + ($missingDeps -join "、"))
} else {
  $hasNodeModules = Test-Path (Join-Path $script:Root "node_modules")
  if (-not $script:NpmCmd) {
    Add-Result "npm 依赖" "FAIL" "npm 不可用，无法安装依赖"
  } elseif ($script:Mode -eq "check") {
    Add-Result "npm 依赖" "FAIL" ("缺少关键依赖；运行 npm run bootstrap 安装（新机器用 npm ci --ignore-scripts）")
  } elseif ($script:Mode -eq "dry-run") {
    if ($hasNodeModules) {
      Write-Plan "npm 依赖" "将运行 npm install --ignore-scripts（保留现有 node_modules，不编译原生模块）"
    } else {
      Write-Plan "npm 依赖" "将运行 npm ci --ignore-scripts（不编译原生模块，使用包内预编译二进制）"
    }
  } else {
    if ($hasNodeModules) {
      Add-Result "npm 依赖" "WARN" "node_modules 存在但关键包缺失；运行 npm install --ignore-scripts（不删除现有目录、不编译原生模块）"
      $code = Invoke-Logged -FilePath $script:NpmCmd -Arguments @("install", "--ignore-scripts", "--no-audit", "--no-fund") -LogName "npm-install.log"
    } else {
      Add-Result "npm 依赖" "WARN" "node_modules 不存在；运行 npm ci --ignore-scripts（不编译原生模块，使用包内预编译二进制）"
      $code = Invoke-Logged -FilePath $script:NpmCmd -Arguments @("ci", "--ignore-scripts", "--no-audit", "--no-fund") -LogName "npm-ci.log"
    }
    if ($code -ne 0) {
      Add-Result "npm 依赖" "FAIL" ("npm 安装退出码 $code；日志 data\ops\npm-*.log。不要删 node_modules，先看 docs/ONBOARDING_AGENT.md §4.7")
    }
  }
}

$finalMissing = Get-MissingDeps
if ($finalMissing.Count -eq 0) {
  if ($script:NodeExe) {
    Push-Location $script:Root
    try {
      & $script:NodeExe -e "require('better-sqlite3'); console.log('better-sqlite3 ok')" 2>&1 | Out-Null
      if ($LASTEXITCODE -eq 0) {
        Add-Result "better-sqlite3" "OK" "原生模块可加载（未编译、未重建）"
      } else {
        Add-Result "better-sqlite3" "WARN" "无法 require；不要删 node_modules。可用 npm install 重试，仍失败见 §4.7"
      }
    } finally {
      Pop-Location
    }
  }
} elseif (-not $SkipInstall) {
  Add-Result "npm 依赖" "FAIL" ("安装后仍缺少：" + ($finalMissing -join "、"))
}

# ───────────────────────────── 3. .env.local ─────────────────────────────

Write-Section "3/9 应用配置 .env.local"

$envLocalPath = Join-Path $script:Root ".env.local"
$envExamplePath = Join-Path $script:Root ".env.example"
if (Test-Path $envLocalPath) {
  Add-Result ".env.local" "OK" "已存在；不覆盖"
} elseif (-not (Test-Path $envExamplePath)) {
  Add-Result ".env.local" "FAIL" "缺少 .env.local 与 .env.example，无法生成模板"
} elseif ($script:Mode -eq "check") {
  Add-Result ".env.local" "FAIL" "缺少 .env.local；bootstrap 会从 .env.example 复制（只含占位符，不写真实密钥）"
} elseif ($script:Mode -eq "dry-run") {
  Write-Plan ".env.local" "将从 .env.example 复制为 .env.local；不写真实密钥，不覆盖已有文件"
} else {
  try {
    Copy-Item -Path $envExamplePath -Destination $envLocalPath -ErrorAction Stop
    Add-Result ".env.local" "OK" "已从 .env.example 复制；只含占位符，真实值由主人填写"
  } catch {
    Add-Result ".env.local" "FAIL" ("复制失败：{0}" -f $_.Exception.Message)
  }
}

if (Test-Path $envLocalPath) {
  $script:Env = Read-EnvFile $envLocalPath
} else {
  $script:Env = @{}
}

$authMode = Get-EnvValue $script:Env "AUTH_MODE"
if ($authMode -in @("mock", "logto")) {
  Add-Result "AUTH_MODE" "OK" $authMode
} else {
  Add-Result "AUTH_MODE" "WARN" ("当前为「{0}」；只能是 mock 或 logto" -f $authMode)
}

$requiredEnvKeys = @("APP_URL", "AUTH_MODE", "SETTINGS_ENC_KEY", "MEDIA_BRIDGE_TOKEN")
if ($authMode -eq "logto") {
  $requiredEnvKeys += @("LOGTO_ENDPOINT", "LOGTO_APP_ID", "LOGTO_APP_SECRET", "LOGTO_COOKIE_SECRET")
}
$missingEnvKeys = @()
foreach ($key in $requiredEnvKeys) {
  if (-not (Get-EnvValue $script:Env $key)) { $missingEnvKeys += $key }
}
if ($missingEnvKeys.Count -eq 0) {
  Add-Result "必需配置键" "OK" ("{0} 个键都有值（只查存在性，不打印值）" -f $requiredEnvKeys.Count)
} else {
  $envStatus = "WARN"
  if ($script:Mode -eq "check") { $envStatus = "FAIL" }
  Add-Result "必需配置键" $envStatus ("缺少：" + ($missingEnvKeys -join "、") + "；填写说明见 docs/ONBOARDING_AGENT.md §2.2")
}

$recommendedEnvKeys = @("OPS_OWNER_SUB", "ADMIN_SUBS")
$missingRecommended = @()
foreach ($key in $recommendedEnvKeys) {
  if (-not (Get-EnvValue $script:Env $key)) { $missingRecommended += $key }
}
if ($missingRecommended.Count -eq 0) {
  Add-Result "运营主人 / 管理员引导" "OK" "OPS_OWNER_SUB 与 ADMIN_SUBS 已配置"
} else {
  Add-Result "运营主人 / 管理员引导" "WARN" ("缺少：" + ($missingRecommended -join "、") + "；ops-loop 需要 active 的 owner/admin sub，新库首次登录后执行 npm run admin:grant")
}

if ((Get-EnvValue $script:Env "OPENAI_API_KEY") -eq "sk-your-api-key-here") {
  Add-Result "模型 API Key" "WARN" "仍是 .env.example 的占位符；在「系统 → 大模型」或 .env.local 填真实值，不要提交"
}
$optionalGroups = @(
  @{ Label = "RAGFlow"; Keys = @("RAGFLOW_BASE_URL", "RAGFLOW_API_KEY"); Effect = "上传 / 解析 / 检索降级" },
  @{ Label = "LightRAG"; Keys = @("LIGHTRAG_BASE_URL"); Effect = "图谱页显示未连接" },
  @{ Label = "闲鱼工具"; Keys = @("XIANYU_BRIDGE_BASE_URL"); Effect = "订单同步与商品读取降级（且默认永久暂停）" }
)
foreach ($group in $optionalGroups) {
  $missing = @()
  foreach ($key in $group.Keys) {
    if (-not (Get-EnvValue $script:Env $key)) { $missing += $key }
  }
  if ($missing.Count -eq 0) {
    Add-Result ($group.Label + " 配置") "OK" "地址键已配置"
  } else {
    Add-Result ($group.Label + " 配置") "SKIP" ("未配置 {0}；{1}" -f ($missing -join "、"), $group.Effect)
  }
}

# ───────────────────────────── 4. infra/*/.env ─────────────────────────────

Write-Section "4/9 Docker 配置模板"

$infraTargets = @("logto", "ragflow", "lightrag")
$createdInfraEnv = @()
foreach ($name in $infraTargets) {
  $dir = Join-Path $script:Root ("infra\" + $name)
  if (-not (Test-Path $dir)) {
    Add-Result ("infra/" + $name) "SKIP" "目录不存在"
    continue
  }
  $envFile = Join-Path $dir ".env"
  $exampleFile = Join-Path $dir ".env.example"
  if (Test-Path $envFile) {
    Add-Result ("infra/" + $name + "/.env") "OK" "已存在；不覆盖"
  } elseif (-not (Test-Path $exampleFile)) {
    Add-Result ("infra/" + $name + "/.env") "WARN" "缺少 .env 与 .env.example"
  } elseif ($script:Mode -eq "check") {
    Add-Result ("infra/" + $name + "/.env") "WARN" "缺少；bootstrap 会从 .env.example 复制（占位密码只用于本机）"
  } elseif ($script:Mode -eq "dry-run") {
    Write-Plan ("infra/" + $name + "/.env") "将从 .env.example 复制；不覆盖已有文件"
  } else {
    try {
      Copy-Item -Path $exampleFile -Destination $envFile -ErrorAction Stop
      $createdInfraEnv += $name
      Add-Result ("infra/" + $name + "/.env") "OK" "已从 .env.example 复制；首次部署前建议把 change-me-* 改成随机值（不要提交）"
    } catch {
      Add-Result ("infra/" + $name + "/.env") "FAIL" ("复制失败：{0}" -f $_.Exception.Message)
    }
  }
}
if ($createdInfraEnv.Count -gt 0) {
  Write-LogLine ("created infra env: " + ($createdInfraEnv -join ", "))
}

# ───────────────────────────── 5. Docker ─────────────────────────────

Write-Section "5/9 Docker：Logto / RAGFlow"

if ($SkipDocker) {
  Add-Result "Docker" "SKIP" "已指定 -SkipDocker"
} elseif (-not $script:DockerCli) {
  Add-Result "Docker" "WARN" "没有 docker.exe；跳过 Logto / RAGFlow（应用仍可降级运行）"
} else {
  $dockerRunning = Test-DockerEngine
  if (-not $dockerRunning) {
    if (-not $script:DockerDesktop) {
      Add-Result "Docker 引擎" "WARN" "引擎未运行，且未找到 Docker Desktop；手动启动后重跑"
    } elseif ($script:Mode -eq "check") {
      Add-Result "Docker 引擎" "WARN" ("未运行；bootstrap 会启动 {0} 并等待引擎就绪" -f $script:DockerDesktop)
    } elseif ($script:Mode -eq "dry-run") {
      Write-Plan "Docker 引擎" ("将启动 {0}，最多等待 {1} 秒" -f $script:DockerDesktop, $WaitSeconds)
    } else {
      Write-Host ("  > 启动 Docker Desktop：{0}" -f $script:DockerDesktop) -ForegroundColor DarkGray
      Write-LogLine ("start Docker Desktop: $script:DockerDesktop")
      try {
        Start-Process -FilePath $script:DockerDesktop -ErrorAction Stop | Out-Null
      } catch {
        Write-LogLine ("Docker Desktop start failed: $($_.Exception.Message)")
      }
      $deadline = (Get-Date).AddSeconds($WaitSeconds)
      while ((Get-Date) -lt $deadline) {
        if (Test-DockerEngine) { $dockerRunning = $true; break }
        Start-Sleep -Seconds 3
      }
      if ($dockerRunning) {
        $engineVersion = (& $script:DockerCli info --format "{{.ServerVersion}}" 2>$null | Select-Object -First 1)
        Add-Result "Docker 引擎" "OK" ("已就绪：{0}" -f $engineVersion)
      } else {
        Add-Result "Docker 引擎" "FAIL" ("{0} 秒内未就绪；先打开 Docker Desktop 等引擎启动，再重跑 npm run bootstrap" -f $WaitSeconds)
      }
    }
  } else {
    $engineVersion = (& $script:DockerCli info --format "{{.ServerVersion}}" 2>$null | Select-Object -First 1)
    Add-Result "Docker 引擎" "OK" ("已就绪：{0}" -f $engineVersion)
  }

  if (-not $dockerRunning) {
    Add-Result "Docker Compose" "SKIP" "引擎未就绪；Logto / RAGFlow 未启动"
  } else {
    $composeTargets = @(
      @{
        Name = "Logto"
        File = (Join-Path $script:Root "infra\logto\docker-compose.yml")
        Containers = @("logto-postgres", "logto")
        WaitPort = 3001
        WaitUrl = "http://127.0.0.1:3001/api/status"
      },
      @{
        Name = "RAGFlow"
        File = (Join-Path $script:Root "infra\ragflow\docker-compose.yml")
        Containers = @("ragflow-mysql", "ragflow-minio", "ragflow-redis", "ragflow-es-01", "ragflow-server")
        WaitPort = 9380
        WaitUrl = ""
      }
    )
    foreach ($target in $composeTargets) {
      $label = "Docker " + $target.Name
      if ($target.File -match "xianyu") {
        Add-Result $label "SKIP" "检测到闲鱼相关 compose；bootstrap 永不启动"
        continue
      }
      if (-not (Test-Path $target.File)) {
        Add-Result $label "FAIL" ("缺少 {0}" -f $target.File)
        continue
      }
      if ($script:Mode -eq "check") {
        $states = @()
        $allUp = $true
        foreach ($container in $target.Containers) {
          $state = Get-ContainerState $container
          $states += ("$container=$state")
          if ($state -notmatch '^running\|(healthy|none)$') { $allUp = $false }
        }
        if ($allUp) { Add-Result $label "OK" ($states -join "; ") }
        else { Add-Result $label "WARN" (($states -join "; ") + "；运行 npm run bootstrap 启动") }
        continue
      }
      if ($script:Mode -eq "dry-run") {
        Write-Plan $label ("将运行 docker compose -f {0} up -d，并等待容器 healthy" -f $target.File)
        continue
      }
      $code = Invoke-Logged -FilePath $script:DockerCli -Arguments @("compose", "-f", $target.File, "up", "-d") -LogName ("docker-" + $target.Name.ToLower() + ".log")
      if ($code -ne 0) {
        Add-Result $label "FAIL" ("docker compose up -d 退出码 $code；日志 data\ops\docker-*.log。不得用 down -v")
        continue
      }
      $wait = Wait-Containers -Names $target.Containers -Seconds $DockerWaitSeconds
      if (-not $wait.Ok) {
        Add-Result $label "FAIL" ("{0} 秒内未全部 healthy：{1}" -f $DockerWaitSeconds, $wait.Detail)
        continue
      }
      $hostUp = $true
      if ($target.WaitUrl) {
        $hostUp = Wait-ForHttp -Url $target.WaitUrl -Seconds 60
      } elseif ($target.WaitPort -gt 0) {
        $hostUp = Wait-ForPort -Port $target.WaitPort -Seconds 120
      }
      if ($hostUp) {
        Add-Result $label "OK" ($wait.Detail)
      } else {
        Add-Result $label "WARN" ("容器已 running，但宿主端口 {0} 未在等待时间内响应" -f $target.WaitPort)
      }
    }
  }
}
Add-Result "闲鱼" "SKIP" "按永久停用策略：bootstrap 不启动 9000、不起闲鱼容器、不调用闲鱼接口"

# ───────────────────────────── 6. LightRAG ─────────────────────────────

Write-Section "6/9 LightRAG / embedding"

if ($SkipLightRag) {
  Add-Result "LightRAG" "SKIP" "已指定 -SkipLightRag"
} else {
  $venvDir = Join-Path $script:Root "infra\lightrag\.venv"
  $venvPython = Join-Path $venvDir "Scripts\python.exe"
  $serverExe = Join-Path $venvDir "Scripts\lightrag-server.exe"
  $requirements = Join-Path $script:Root "infra\lightrag\requirements.txt"
  $modelDir = Join-Path $script:Root "infra\lightrag\models\bge-large-zh-v1.5"

  if ((Test-Path $venvPython) -and (Test-Path $serverExe)) {
    Add-Result "LightRAG venv" "OK" "已存在（不重建）"
  } elseif ($script:Mode -eq "check") {
    Add-Result "LightRAG venv" "WARN" "缺少 .venv 或 lightrag-server；bootstrap 会用 Python 3.12 创建并安装 requirements.txt"
  } elseif ($script:Mode -eq "dry-run") {
    Write-Plan "LightRAG venv" "将用 Python 3.12 创建 infra\lightrag\.venv，并 pip install -r infra\lightrag\requirements.txt"
  } else {
    if (-not (Test-Path $venvPython)) {
      $pythonInfo = Find-LightRagPython
      if (-not $pythonInfo) {
        Add-Result "LightRAG venv" "FAIL" "未找到 Python 3.10–3.12；安装 Python 3.12：https://www.python.org/downloads/windows/"
      } else {
        $venvArgs = @()
        $venvArgs += $pythonInfo.Args
        $venvArgs += @("-m", "venv", $venvDir)
        $code = Invoke-Logged -FilePath $pythonInfo.Exe -Arguments $venvArgs -LogName "lightrag-venv.log"
        if ($code -ne 0 -or -not (Test-Path $venvPython)) {
          Add-Result "LightRAG venv" "FAIL" ("创建 venv 失败，退出码 $code；日志 data\ops\lightrag-venv.log")
        } else {
          Add-Result "LightRAG venv" "OK" ("已创建：{0}" -f $venvDir)
        }
      }
    }
    if ((Test-Path $venvPython) -and -not (Test-Path $serverExe)) {
      if (-not (Test-Path $requirements)) {
        Add-Result "LightRAG 依赖" "FAIL" "缺少 infra\lightrag\requirements.txt"
      } else {
        $code = Invoke-PipInstall -VenvPython $venvPython -Requirements $requirements
        if ($code -eq 0 -and (Test-Path $serverExe)) {
          Add-Result "LightRAG 依赖" "OK" "requirements.txt 已安装"
        } else {
          Add-Result "LightRAG 依赖" "FAIL" ("pip install 失败或没有生成 lightrag-server.exe，退出码 $code；日志 data\ops\lightrag-pip.log")
        }
      }
    }
  }

  if (Test-Path $modelDir) {
    Add-Result "embedding 模型" "OK" $modelDir
  } elseif ($SkipModelDownload) {
    Add-Result "embedding 模型" "WARN" "缺少 bge-large-zh-v1.5，且已指定 -SkipModelDownload；embedding(9381) 不会启动"
  } elseif ($script:Mode -eq "check") {
    Add-Result "embedding 模型" "WARN" "缺少 models\bge-large-zh-v1.5；bootstrap 会从 HuggingFace（或 HF_ENDPOINT 镜像）下载"
  } elseif ($script:Mode -eq "dry-run") {
    Write-Plan "embedding 模型" "将下载 BAAI/bge-large-zh-v1.5 到 infra\lightrag\models\bge-large-zh-v1.5（约 1.3 GB）"
  } elseif (Test-Path $venvPython) {
    $hfEndpoint = Get-EnvValue $script:Env "HF_ENDPOINT"
    if (-not $hfEndpoint) {
      $ragflowEnv = Read-EnvFile (Join-Path $script:Root "infra\ragflow\.env")
      $hfEndpoint = Get-EnvValue $ragflowEnv "HF_ENDPOINT"
    }
    if ($hfEndpoint) { $env:HF_ENDPOINT = $hfEndpoint }
    $code = Invoke-ModelDownload -VenvPython $venvPython -ModelDir $modelDir
    if ($code -eq 0 -and (Test-Path $modelDir)) {
      Add-Result "embedding 模型" "OK" "已下载"
    } else {
      Add-Result "embedding 模型" "WARN" ("下载失败，退出码 $code；可手动在 infra\lightrag 下运行 .venv\Scripts\python.exe -c ""from huggingface_hub import snapshot_download; snapshot_download(repo_id='BAAI/bge-large-zh-v1.5', local_dir='models/bge-large-zh-v1.5')""")
    }
  } else {
    Add-Result "embedding 模型" "WARN" "venv 未就绪，无法下载模型"
  }

  if ($script:Mode -eq "check") {
    $embeddingUp = Test-Port 9381
    $lightragUp = Test-Port 9621
    if ($embeddingUp -and $lightragUp) {
      Add-Result "LightRAG" "OK" "9381 / 9621 均在监听"
    } else {
      $embeddingText = "down"
      if ($embeddingUp) { $embeddingText = "up" }
      $lightragText = "down"
      if ($lightragUp) { $lightragText = "up" }
      Add-Result "LightRAG" "WARN" ("9381={0}；9621={1}；运行 npm run bootstrap 启动" -f $embeddingText, $lightragText)
    }
  } elseif ($script:Mode -eq "dry-run") {
    if ((Test-Port 9381) -and (Test-Port 9621)) {
      Add-Result "LightRAG" "OK" "9381 / 9621 已在监听"
    } else {
      Write-Plan "LightRAG" "将调用 infra\lightrag\start.ps1，以 PYTHONUTF8=1 启动 embedding(9381) 与 lightrag(9621)"
    }
  } else {
    if ((Test-Port 9381) -and (Test-Port 9621)) {
      Add-Result "LightRAG" "OK" "9381 / 9621 已在监听；不重复启动"
    } else {
      $startScript = Join-Path $script:Root "infra\lightrag\start.ps1"
      if (-not (Test-Path $startScript)) {
        Add-Result "LightRAG" "FAIL" "缺少 infra\lightrag\start.ps1"
      } else {
        & $startScript
        $embeddingUp = Wait-ForPort -Port 9381 -Seconds 120
        $lightragUp = Wait-ForPort -Port 9621 -Seconds 120
        if ($embeddingUp -and $lightragUp) {
          Add-Result "LightRAG" "OK" "embedding(9381) 与 lightrag(9621) 已启动"
        } elseif ($lightragUp) {
          Add-Result "LightRAG" "WARN" "lightrag(9621) 已启动，embedding(9381) 未就绪；图谱可打开但向量化不可用"
        } else {
          Add-Result "LightRAG" "WARN" "LightRAG 未在 120 秒内就绪；看 data\ops\lightrag.*.log 与 embedding.*.log"
        }
      }
    }
  }
}

# ───────────────────────────── 7. 数据库（启动前） ─────────────────────────────

Write-Section "7/9 数据库"

$script:DbPath = Resolve-DbPath
$env:DATABASE_PATH = $script:DbPath
$hasSqlite = Test-Path (Join-Path $script:Root "node_modules\better-sqlite3\package.json")
if (Test-Path $script:DbPath) {
  if (-not $hasSqlite) {
    Add-Result "数据库" "SKIP" ("库文件存在，但 better-sqlite3 未安装，暂不能自检：{0}" -f $script:DbPath)
  } else {
    $dbCheck = Invoke-DbCheck
    Show-Tail -Text $dbCheck.Text -Lines 12
    if ($dbCheck.Code -eq 0) {
      Add-Result "数据库" "OK" ("{0}（迁移与关键表就绪）" -f $script:DbPath)
    } else {
      Add-Result "数据库" "WARN" ("{0}；迁移会在应用启动时自动执行，详见上方 db 输出" -f $script:DbPath)
    }
  }
} else {
  Add-Result "数据库" "SKIP" ("尚未建库：{0}；应用第一次访问会自动创建并迁移" -f $script:DbPath)
}

# ───────────────────────────── 8. 服务 ─────────────────────────────

Write-Section "8/9 服务启动"

$appUrl = Get-EnvValue $script:Env "APP_URL"
if (-not $appUrl) { $appUrl = "http://localhost:3000" }
$appUrl = $appUrl.TrimEnd("/")
$appPort = 3000
try {
  $uri = [Uri]$appUrl
  if ($uri.Port -gt 0) { $appPort = $uri.Port }
} catch {}
if ($ListenPort -gt 0) {
  $appPort = $ListenPort
  try {
    $builder = New-Object System.UriBuilder($appUrl)
    $builder.Port = $ListenPort
    $appUrl = $builder.Uri.AbsoluteUri.TrimEnd("/")
  } catch {
    $appUrl = ("http://localhost:{0}" -f $ListenPort)
  }
}
# 健康探测走 127.0.0.1，避免 localhost 的 IPv6 / 代理差异；浏览器仍用 APP_URL。
$appHealthUrl = $appUrl -replace "//localhost(?=[:/])", "//127.0.0.1"

$runModeLabel = "生产模式"
if ($Dev) { $runModeLabel = "开发模式" }
$appLabel = ("应用 {0}" -f $appPort)

if ($SkipApp) {
  Add-Result $appLabel "SKIP" "已指定 -SkipApp"
} elseif (Test-Port $appPort) {
  $health = Get-AppHealth $appHealthUrl
  if ($health.Ok) {
    Add-Result $appLabel "OK" ("已在运行，不重复构建、不重复启动（{0}，AUTH_MODE={1}）" -f $runModeLabel, $(if ($authMode) { $authMode } else { "未知" }))
  } else {
    Add-Result $appLabel "FAIL" ("端口 {0} 被占用，但 /api/health 不是 ok；bootstrap 不会杀进程。确认占用者：{1}" -f $appPort, (Get-PortOwner $appPort))
  }
} elseif ($script:Mode -eq "check") {
  if ($Dev) {
    Add-Result $appLabel "WARN" "未运行；apply 会以开发模式启动 next dev（不构建）"
  } else {
    $buildState = Get-BuildState
    if ($buildState.Stale) {
      Add-Result $appLabel "WARN" ("未运行；apply 会先 next build（{0}），再 next start" -f $buildState.Reason)
    } else {
      Add-Result $appLabel "WARN" ("未运行；已有可用构建（{0}），apply 会直接 next start" -f $buildState.Reason)
    }
  }
} elseif ($script:Mode -eq "dry-run") {
  if ($Dev) {
    Write-Plan $appLabel ("将启动 next dev -p {0}，日志写 data\ops\dev.*.log" -f $appPort)
  } else {
    $buildState = Get-BuildState
    if ($SkipBuild -and -not $buildState.Exists) {
      Write-Plan $appLabel "指定 -SkipBuild，但没有 .next\BUILD_ID；apply 会报错且不启动 next start"
    } elseif ($SkipBuild) {
      Write-Plan $appLabel ("指定 -SkipBuild：跳过构建（{0}），直接 next start -p {1}" -f $buildState.Reason, $appPort)
    } elseif ($buildState.Stale) {
      Write-Plan $appLabel ("先 next build（{0}），再 next start -p {1}；日志写 data\ops\prod.*.log" -f $buildState.Reason, $appPort)
    } else {
      Write-Plan $appLabel ("源码未变（{0}），跳过构建，直接 next start -p {1}" -f $buildState.Reason, $appPort)
    }
  }
} else {
  $nextBin = Join-Path $script:Root "node_modules\next\dist\bin\next"
  if (-not (Test-Path $nextBin)) {
    Add-Result $appLabel "FAIL" "缺少 node_modules\next；先安装依赖"
  } elseif (-not $script:NodeExe) {
    Add-Result $appLabel "FAIL" "node 不可用"
  } else {
    $canStart = $true
    if (-not $Dev) {
      $buildState = Get-BuildState
      if ($SkipBuild) {
        if (-not $buildState.Exists) {
          Add-Result "生产构建" "FAIL" "指定 -SkipBuild，但没有 .next\BUILD_ID；不会启动 next start"
          $canStart = $false
        } else {
          Add-Result "生产构建" "SKIP" ("-SkipBuild：使用现有构建（{0}）" -f $buildState.Reason)
        }
      } elseif (-not $buildState.Stale) {
        Add-Result "生产构建" "SKIP" ("源码未变，复用现有构建（{0}）" -f $buildState.Reason)
      } else {
        Write-Host ("  > next build（{0}）" -f $buildState.Reason) -ForegroundColor DarkGray
        $buildCode = Invoke-Logged -FilePath $script:NodeExe -Arguments @("node_modules/next/dist/bin/next", "build") -LogName "next-build.log"
        if ($buildCode -ne 0) {
          Add-Result "生产构建" "FAIL" ("next build 退出码 {0}；日志 data\ops\next-build.log。未启动新进程，已在运行的服务不受影响" -f $buildCode)
          $canStart = $false
        } else {
          Add-Result "生产构建" "OK" "next build 完成"
        }
      }
    }

    if (-not $canStart) {
      Add-Result $appLabel "FAIL" "构建未成功，不启动新进程；已在运行的服务保持不动"
    } else {
      $nextCommand = "start"
      $logPrefix = "prod"
      if ($Dev) { $nextCommand = "dev"; $logPrefix = "dev" }
      $nextArgs = @("node_modules/next/dist/bin/next", $nextCommand, "-p", [string]$appPort)
      $process = Start-Background -FilePath $script:NodeExe -Arguments $nextArgs -OutLog "$logPrefix.out.log" -ErrLog "$logPrefix.err.log"
      if (-not $process) {
        Add-Result $appLabel "FAIL" ("启动 next {0} 失败；日志 data\ops\{1}.err.log" -f $nextCommand, $logPrefix)
      } else {
        $health = Wait-ForApp -BaseUrl $appHealthUrl -Seconds 180
        if ($health.Ok) {
          Add-Result $appLabel "OK" ("{0} 已启动（next {1}，pid {2}，端口 {3}，日志 data\ops\{4}.*.log）" -f $runModeLabel, $nextCommand, $process.Id, $appPort, $logPrefix)
        } else {
          Add-Result $appLabel "FAIL" ("180 秒内 /api/health 未就绪；日志 data\ops\{0}.err.log，常见原因见 §4.1 / §4.2" -f $logPrefix)
        }
      }
    }
  }
}

if ($SkipOps) {
  Add-Result "ops 服务" "SKIP" "已指定 -SkipOps"
} else {
  $opsStatus = Get-OpsStatus
  if ($script:Mode -eq "check") {
    $opsOk = ($opsStatus.Bridge -like "up*" -and $opsStatus.Loop -and $opsStatus.Watchdog)
    if ($opsOk) {
      Add-Result "ops 服务" "OK" ("bridge={0}; loop=up; watchdog=up; status={1} 分钟前" -f $opsStatus.Bridge, $opsStatus.StatusAgeMinutes)
    } else {
      Add-Result "ops 服务" "WARN" ("bridge={0}; loop={1}; watchdog={2}; status={3} 分钟前；运行 npm run bootstrap 启动" -f $opsStatus.Bridge, $opsStatus.Loop, $opsStatus.Watchdog, $opsStatus.StatusAgeMinutes)
    }
  } elseif ($script:Mode -eq "dry-run") {
    Write-Plan "ops 服务" "将调用 scripts\ops-autostart.ps1（幂等启动媒体桥 9400、运营循环、看门狗）"
  } else {
    if (-not (Get-EnvValue $script:Env "MEDIA_BRIDGE_TOKEN")) {
      Add-Result "媒体桥 token" "WARN" "MEDIA_BRIDGE_TOKEN 为空；桥接会拒绝所有工单，填好 .env.local 后重启桥接"
    }
    $opsLauncher = Join-Path $script:Root "scripts\ops-autostart.ps1"
    if (-not (Test-Path $opsLauncher)) {
      Add-Result "ops 服务" "FAIL" "缺少 scripts\ops-autostart.ps1"
    } else {
      $psExe = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
      $code = Invoke-Logged -FilePath $psExe -Arguments @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $opsLauncher, "-Root", $script:Root, "-Quiet") -LogName "ops-autostart-run.log"
      $opsStatus = Get-OpsStatus
      if ($code -eq 0) {
        Add-Result "ops 服务" "OK" ("bridge={0}; loop={1}; watchdog={2}" -f $opsStatus.Bridge, $opsStatus.Loop, $opsStatus.Watchdog)
      } else {
        Add-Result "ops 服务" "WARN" ("ops-autostart 退出码 {0}；bridge={1}; loop={2}; watchdog={3}；日志 data\ops\autostart.log" -f $code, $opsStatus.Bridge, $opsStatus.Loop, $opsStatus.Watchdog)
      }
    }
  }
}

# ───────────────────────────── 9. 自检汇总 ─────────────────────────────

Write-Section "9/9 自检与汇总"

if ($script:NodeExe -and $hasSqlite -and (Test-Path (Join-Path $script:Root "scripts\bootstrap-db-check.mjs"))) {
  $dbCheck = Invoke-DbCheck -ExpectReady
  Show-Tail -Text $dbCheck.Text -Lines 10
  if ($dbCheck.Code -eq 0) {
    Add-Result "数据库自检" "OK" "迁移条数与关键表已就绪"
  } elseif ($dbCheck.Code -eq 2) {
    Add-Result "数据库自检" "FAIL" "数据库仍未创建；应用第一次访问应自动建库，检查应用日志 data\ops\prod.err.log 或 dev.err.log"
  } else {
    Add-Result "数据库自检" "FAIL" "迁移或表结构不完整；见 data\ops\db-check.log"
  }
} else {
  Add-Result "数据库自检" "SKIP" "node 或自检脚本不可用"
}

$appHealth = Get-AppHealth $appHealthUrl
if ($appHealth.Ok) {
  Add-Result "应用健康" "OK" ($appHealthUrl + "/api/health → 200 ok")
} elseif ($SkipApp) {
  Add-Result "应用健康" "SKIP" "已指定 -SkipApp"
} else {
  Add-Result "应用健康" "FAIL" ($appHealthUrl + "/api/health 不可用")
}

$pageStatus = Get-HttpStatus -Url ($appHealthUrl + "/") -TimeoutSec 15
if ($pageStatus -ge 200 -and $pageStatus -lt 400) {
  Add-Result "页面" "OK" ("GET / → HTTP {0}" -f $pageStatus)
} else {
  Add-Result "页面" "WARN" ("GET / → HTTP {0}" -f $pageStatus)
}

$bridgeStatus = Get-HttpStatus -Url "http://127.0.0.1:9400/health" -Headers @{ Authorization = ("Bearer " + (Get-EnvValue $script:Env "MEDIA_BRIDGE_TOKEN")) }
if ($bridgeStatus -eq 200) {
  Add-Result "媒体桥 9400" "OK" "health 200"
} else {
  Add-Result "媒体桥 9400" "WARN" ("health HTTP {0}" -f $bridgeStatus)
}

if ((Get-HttpStatus -Url "http://127.0.0.1:9381/health") -eq 200) {
  Add-Result "embedding 9381" "OK" "health 200"
} else {
  Add-Result "embedding 9381" "SKIP" "未就绪；向量化不可用"
}
if ((Get-HttpStatus -Url "http://127.0.0.1:9621/health") -eq 200) {
  Add-Result "LightRAG 9621" "OK" "health 200"
} else {
  Add-Result "LightRAG 9621" "SKIP" "未就绪；图谱页显示未连接"
}
if (Test-Port 9380) {
  Add-Result "RAGFlow 9380" "OK" "端口在监听"
} else {
  Add-Result "RAGFlow 9380" "SKIP" "未运行；内容链路降级"
}
if ((Get-HttpStatus -Url "http://127.0.0.1:3001/api/status") -gt 0) {
  Add-Result "Logto 3001" "OK" "状态接口可达"
} else {
  Add-Result "Logto 3001" "SKIP" "未运行；AUTH_MODE=mock 不受影响"
}

if ($SkipDoctor) {
  Add-Result "doctor" "SKIP" "已指定 -SkipDoctor"
} elseif (-not $script:NodeExe -or -not (Test-Path (Join-Path $script:Root "node_modules\tsx\dist\cli.mjs"))) {
  Add-Result "doctor" "SKIP" "node_modules/tsx 未安装；先安装依赖"
} elseif ($script:Mode -eq "dry-run") {
  Write-Plan "doctor" "将运行 npm run doctor（只读）"
} else {
  $doctor = Invoke-Doctor
  Show-Tail -Text $doctor.Text -Lines 35
  if ($doctor.Code -eq 0) {
    Add-Result "doctor" "OK" "全部通过（可能有警告 / 跳过）"
  } elseif ($doctor.Code -gt 0) {
    Add-Result "doctor" "WARN" ("doctor 退出码 {0}；详见 data\ops\doctor.log 或上方输出" -f $doctor.Code)
  } else {
    Add-Result "doctor" "SKIP" "doctor 未运行"
  }
}

# ───────────────────────────── 输出 ─────────────────────────────

Write-Host ""
Write-Host "── 汇总 ──" -ForegroundColor White
$script:Results | Format-Table -AutoSize -Wrap

$failCount = @($script:Results | Where-Object { $_.状态 -eq "FAIL" }).Count
$warnCount = @($script:Results | Where-Object { $_.状态 -eq "WARN" }).Count
$okCount = @($script:Results | Where-Object { $_.状态 -eq "OK" }).Count
Write-Host ""
Write-Host ("通过 {0} · 警告 {1} · 失败 {2}" -f $okCount, $warnCount, $failCount) -ForegroundColor $(if ($failCount -gt 0) { "Red" } elseif ($warnCount -gt 0) { "Yellow" } else { "Green" })

Write-Host ""
Write-Host "下一步：" -ForegroundColor Cyan
if ($missingEnvKeys.Count -gt 0) {
  Write-Host ("  1. 在 .env.local 填写：" + ($missingEnvKeys -join "、") + "（说明见 docs\ONBOARDING_AGENT.md §2.2）") -ForegroundColor Yellow
} else {
  Write-Host "  1. .env.local 的必需键已存在；仍要确认值不是占位符。" -ForegroundColor Green
}
if ($missingRecommended.Count -gt 0) {
  Write-Host ("  1b. 登录后把 " + ($missingRecommended -join "、") + " 写进 .env.local；否则 ops-loop 会拒绝启动。") -ForegroundColor Yellow
}
Write-Host ("  2. 打开 {0}，用管理员账号登录；AUTH_MODE=mock 时直接可用。" -f $appUrl)
Write-Host "  3. 跑一次 npm run doctor；发布前再跑 npm run verify 与测试。"
Write-Host "  4. 改代码才用开发模式：npm run bootstrap -- -Dev；日常运行保持生产模式（next build + next start）。"
Write-Host "  5. 换机器时还要手动搬：.env.local、data\、infra\lightrag\.venv 与 models、Docker 卷；见 docs\ONBOARDING_AGENT.md §8。"
Write-Host "  6. 闲鱼保持永久停用：bootstrap 不启动 9000，也不起闲鱼容器。" -ForegroundColor Yellow
if ($script:Mode -eq "check") {
  Write-Host ""
  Write-Host "这是 -Check 只读模式：没有修改文件、没有启动进程。" -ForegroundColor Cyan
} elseif ($script:Mode -eq "dry-run") {
  Write-Host ""
  Write-Host "这是 -DryRun：只打印计划，没有修改文件、没有启动进程。" -ForegroundColor Cyan
}

Write-LogLine ("bootstrap end fail=$failCount warn=$warnCount ok=$okCount")
if ($failCount -gt 0) { exit 1 }
exit 0
