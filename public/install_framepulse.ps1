<#
.SYNOPSIS
  Installer automatico per FramePulse Agent (.exe / Python in background).
.EXAMPLE
  .\install_framepulse.ps1 -BuildExe -AutoStart
#>
param(
  [switch]$BuildExe,
  [switch]$AutoStart,
  [string]$TargetProcess = ""
)

$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $env:LOCALAPPDATA "FramePulse"
$LogDir = Join-Path $env:USERPROFILE "FramePulse\logs"
$AgentPy = Join-Path $InstallDir "framepulse_agent.py"
$AgentExe = Join-Path $InstallDir "FramePulseAgent.exe"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$LocalAgentSource = Join-Path $PSScriptRoot "framepulse_agent.py"
if (-not (Test-Path $LocalAgentSource)) {
  throw "File framepulse_agent.py non trovato nella stessa cartella dello script."
}
Copy-Item -Path $LocalAgentSource -Destination $AgentPy -Force

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
  Write-Host "Installazione Python 3.12 via winget..." -ForegroundColor Cyan
  winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements
}

if ($BuildExe) {
  Write-Host "Compilazione FramePulseAgent.exe con PyInstaller..." -ForegroundColor Cyan
  python -m pip install --quiet --upgrade pyinstaller
  python -m PyInstaller --onefile --noconsole --distpath $InstallDir --workpath "$env:TEMP\fp_build" --specpath "$env:TEMP\fp_build" --name FramePulseAgent $AgentPy
}

$ProcArgs = @("--background")
if ($TargetProcess) {
  $ProcArgs += @("--process", $TargetProcess)
}

if (Test-Path $AgentExe) {
  Start-Process -FilePath $AgentExe -ArgumentList $ProcArgs -WindowStyle Hidden
  $RunTarget = "`"$AgentExe`" $($ProcArgs -join ' ')"
} else {
  $PythonW = (Get-Command pythonw -ErrorAction SilentlyContinue).Source
  if (-not $PythonW) { $PythonW = (Get-Command python).Source }
  $AllArgs = @("`"$AgentPy`"") + $ProcArgs
  Start-Process -FilePath $PythonW -ArgumentList $AllArgs -WindowStyle Hidden
  $RunTarget = "`"$PythonW`" $($AllArgs -join ' ')"
}

if ($AutoStart) {
  $StartupVbs = Join-Path ([Environment]::GetFolderPath("Startup")) "FramePulseAgent.vbs"
  "CreateObject(`"WScript.Shell`").Run `"$($RunTarget -replace '"','""')`", 0, False" | Set-Content -Path $StartupVbs -Encoding ASCII
  Write-Host "Avvio automatico abilitato: $StartupVbs" -ForegroundColor Green
}

Write-Host "FramePulse Agent avviato in background su http://127.0.0.1:27182" -ForegroundColor Green
Write-Host "I file CSV delle sessioni verranno salvati in: $LogDir" -ForegroundColor Gray