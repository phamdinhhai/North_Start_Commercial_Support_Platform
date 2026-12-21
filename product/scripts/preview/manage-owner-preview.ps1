<#
.SYNOPSIS
  Manage the persistent isolated North Start Owner Preview environment (:3590 / :3591 / north_start_owner_preview).
.EXAMPLE
  powershell -File product/scripts/preview/manage-owner-preview.ps1 -Action start
  powershell -File product/scripts/preview/manage-owner-preview.ps1 -Action status
  powershell -File product/scripts/preview/manage-owner-preview.ps1 -Action restart
  powershell -File product/scripts/preview/manage-owner-preview.ps1 -Action reset
  powershell -File product/scripts/preview/manage-owner-preview.ps1 -Action stop
#>
param(
  [ValidateSet('start', 'stop', 'restart', 'reset', 'status')]
  [string]$Action = 'status'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..\..')
$EntryScript = Join-Path $RepoRoot 'product\scripts\preview\start-owner-preview.mjs'
$PidFile = Join-Path $env:TEMP 'north-start-owner-preview.pid'
$LogOut = Join-Path $env:TEMP 'north-start-owner-preview.out.log'
$LogErr = Join-Path $env:TEMP 'north-start-owner-preview.err.log'
$HealthUrl = 'http://127.0.0.1:3590/v1/auth/session'

function Get-PreviewProcess {
  if (Test-Path $PidFile) {
    $raw = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($raw -match '^\d+$') {
      $p = Get-Process -Id ([int]$raw) -ErrorAction SilentlyContinue
      if ($p) { return $p }
    }
  }
  $conn = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 3590 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue }
  return $null
}

function Stop-Preview {
  $p = Get-PreviewProcess
  if ($p) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
    Write-Output "STOPPED PID=$($p.Id)"
  } else {
    Write-Output 'NOT_RUNNING'
  }
  Remove-Item -Force -ErrorAction SilentlyContinue $PidFile
}

function Start-Preview([switch]$Reset) {
  $existing = Get-PreviewProcess
  if ($existing) {
    Write-Output "ALREADY_RUNNING PID=$($existing.Id) URL=http://127.0.0.1:3590/v1/app/"
    return
  }
  $argsList = @($EntryScript)
  if ($Reset) { $argsList += '--reset' }
  $proc = Start-Process -FilePath 'node' -ArgumentList $argsList -WorkingDirectory $RepoRoot `
    -RedirectStandardOutput $LogOut -RedirectStandardError $LogErr -WindowStyle Hidden -PassThru
  for ($i = 0; $i -lt 45; $i++) {
    Start-Sleep -Seconds 1
    try {
      $res = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 2
      if ($res.StatusCode -eq 200) {
        Write-Output "STARTED PID=$($proc.Id) URL=http://127.0.0.1:3590/v1/app/"
        if (Test-Path $LogOut) { Get-Content $LogOut -Tail 40 }
        return
      }
    } catch {}
    if ($proc.HasExited) {
      Write-Error "Preview exited early (code $($proc.ExitCode)). See $LogErr"
      if (Test-Path $LogErr) { Get-Content $LogErr -Tail 40 }
      exit 1
    }
  }
  Write-Error "Timed out waiting for $HealthUrl"
  exit 1
}

switch ($Action) {
  'stop'    { Stop-Preview }
  'start'   { Start-Preview }
  'restart' { Stop-Preview; Start-Preview }
  'reset'   { Stop-Preview; Start-Preview -Reset }
  'status'  {
    $p = Get-PreviewProcess
    if ($p) {
      try {
        $r = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 2
        Write-Output "RUNNING PID=$($p.Id) HTTP=$($r.StatusCode) URL=http://127.0.0.1:3590/v1/app/"
      } catch {
        Write-Output "RUNNING_UNHEALTHY PID=$($p.Id)"
      }
    } else {
      Write-Output 'STOPPED'
    }
  }
}
