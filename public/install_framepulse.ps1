<#
.SYNOPSIS
  Installer automatico per FramePulse (.exe, collegamento Desktop e HUD).
.EXAMPLE
  .\install_framepulse.ps1 -BuildExe -AutoStart
#>
param(
  [switch]$BuildExe = $true,
  [switch]$AutoStart,
  [switch]$BackgroundOnly,
  [string]$TargetProcess = ""
)

$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $env:LOCALAPPDATA "FramePulse"
$LogDir = Join-Path $env:USERPROFILE "FramePulse\logs"
$AgentPy = Join-Path $InstallDir "framepulse_agent.py"
$AgentExe = Join-Path $InstallDir "FramePulse.exe"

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
  $env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")
}

if ($BuildExe) {
  Write-Host "Compilazione FramePulse.exe con PyInstaller..." -ForegroundColor Cyan
  python -m ensurepip --default-pip | Out-Null
  python -m pip install --upgrade pyinstaller
  python -m PyInstaller --onefile --noconsole --hidden-import tkinter --distpath $InstallDir --workpath "$env:TEMP\fp_build" --specpath "$env:TEMP\fp_build" --name FramePulse $AgentPy
  if (Test-Path $AgentExe) {
    Copy-Item -Path $AgentExe -Destination (Join-Path $PSScriptRoot "FramePulse.exe") -Force
  }
}

$ProcArgs = @()
if ($BackgroundOnly) { $ProcArgs += "--background" }
if ($TargetProcess) { $ProcArgs += @("--process", $TargetProcess) }

$WshShell = New-Object -ComObject WScript.Shell
if (Test-Path $AgentExe) {
  $TargetPath = $AgentExe
  $ShortcutArgs = ""
  if ($ProcArgs.Count -gt 0) {
    Start-Process -FilePath $AgentExe -ArgumentList $ProcArgs -WindowStyle Hidden
  } else {
    Start-Process -FilePath $AgentExe
  }
  $BgCmd = "`"$AgentExe`" --background"
} else {
  $PythonW = (Get-Command pythonw -ErrorAction SilentlyContinue).Source
  if (-not $PythonW) { $PythonW = (Get-Command python).Source }
  $TargetPath = $PythonW
  $ShortcutArgs = "`"$AgentPy`""
  $AllArgs = @("`"$AgentPy`"") + $ProcArgs
  Start-Process -FilePath $PythonW -ArgumentList $AllArgs
  $BgCmd = "`"$PythonW`" `"$AgentPy`" --background"
}

foreach ($Dir in @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))) {
  $Shortcut = $WshShell.CreateShortcut((Join-Path $Dir "FramePulse.lnk"))
  $Shortcut.TargetPath = $TargetPath
  $Shortcut.Arguments = $ShortcutArgs
  $Shortcut.WorkingDirectory = $InstallDir
  $Shortcut.Save()
}

if ($AutoStart) {
  $StartupVbs = Join-Path ([Environment]::GetFolderPath("Startup")) "FramePulse.vbs"
  "CreateObject(`"WScript.Shell`").Run `"$($BgCmd -replace '"','""')`", 0, False" | Set-Content -Path $StartupVbs -Encoding ASCII
  Write-Host "Avvio automatico abilitato: $StartupVbs" -ForegroundColor Green
}

if (-not $BackgroundOnly) {
  Start-Sleep -Seconds 2
  Start-Process "http://127.0.0.1:27182/"
}

Write-Host "FramePulse avviato! Console locale su http://127.0.0.1:27182/" -ForegroundColor Green
Write-Host "Collegamento creato sul Desktop e file CSV salvati in: $LogDir" -ForegroundColor Gray