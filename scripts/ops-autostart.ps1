# Idempotent local supervisor for the three ops services:
#   - media bridge   (scripts/media-bridge.mts, port 9400, /health with token)
#   - ops loop       (scripts/ops-loop.mts, data/ops/loop.pid + status.json)
#   - ops watchdog   (scripts/ops-watchdog.mts, data/ops/watchdog.pid)
#
# It does NOT start Docker, LightRAG or the Next.js app: a missing optional
# dependency must never take the paid-publish loop down with it.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops-autostart.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops-autostart.ps1 -CheckOnly
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops-autostart.ps1 -Stop
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops-autostart.ps1 -Root "D:\path\to\repo"
#
# Exit code: 0 when all three are healthy and status.json is fresh, 1 otherwise.
# Log: data/ops/autostart.log. The bridge token is read from .env.local or the
# environment and is never written to the log.

param(
  [string]$Root = "",
  [switch]$CheckOnly,
  [switch]$Stop,
  [switch]$Quiet,
  [int]$PreconditionWaitSeconds = 120,
  [int]$HealthWaitSeconds = 120,
  [int]$MaxRounds = 3
)

$ErrorActionPreference = "Continue"

if (-not $Root) {
  $Root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
}
$Root = [System.IO.Path]::GetFullPath($Root)
$OpsDir = Join-Path $Root "data\ops"
$LogFile = Join-Path $OpsDir "autostart.log"
$StatusFile = Join-Path $OpsDir "status.json"
$LoopPidFile = Join-Path $OpsDir "loop.pid"
$WatchdogPidFile = Join-Path $OpsDir "watchdog.pid"
$BridgePort = 9400

if (-not (Test-Path $OpsDir)) {
  try { New-Item -ItemType Directory -Path $OpsDir -Force | Out-Null } catch {}
}

function Write-Log {
  param([string]$Message, [string]$Level = "INFO")
  $line = "{0} [{1}] {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Level, $Message
  try {
    if ((Test-Path $LogFile) -and ((Get-Item $LogFile).Length -gt 2097152)) {
      Move-Item -Path $LogFile -Destination "$LogFile.1" -Force -ErrorAction SilentlyContinue
    }
    Add-Content -Path $LogFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
  } catch {}
  if (-not $Quiet) { Write-Host $line }
}

# One instance at a time: the logon task and the Startup fallback may both fire.
$mutex = New-Object System.Threading.Mutex($false, "Local\PAKP-Ops-Autostart")
$hasLock = $false
try { $hasLock = $mutex.WaitOne(0) } catch { $hasLock = $true }
if (-not $hasLock) {
  Write-Log "another ops-autostart instance is already running; exit"
  exit 0
}

function Get-ProcessCommandLine {
  param([int]$ProcessId)
  if ($ProcessId -le 0) { return "" }
  try {
    $info = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessId" -ErrorAction Stop
    if ($info -and $info.CommandLine) { return [string]$info.CommandLine }
  } catch {}
  return ""
}

function Test-Port {
  param([int]$Port)
  try {
    return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
  } catch {
    return $false
  }
}

function Read-PidFile {
  param([string]$File)
  if (-not (Test-Path $File)) { return 0 }
  $raw = Get-Content -Path $File -ErrorAction SilentlyContinue | Select-Object -First 1
  $value = 0
  if ([int]::TryParse(([string]$raw).Trim(), [ref]$value)) { return $value }
  return 0
}

function Test-PidForScript {
  param([int]$ProcessId, [string]$ScriptName)
  if ($ProcessId -le 0) { return $false }
  if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) { return $false }
  $commandLine = Get-ProcessCommandLine $ProcessId
  if (-not $commandLine) { return $true }
  return ($commandLine -like "*$ScriptName*")
}

function Get-StatusAgeMinutes {
  if (-not (Test-Path $StatusFile)) { return -1 }
  $age = (Get-Date) - (Get-Item $StatusFile).LastWriteTime
  return [math]::Round($age.TotalMinutes, 1)
}

function Get-BridgeToken {
  $fromEnv = [Environment]::GetEnvironmentVariable("MEDIA_BRIDGE_TOKEN")
  if ($fromEnv) { return $fromEnv }
  $envFile = Join-Path $Root ".env.local"
  if (Test-Path $envFile) {
    foreach ($line in (Get-Content -Path $envFile -ErrorAction SilentlyContinue)) {
      if ($line -match '^\s*MEDIA_BRIDGE_TOKEN\s*=\s*(.*)\s*$') {
        $value = $matches[1].Trim()
        if ($value.Length -ge 2) {
          $first = $value.Substring(0, 1)
          $last = $value.Substring($value.Length - 1, 1)
          if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
            $value = $value.Substring(1, $value.Length - 2)
          }
        }
        return $value
      }
    }
  }
  return ""
}

function Get-BridgeHealth {
  $result = [pscustomobject]@{ Ok = $false; Detail = "" }
  if (-not (Test-Port $BridgePort)) {
    $result.Detail = "port 9400 not listening"
    return $result
  }
  $token = Get-BridgeToken
  if (-not $token) {
    $result.Detail = "port 9400 up; MEDIA_BRIDGE_TOKEN not found, /health not called"
    return $result
  }
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:9400/health" `
      -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 5 -ErrorAction Stop
    if ($response.StatusCode -ne 200) {
      $result.Detail = "health HTTP $($response.StatusCode)"
      return $result
    }
    $body = $null
    try { $body = $response.Content | ConvertFrom-Json } catch {}
    if ($body -and $body.ok -eq $true) {
      $result.Ok = $true
      $result.Detail = "HTTP 200 ok"
    } else {
      $result.Detail = "HTTP 200 but body.ok is not true"
    }
  } catch {
    $result.Detail = "health request failed: $($_.Exception.Message)"
  }
  return $result
}

function Get-OpsHealth {
  param([bool]$LoopStartedNow)
  $bridge = Get-BridgeHealth
  $loopId = Read-PidFile $LoopPidFile
  $watchdogId = Read-PidFile $WatchdogPidFile
  $loopOk = Test-PidForScript $loopId "ops-loop.mts"
  $watchdogOk = Test-PidForScript $watchdogId "ops-watchdog.mts"
  $statusAge = Get-StatusAgeMinutes
  $statusLimit = 30
  if ($LoopStartedNow) { $statusLimit = 5 }
  $statusOk = ($statusAge -ge 0 -and $statusAge -le $statusLimit)
  $ok = ($bridge.Ok -and $loopOk -and $watchdogOk -and $statusOk)
  return [pscustomobject]@{
    Ok                = $ok
    BridgeOk          = $bridge.Ok
    BridgeDetail      = $bridge.Detail
    LoopPid           = $loopId
    LoopOk            = $loopOk
    WatchdogPid       = $watchdogId
    WatchdogOk        = $watchdogOk
    StatusAgeMinutes  = $statusAge
    StatusLimit       = $statusLimit
    StatusOk          = $statusOk
  }
}

function Format-OpsHealth {
  param($Health)
  $bridge = if ($Health.BridgeOk) { "up" } else { "down ($($Health.BridgeDetail))" }
  $loop = if ($Health.LoopOk) { "up (pid $($Health.LoopPid))" } else { "down (pid $($Health.LoopPid))" }
  $watchdog = if ($Health.WatchdogOk) { "up (pid $($Health.WatchdogPid))" } else { "down (pid $($Health.WatchdogPid))" }
  $status = if ($Health.StatusOk) { "fresh $($Health.StatusAgeMinutes)min" } else { "stale $($Health.StatusAgeMinutes)min (limit $($Health.StatusLimit))" }
  return "bridge=$bridge; loop=$loop; watchdog=$watchdog; status=$status"
}

function Resolve-NodePath {
  $command = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  $fallback = Join-Path $env:ProgramFiles "nodejs\node.exe"
  if (Test-Path $fallback) { return $fallback }
  return ""
}

$script:NodePath = ""
function Initialize-Node {
  $deadline = (Get-Date).AddSeconds($PreconditionWaitSeconds)
  $lastNotice = Get-Date
  while ((Get-Date) -lt $deadline) {
    $node = Resolve-NodePath
    $tsx = Join-Path $Root "node_modules\tsx\dist\cli.mjs"
    if ((Test-Path $Root) -and $node -and (Test-Path $tsx)) {
      $script:NodePath = $node
      return $true
    }
    if (((Get-Date) - $lastNotice).TotalSeconds -ge 15) {
      Write-Log "waiting for repo / node.exe / node_modules\tsx (root=$Root, node=$node)" "WARN"
      $lastNotice = Get-Date
    }
    Start-Sleep -Seconds 3
  }
  return $false
}

function Start-OpsProcess {
  param([string]$Name, [string]$ScriptName)
  $outFile = Join-Path $OpsDir "$Name.out.log"
  $errFile = Join-Path $OpsDir "$Name.err.log"
  try {
    $process = Start-Process -FilePath $script:NodePath `
      -ArgumentList "node_modules/tsx/dist/cli.mjs", "scripts/$ScriptName" `
      -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput $outFile -RedirectStandardError $errFile -ErrorAction Stop
    Write-Log "started $Name (pid $($process.Id))"
    return $process.Id
  } catch {
    Write-Log "failed to start $Name : $($_.Exception.Message)" "ERROR"
    return 0
  }
}

function Wait-ForPidFile {
  param([string]$File, [string]$ScriptName, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $processId = Read-PidFile $File
    if (Test-PidForScript $processId $ScriptName) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

$script:StartedLoopNow = $false

function Ensure-Bridge {
  if (Test-Port $BridgePort) {
    Write-Log "bridge already listening on 9400; skip"
    return
  }
  Start-OpsProcess "bridge" "media-bridge.mts" | Out-Null
  $deadline = (Get-Date).AddSeconds(45)
  while ((Get-Date) -lt $deadline) {
    if (Test-Port $BridgePort) {
      Write-Log "bridge is listening on 9400"
      return
    }
    Start-Sleep -Seconds 1
  }
  Write-Log "bridge did not open port 9400 within 45s" "WARN"
}

function Ensure-Loop {
  $existing = Read-PidFile $LoopPidFile
  if (Test-PidForScript $existing "ops-loop.mts") {
    Write-Log "ops-loop already running (pid $existing); skip"
    return
  }
  if ($existing -gt 0) { Write-Log "stale loop.pid $existing; starting a new loop" "WARN" }
  Start-OpsProcess "loop" "ops-loop.mts" | Out-Null
  $script:StartedLoopNow = $true
  if (Wait-ForPidFile $LoopPidFile "ops-loop.mts" 30) {
    $newId = Read-PidFile $LoopPidFile
    Write-Log "ops-loop is running (pid $newId)"
  } else {
    Write-Log "ops-loop pid file did not become valid within 30s" "WARN"
  }
}

function Ensure-Watchdog {
  $existing = Read-PidFile $WatchdogPidFile
  if (Test-PidForScript $existing "ops-watchdog.mts") {
    Write-Log "ops-watchdog already running (pid $existing); skip"
    return
  }
  if ($existing -gt 0) { Write-Log "stale watchdog.pid $existing; starting a new watchdog" "WARN" }
  Start-OpsProcess "watchdog" "ops-watchdog.mts" | Out-Null
  if (Wait-ForPidFile $WatchdogPidFile "ops-watchdog.mts" 30) {
    $newId = Read-PidFile $WatchdogPidFile
    Write-Log "ops-watchdog is running (pid $newId)"
  } else {
    Write-Log "ops-watchdog pid file did not become valid within 30s" "WARN"
  }
}

function Stop-MatchingProcess {
  param([string]$Label, [int]$ProcessId, [string]$ScriptName)
  if ($ProcessId -le 0) {
    Write-Log "$Label : no pid"
    return
  }
  if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) {
    Write-Log "$Label : pid $ProcessId is not running"
    return
  }
  $commandLine = Get-ProcessCommandLine $ProcessId
  if ($commandLine -and ($commandLine -notlike "*$ScriptName*")) {
    Write-Log "$Label : pid $ProcessId does not match $ScriptName; refusing to stop" "WARN"
    return
  }
  Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
  Write-Log "$Label : stopped pid $ProcessId"
}

if ($Stop) {
  Write-Log "stop requested"
  Stop-MatchingProcess "ops-loop" (Read-PidFile $LoopPidFile) "ops-loop.mts"
  Stop-MatchingProcess "ops-watchdog" (Read-PidFile $WatchdogPidFile) "ops-watchdog.mts"
  $listener = Get-NetTCPConnection -State Listen -LocalPort $BridgePort -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($listener) {
    Stop-MatchingProcess "bridge" ([int]$listener.OwningProcess) "media-bridge.mts"
  } else {
    Write-Log "bridge : port 9400 is not listening"
  }
  Start-Sleep -Seconds 2
  Write-Log "RESULT=STOPPED"
  exit 0
}

if ($CheckOnly) {
  $health = Get-OpsHealth $false
  Write-Log ("check: " + (Format-OpsHealth $health))
  if ($health.Ok) { exit 0 }
  exit 1
}

if (-not (Initialize-Node)) {
  Write-Log "RESULT=FAIL reason=preconditions timeout (repo, node.exe or node_modules/tsx missing)"
  exit 1
}

Write-Log ("begin (root=$Root, node=$script:NodePath, rounds=$MaxRounds, healthWait=$HealthWaitSeconds s)")
$lastHealth = $null
for ($round = 1; $round -le $MaxRounds; $round++) {
  Write-Log "round $round/$MaxRounds"
  Ensure-Bridge
  Ensure-Loop
  Ensure-Watchdog

  $deadline = (Get-Date).AddSeconds($HealthWaitSeconds)
  $lastHealth = Get-OpsHealth $script:StartedLoopNow
  while (-not $lastHealth.Ok -and (Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 3
    $lastHealth = Get-OpsHealth $script:StartedLoopNow
  }

  $summary = Format-OpsHealth $lastHealth
  if ($lastHealth.Ok) {
    Write-Log ("RESULT=OK " + $summary)
    exit 0
  }
  Write-Log ("round $round not healthy: " + $summary) "WARN"
  if ($round -lt $MaxRounds) { Start-Sleep -Seconds 15 }
}

Write-Log ("RESULT=FAIL " + (Format-OpsHealth $lastHealth))
exit 1
