<#
.SYNOPSIS
  Installer automatico per FramePulse App Desktop (.exe, System Tray e UI completa).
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

foreach ($f in @("framepulse_agent.py", "framepulse_ui.html", "FramePulse.ico")) {
  $src = Join-Path $PSScriptRoot $f
  if (Test-Path $src) { Copy-Item -Path $src -Destination (Join-Path $InstallDir $f) -Force }
}

if (-not (Test-Path $AgentPy)) {
  throw "File framepulse_agent.py non trovato nella stessa cartella dello script."
}

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
  Write-Host "Installazione Python 3.12 via winget..." -ForegroundColor Cyan
  winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements
  $env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")
}

if ($BuildExe) {
  Write-Host "Compilazione FramePulse.exe con PyInstaller, PyWebView e System Tray..." -ForegroundColor Cyan
  python -m ensurepip --default-pip | Out-Null
  python -m pip install --upgrade pyinstaller pystray pillow pywebview psutil
  $ExtraArgs = @()
  $IcoPath = Join-Path $InstallDir "FramePulse.ico"
  $UiPath = Join-Path $InstallDir "framepulse_ui.html"
  if (Test-Path $IcoPath) { $ExtraArgs += @("--icon=$IcoPath", "--add-data", "$IcoPath;.") }
  if (Test-Path $UiPath) { $ExtraArgs += @("--add-data", "$UiPath;.") }
  python -m PyInstaller --noconfirm --clean --onefile --noconsole @ExtraArgs --collect-all webview --collect-submodules clr_loader --collect-submodules pythonnet --hidden-import webview.platforms.edgechromium --hidden-import webview.platforms.winforms --hidden-import pystray --hidden-import PIL.Image --hidden-import PIL.ImageDraw --hidden-import psutil --hidden-import tkinter --distpath $InstallDir --workpath "$env:TEMP\fp_build" --specpath "$env:TEMP\fp_build" --name FramePulse $AgentPy
  if (Test-Path $AgentExe) {
    Copy-Item -Path $AgentExe -Destination (Join-Path $PSScriptRoot "FramePulse.exe") -Force
  }
}

$StartupDir = [Environment]::GetFolderPath("Startup")
$LegacyVbs = Join-Path $StartupDir "FramePulseAgent.vbs"
if (Test-Path $LegacyVbs) { Remove-Item $LegacyVbs -Force -ErrorAction SilentlyContinue }
$LegacyExe = Join-Path $InstallDir "FramePulseAgent.exe"
if (Test-Path $LegacyExe) { Remove-Item $LegacyExe -Force -ErrorAction SilentlyContinue }

$ProcArgs = @()
if ($BackgroundOnly) { $ProcArgs += "--background" }
if ($TargetProcess) { $ProcArgs += @("--process", $TargetProcess) }

$WshShell = New-Object -ComObject WScript.Shell
if (Test-Path $AgentExe) {
  $TargetPath = $AgentExe
  $ShortcutArgs = ""
  Start-Process -FilePath $AgentExe -ArgumentList $ProcArgs
} else {
  $PythonW = (Get-Command pythonw -ErrorAction SilentlyContinue).Source
  if (-not $PythonW) { $PythonW = (Get-Command python).Source }
  $TargetPath = $PythonW
  $ShortcutArgs = "`"$AgentPy`""
  $AllArgs = @("`"$AgentPy`"") + $ProcArgs
  Start-Process -FilePath $PythonW -ArgumentList $AllArgs
}

$IcoLoc = Join-Path $InstallDir "FramePulse.ico"
foreach ($Dir in @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))) {
  $Shortcut = $WshShell.CreateShortcut((Join-Path $Dir "FramePulse.lnk"))
  $Shortcut.TargetPath = $TargetPath
  $Shortcut.Arguments = $ShortcutArgs
  $Shortcut.WorkingDirectory = $InstallDir
  if (Test-Path $IcoLoc) { $Shortcut.IconLocation = "$IcoLoc,0" }
  $Shortcut.Save()
}

$StartupVbs = Join-Path $StartupDir "FramePulse.vbs"
if ($AutoStart) {
  $Vbs = @(
    "On Error Resume Next",
    "Set sh = CreateObject(`"WScript.Shell`")",
    "Set fso = CreateObject(`"Scripting.FileSystemObject`")",
    "exePath = sh.ExpandEnvironmentStrings(`"%LOCALAPPDATA%\FramePulse\FramePulse.exe`")",
    "If fso.FileExists(exePath) Then sh.Run `"`"`"`" & exePath & `"`"`" --background`", 0, False"
  ) -join "`r`n"
  Set-Content -Path $StartupVbs -Value $Vbs -Encoding ASCII
}

Write-Host "FramePulse Desktop avviato! Icona visibile anche nelle Icone Nascoste." -ForegroundColor Green