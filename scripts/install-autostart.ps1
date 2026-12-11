# Install / remove the PAKP ops autostart mechanism (Windows).
#
# Preferred trigger: a per-user Task Scheduler task at logon (hidden, retried,
# 30s delay, idempotent script, log in data/ops/autostart.log).
# Non-admin fallback: a hidden .vbs in the Startup folder that launches the same
# script. Creating a Task Scheduler task needs an elevated PowerShell on this
# machine; without elevation the installer still installs the Startup fallback.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -UseScheduledTask
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -FallbackOnly
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove
#
# -UseScheduledTask opens a UAC prompt if the current shell is not elevated.

param(
  [switch]$Remove,
  [switch]$UseScheduledTask,
  [switch]$FallbackOnly,
  [switch]$TaskOnly,
  [switch]$Elevated,
  [string]$Root = ""
)

$ErrorActionPreference = "Continue"
if (-not $Root) {
  $root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
} else {
  $root = [System.IO.Path]::GetFullPath($Root)
}
$taskName = "PAKP Ops Autostart"
$psExe = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$opsScript = Join-Path $root "scripts\ops-autostart.ps1"
$startup = [Environment]::GetFolderPath("Startup")
$vbsPath = Join-Path $startup "PAKP Ops Autostart.vbs"
$legacyCmd = Join-Path $startup "pakp-autostart.cmd"
$legacyLnk = Join-Path $startup "PAKP Autostart.lnk"

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if ($Remove) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  foreach ($file in @($vbsPath, $legacyCmd, $legacyLnk)) {
    if (Test-Path $file) {
      Remove-Item -Path $file -Force -ErrorAction SilentlyContinue
      Write-Host "removed $file"
    }
  }
  Write-Host "PAKP ops autostart removed."
  exit 0
}

if (-not (Test-Path $opsScript)) {
  Write-Host "missing $opsScript"
  exit 1
}

function Install-Fallback {
  $escapedScript = $opsScript.Replace('"', '""')
  $escapedRoot = $root.Replace('"', '""')
  $escapedLog = (Join-Path $root "data\ops\autostart.log").Replace('"', '""')
  $template = @'
' PAKP ops autostart fallback launcher.
' Installed by scripts/install-autostart.ps1. Runs hidden at logon.
On Error Resume Next
Set fso = CreateObject("Scripting.FileSystemObject")
Set f = fso.OpenTextFile("__LOG__", 8, True)
If Err.Number = 0 Then
  f.WriteLine Now & " [VBS] startup launcher fired"
  f.Close
End If
Err.Clear
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""__SCRIPT__"" -Root ""__ROOT__""", 0, False
If Err.Number <> 0 Then
  Set f = fso.OpenTextFile("__LOG__", 8, True)
  If Err.Number = 0 Then
    f.WriteLine Now & " [VBS] launch failed: " & Err.Description
    f.Close
  End If
End If
'@
  $content = $template.Replace("__SCRIPT__", $escapedScript).Replace("__ROOT__", $escapedRoot).Replace("__LOG__", $escapedLog)
  Set-Content -Path $vbsPath -Value $content -Encoding Default
  Write-Host "Startup fallback installed: $vbsPath"
}

function Install-Task {
  $arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$opsScript`" -Root `"$root`""
  $action = New-ScheduledTaskAction -Execute $psExe -Argument $arguments -WorkingDirectory $root
  $trigger = New-ScheduledTaskTrigger -AtLogOn
  try { $trigger.Delay = "PT30S" } catch {}

  $settings = $null
  try {
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
      -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) `
      -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ErrorAction Stop
  } catch {
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
      -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) `
      -ErrorAction SilentlyContinue
  }

  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Principal $principal `
    -Description "Start the PAKP media bridge, ops loop and watchdog at logon. Idempotent, retries, logs to data/ops/autostart.log." `
    -Force -ErrorAction Stop | Out-Null
}

$taskInstalled = $false
if (-not $FallbackOnly) {
  try {
    Install-Task
    $taskInstalled = $true
    Write-Host "Scheduled task installed: $taskName"
  } catch {
    Write-Host "Scheduled task not installed: $($_.Exception.Message)"
    if ($UseScheduledTask -and -not $Elevated) {
      Write-Host "Requesting elevation (UAC prompt)..."
      $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -UseScheduledTask -Elevated"
      try {
        Start-Process -FilePath $psExe -Verb RunAs -ArgumentList $arguments -Wait -ErrorAction Stop
      } catch {
        Write-Host "Elevation was cancelled or failed: $($_.Exception.Message)"
      }
      $taskInstalled = $null -ne (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue)
    }
  }
}

if (-not $TaskOnly) {
  Install-Fallback
}

Write-Host ""
Write-Host "Status:"
if ($taskInstalled) {
  Write-Host "  Task Scheduler : installed ($taskName)"
} else {
  Write-Host "  Task Scheduler : not installed (run an elevated shell with -UseScheduledTask to enable)"
}
if (-not $TaskOnly) {
  Write-Host "  Startup fallback: $vbsPath"
}
Write-Host ""
Write-Host "Manual check : powershell -NoProfile -ExecutionPolicy Bypass -File `"$opsScript`" -CheckOnly"
Write-Host "Manual start : powershell -NoProfile -ExecutionPolicy Bypass -File `"$opsScript`""
Write-Host "Manual stop  : powershell -NoProfile -ExecutionPolicy Bypass -File `"$opsScript`" -Stop"
Write-Host "Log          : $(Join-Path $root 'data\ops\autostart.log')"
