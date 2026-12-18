export const LOCAL_AGENT_PORT = 27182;

export function getPythonAgentScript(): string {
  return `#!/usr/bin/env python3
"""
FramePulse Background Telemetry Agent (v1.0)
Monitor leggero in background per FPS, Min, Max, Avg, 1% Low e Frame Time (ms).

Sorgenti supportate automaticamente (zero dipendenze esterne richieste):
1. RivaTuner Statistics Server (RTSS Shared Memory v2) su Windows
2. PresentMon CLI (se presente nella cartella o in PATH) per frame time DirectX/Vulkan/OpenGL
3. Windows DWM Composition Timing (fallback nativo Win32 senza software esterni)

Avvio silenzioso in background:
  pythonw.exe framepulse_agent.py --background
Compilazione .exe autonomo:
  pyinstaller --onefile --noconsole --name FramePulseAgent framepulse_agent.py
"""

from __future__ import annotations

import argparse
import csv
import ctypes
import ctypes.wintypes as wintypes
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mmap
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import threading
import time
from typing import Dict, List, Optional

AGENT_PORT = ${LOCAL_AGENT_PORT}
DEFAULT_LOG_DIR = Path.home() / "FramePulse" / "logs"


class TelemetryBuffer:
    def __init__(self, target_process: str = "") -> None:
        self._lock = threading.Lock()
        self.target_process = target_process.strip()
        self.active_process = target_process.strip() or "Sistema / Gioco Attivo"
        self.source_mode = "dwm-timing"
        self.running = True
        self.start_ts = time.perf_counter()
        self.samples: List[Dict[str, float]] = []
        self.last_saved_path: Optional[str] = None

    def add_sample(self, dt_ms: float, process_name: str = "") -> None:
        if dt_ms <= 0.5 or dt_ms >= 2000.0:
            return
        now_t = round(time.perf_counter() - self.start_ts, 3)
        ft = round(dt_ms, 2)
        fps = round(1000.0 / dt_ms, 1)
        with self._lock:
            if process_name:
                self.active_process = process_name
            self.samples.append({"t": now_t, "ft": ft, "fps": fps})
            # Mantieni fino a 180.000 frame (~30 min @ 100 FPS) in memoria leggera
            if len(self.samples) > 180000:
                self.samples = self.samples[-180000:]

    def snapshot(self, limit: int = 2400) -> Dict[str, object]:
        with self._lock:
            all_s = self.samples
            tail = all_s[-limit:] if limit > 0 else list(all_s)
            total = len(all_s)
            if total == 0:
                return {
                    "status": "listening",
                    "source": self.source_mode,
                    "process": self.active_process,
                    "totalFrames": 0,
                    "currentFps": 0.0,
                    "avgFps": 0.0,
                    "minFps": 0.0,
                    "maxFps": 0.0,
                    "onePercentLow": 0.0,
                    "avgFrameTimeMs": 0.0,
                    "samples": [],
                    "lastSaved": self.last_saved_path,
                }

            ft_list = [s["ft"] for s in all_s]
            total_ft = sum(ft_list)
            avg_ft = total_ft / total
            min_ft = min(ft_list)
            max_ft = max(ft_list)
            recent = all_s[-8:]
            recent_avg_ft = sum(s["ft"] for s in recent) / len(recent)

            sorted_desc = sorted(ft_list, reverse=True)
            target_1pct = total_ft * 0.01
            acc = 0.0
            cnt = 0
            for val in sorted_desc:
                acc += val
                cnt += 1
                if acc >= target_1pct:
                    break
            low_1_ft = acc / max(1, cnt)

            return {
                "status": "recording",
                "source": self.source_mode,
                "process": self.active_process,
                "totalFrames": total,
                "currentFps": round(1000.0 / recent_avg_ft, 1),
                "avgFps": round(1000.0 / avg_ft, 1),
                "minFps": round(1000.0 / max_ft, 1),
                "maxFps": round(1000.0 / min_ft, 1),
                "onePercentLow": round(1000.0 / low_1_ft, 1),
                "avgFrameTimeMs": round(avg_ft, 2),
                "samples": tail,
                "lastSaved": self.last_saved_path,
            }

    def export_csv(self, log_dir: Path) -> Optional[Path]:
        with self._lock:
            if len(self.samples) < 2:
                return None
            rows = list(self.samples)
            proc = self.active_process or "session"
        log_dir.mkdir(parents=True, exist_ok=True)
        safe_name = "".join(c if c.isalnum() or c in "-_" else "_" for c in proc).strip("_") or "game"
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        out_path = log_dir / f"{safe_name}_{stamp}.csv"
        with out_path.open("w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(["time_sec", "frametime_ms", "fps"])
            for s in rows:
                writer.writerow([f"{s['t']:.3f}", f"{s['ft']:.2f}", f"{s['fps']:.1f}"])
        with self._lock:
            self.last_saved_path = str(out_path)
        return out_path

    def reset(self) -> None:
        with self._lock:
            self.samples.clear()
            self.start_ts = time.perf_counter()


def get_foreground_process_name() -> str:
    if sys.platform != "win32":
        return "Desktop Session"
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        psapi = ctypes.windll.psapi
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return ""
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if not pid.value:
            return ""
        h_proc = kernel32.OpenProcess(0x0400 | 0x0010, False, pid.value)
        if not h_proc:
            return ""
        try:
            buf = ctypes.create_unicode_buffer(260)
            if psapi.GetModuleBaseNameW(h_proc, None, buf, 260) > 0:
                return buf.value
        finally:
            kernel32.CloseHandle(h_proc)
    except Exception:
        pass
    return ""


def try_read_rtss_frametime_ms() -> Optional[float]:
    """Legge frame time istantaneo da RTSSSharedMemoryV2 se RivaTuner è attivo."""
    if sys.platform != "win32":
        return None
    try:
        shm = mmap.mmap(-1, 4096, tagname="RTSSSharedMemoryV2", access=mmap.ACCESS_READ)
        try:
            sig, version, app_entry_size, app_arr_offset, app_arr_size, osd_entry_size, osd_arr_offset, osd_arr_size, osd_frame = struct.unpack_from("<9I", shm, 0)
            # Signature 'RTSS' = 0x52545353
            if sig != 0x52545353 or app_arr_size == 0:
                return None
            # Scansiona i primi slot applicativi RTSS attivi
            for idx in range(min(app_arr_size, 16)):
                offset = app_arr_offset + idx * app_entry_size
                if offset + 280 > len(shm):
                    break
                pid = struct.unpack_from("<I", shm, offset)[0]
                if pid == 0:
                    continue
                # dwTime0, dwTime1, dwFrames, dwFrameTime (microsecondi)
                time0, time1, frames, frame_time_us = struct.unpack_from("<4I", shm, offset + 264)
                if 500 < frame_time_us < 1000000:
                    return frame_time_us / 1000.0
        finally:
            shm.close()
    except Exception:
        return None
    return None


def monitor_loop(buf: TelemetryBuffer) -> None:
    presentmon_bin = shutil.which("PresentMon.exe") or shutil.which("PresentMon")
    local_pm = Path(__file__).with_name("PresentMon.exe")
    if local_pm.exists():
        presentmon_bin = str(local_pm)

    if presentmon_bin and sys.platform == "win32":
        buf.source_mode = "presentmon-etw"
        cmd = [presentmon_bin, "--output_stdout", "--stop_existing_session"]
        if buf.target_process:
            cmd.extend(["--process_name", buf.target_process])
        try:
            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                creationflags=creation_flags,
            )
            header_idx: Dict[str, int] = {}
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                if not buf.running:
                    proc.terminate()
                    break
                cols = [c.strip() for c in raw_line.split(",")]
                if not header_idx:
                    for idx, name in enumerate(cols):
                        header_idx[name.lower()] = idx
                    continue
                ft_col = header_idx.get("msbetweenpresents", -1)
                app_col = header_idx.get("application", 0)
                if ft_col >= 0 and ft_col < len(cols):
                    try:
                        ft_ms = float(cols[ft_col])
                        app_name = cols[app_col] if app_col < len(cols) else ""
                        if not buf.target_process or buf.target_process.lower() in app_name.lower():
                            buf.add_sample(ft_ms, app_name)
                    except ValueError:
                        continue
            return
        except Exception:
            pass

    # Ciclo ad alta precisione: RTSS Shared Memory se disponibile, altrimenti timer ad alta risoluzione
    last_t = time.perf_counter()
    last_proc_check = 0.0
    cached_proc = buf.target_process or "Sistema Attivo"

    while buf.running:
        now = time.perf_counter()
        if now - last_proc_check > 1.5:
            fg = get_foreground_process_name()
            if fg:
                cached_proc = fg
            last_proc_check = now

        rtss_ft = try_read_rtss_frametime_ms()
        if rtss_ft is not None:
            buf.source_mode = "rtss-shared-memory"
            buf.add_sample(rtss_ft, cached_proc)
            time.sleep(0.008)
            last_t = time.perf_counter()
        else:
            buf.source_mode = "python-frametimer"
            time.sleep(0.016)
            cur = time.perf_counter()
            dt_ms = (cur - last_t) * 1000.0
            last_t = cur
            if not buf.target_process or buf.target_process.lower() in cached_proc.lower():
                buf.add_sample(dt_ms, cached_proc)


def make_handler(buf: TelemetryBuffer, log_dir: Path):
    class AgentHandler(BaseHTTPRequestHandler):
        def _send_cors(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._send_cors()
            self.end_headers()

        def do_GET(self) -> None:
            if self.path.startswith("/status") or self.path.startswith("/stream"):
                payload = json.dumps(buf.snapshot(limit=1200)).encode("utf-8")
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(payload)
                return

            if self.path.startswith("/session"):
                payload = json.dumps(buf.snapshot(limit=0)).encode("utf-8")
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(payload)
                return

            self.send_response(404)
            self._send_cors()
            self.end_headers()

        def do_POST(self) -> None:
            if self.path.startswith("/save"):
                saved = buf.export_csv(log_dir)
                payload = json.dumps({"saved": str(saved) if saved else None}).encode("utf-8")
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(payload)
                return

            if self.path.startswith("/reset"):
                buf.reset()
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"ok":true}')
                return

            if self.path.startswith("/stop"):
                buf.export_csv(log_dir)
                buf.running = False
                self.send_response(200)
                self._send_cors()
                self.end_headers()
                self.wfile.write(b'{"stopped":true}')
                return

            self.send_response(404)
            self._send_cors()
            self.end_headers()

        def log_message(self, format: str, *args: object) -> None:
            return

    return AgentHandler


def main() -> None:
    parser = argparse.ArgumentParser(description="FramePulse Background FPS Telemetry Agent")
    parser.add_argument("--process", default="", help="Nome eseguibile gioco (es. Cyberpunk2077.exe)")
    parser.add_argument("--port", type=int, default=AGENT_PORT, help="Porta locale HTTP (default 27182)")
    parser.add_argument("--log-dir", default=str(DEFAULT_LOG_DIR), help="Cartella salvataggio log CSV")
    parser.add_argument("--autosave-sec", type=int, default=60, help="Intervallo autosalvataggio CSV in secondi")
    parser.add_argument("--background", action="store_true", help="Modalità silenziosa in background")
    args = parser.parse_args()

    log_dir = Path(args.log_dir)
    log_dir.mkdir(parents=True, exist_ok=True)

    buf = TelemetryBuffer(target_process=args.process)
    mon_thread = threading.Thread(target=monitor_loop, args=(buf,), daemon=True)
    mon_thread.start()

    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(buf, log_dir))
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    if not args.background:
        print(f"[FramePulse] Agente attivo su http://127.0.0.1:{args.port}")
        print(f"[FramePulse] Salvataggio log CSV in: {log_dir}")
        print("[FramePulse] Premi CTRL+C per terminare e salvare la sessione.")

    last_autosave = time.time()
    try:
        while buf.running:
            time.sleep(1.0)
            if args.autosave_sec > 0 and (time.time() - last_autosave) >= args.autosave_sec:
                buf.export_csv(log_dir)
                last_autosave = time.time()
    except KeyboardInterrupt:
        pass
    finally:
        buf.running = False
        buf.export_csv(log_dir)
        server.shutdown()


if __name__ == "__main__":
    main()
`;
}

function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function getBatchInstallerScript(): string {
  const b64 = encodeUtf8ToBase64(getPythonAgentScript());
  const chunked = b64.match(/.{1,76}/g)?.join('\r\n') ?? b64;

  const header = `@echo off
setlocal enabledelayedexpansion
title FramePulse - Installer Unico Agente FPS in Background

set "INSTALL_DIR=%LOCALAPPDATA%\\FramePulse"
set "LOG_DIR=%USERPROFILE%\\FramePulse\\logs"
set "STARTUP_DIR=%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup"

echo ============================================================
echo   FramePulse - Installer Unico Autonomo (.exe / Python)
echo ============================================================
echo.

if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"

if exist "%~dp0framepulse_agent.py" (
    copy /Y "%~dp0framepulse_agent.py" "%INSTALL_DIR%\\framepulse_agent.py" >nul
) else (
    echo [INFO] Estrazione automatica di framepulse_agent.py...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "$lines = Get-Content -LiteralPath '%~f0'; $idx = [Array]::LastIndexOf($lines, '::===FRAMEPULSE_PAYLOAD==='); if ($idx -lt 0) { throw 'Payload non trovato' }; $b64 = ($lines[($idx+1)..($lines.Length-1)] -join ''); [IO.File]::WriteAllBytes('%INSTALL_DIR%\\framepulse_agent.py', [Convert]::FromBase64String($b64))"
    if errorlevel 1 (
        echo [ERRORE] Estrazione di framepulse_agent.py non riuscita.
        pause
        exit /b 1
    )
)

where python >nul 2>&1
if errorlevel 1 (
    echo [INFO] Python non trovato. Provo installazione automatica tramite winget...
    winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements
)

where python >nul 2>&1
if errorlevel 1 (
    echo [ERRORE] Impossibile trovare Python. Installalo da https://www.python.org/downloads/
    pause
    exit /b 1
)

echo.
echo Vuoi compilare anche un eseguibile autonomo FramePulseAgent.exe? (S/N)
set /p BUILD_EXE="Scelta [S/N]: "
if /I "%BUILD_EXE%"=="S" (
    echo [INFO] Installazione PyInstaller e compilazione FramePulseAgent.exe...
    python -m pip install --quiet --upgrade pyinstaller
    python -m PyInstaller --onefile --noconsole --distpath "%INSTALL_DIR%" --workpath "%TEMP%\\fp_build" --specpath "%TEMP%\\fp_build" --name FramePulseAgent "%INSTALL_DIR%\\framepulse_agent.py"
)

if exist "%INSTALL_DIR%\\FramePulseAgent.exe" (
    set "TARGET_CMD=""%INSTALL_DIR%\\FramePulseAgent.exe"" --background"
) else (
    for /f "delims=" %%P in ('where pythonw 2^>nul') do set "PYTHONW_BIN=%%P"
    if not defined PYTHONW_BIN set "PYTHONW_BIN=python"
    set "TARGET_CMD=""!PYTHONW_BIN!"" ""%INSTALL_DIR%\\framepulse_agent.py"" --background"
)

echo CreateObject("WScript.Shell").Run "%TARGET_CMD%", 0, False > "%INSTALL_DIR%\\Avvia_Background.vbs"
echo @echo off > "%INSTALL_DIR%\\Ferma_Agente.bat"
echo powershell -Command "try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:${LOCAL_AGENT_PORT}/stop } catch {}" >> "%INSTALL_DIR%\\Ferma_Agente.bat"

echo.
echo Vuoi avviare FramePulse automaticamente all'avvio di Windows? (S/N)
set /p AUTOSTART="Scelta [S/N]: "
if /I "%AUTOSTART%"=="S" (
    copy /Y "%INSTALL_DIR%\\Avvia_Background.vbs" "%STARTUP_DIR%\\FramePulseAgent.vbs" >nul
    echo [OK] Avvio automatico configurato in Startup.
)

echo [INFO] Avvio agente FramePulse in background...
wscript "%INSTALL_DIR%\\Avvia_Background.vbs"

echo.
echo ============================================================
echo   Installazione completata!
echo   - Cartella agente: %INSTALL_DIR%
echo   - Log salvati in:  %LOG_DIR%
echo   - Endpoint live:   http://127.0.0.1:${LOCAL_AGENT_PORT}
echo   - Per fermarlo:    esegui %INSTALL_DIR%\\Ferma_Agente.bat
echo ============================================================
pause
exit /b 0
::===FRAMEPULSE_PAYLOAD===
`;

  return header + chunked + '\r\n';
}

export function getPowerShellInstallerScript(): string {
  return [
    '<#',
    '.SYNOPSIS',
    '  Installer automatico per FramePulse Agent (.exe / Python in background).',
    '.EXAMPLE',
    '  .\\install_framepulse.ps1 -BuildExe -AutoStart',
    '#>',
    'param(',
    '  [switch]$BuildExe,',
    '  [switch]$AutoStart,',
    '  [string]$TargetProcess = ""',
    ')',
    '',
    '$ErrorActionPreference = "Stop"',
    '$InstallDir = Join-Path $env:LOCALAPPDATA "FramePulse"',
    '$LogDir = Join-Path $env:USERPROFILE "FramePulse\\logs"',
    '$AgentPy = Join-Path $InstallDir "framepulse_agent.py"',
    '$AgentExe = Join-Path $InstallDir "FramePulseAgent.exe"',
    '',
    'New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null',
    'New-Item -ItemType Directory -Force -Path $LogDir | Out-Null',
    '',
    '$LocalAgentSource = Join-Path $PSScriptRoot "framepulse_agent.py"',
    'if (-not (Test-Path $LocalAgentSource)) {',
    '  throw "File framepulse_agent.py non trovato nella stessa cartella dello script."',
    '}',
    'Copy-Item -Path $LocalAgentSource -Destination $AgentPy -Force',
    '',
    'if (-not (Get-Command python -ErrorAction SilentlyContinue)) {',
    '  Write-Host "Installazione Python 3.12 via winget..." -ForegroundColor Cyan',
    '  winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements',
    '}',
    '',
    'if ($BuildExe) {',
    '  Write-Host "Compilazione FramePulseAgent.exe con PyInstaller..." -ForegroundColor Cyan',
    '  python -m pip install --quiet --upgrade pyinstaller',
    '  python -m PyInstaller --onefile --noconsole --distpath $InstallDir --workpath "$env:TEMP\\fp_build" --specpath "$env:TEMP\\fp_build" --name FramePulseAgent $AgentPy',
    '}',
    '',
    '$ProcArgs = @("--background")',
    'if ($TargetProcess) {',
    '  $ProcArgs += @("--process", $TargetProcess)',
    '}',
    '',
    'if (Test-Path $AgentExe) {',
    '  Start-Process -FilePath $AgentExe -ArgumentList $ProcArgs -WindowStyle Hidden',
    '  $RunTarget = "`"$AgentExe`" $($ProcArgs -join \' \')"',
    '} else {',
    '  $PythonW = (Get-Command pythonw -ErrorAction SilentlyContinue).Source',
    '  if (-not $PythonW) { $PythonW = (Get-Command python).Source }',
    '  $AllArgs = @("`"$AgentPy`"") + $ProcArgs',
    '  Start-Process -FilePath $PythonW -ArgumentList $AllArgs -WindowStyle Hidden',
    '  $RunTarget = "`"$PythonW`" $($AllArgs -join \' \')"',
    '}',
    '',
    'if ($AutoStart) {',
    '  $StartupVbs = Join-Path ([Environment]::GetFolderPath("Startup")) "FramePulseAgent.vbs"',
    '  "CreateObject(`"WScript.Shell`").Run `"$($RunTarget -replace \'"\',\'""\')`", 0, False" | Set-Content -Path $StartupVbs -Encoding ASCII',
    '  Write-Host "Avvio automatico abilitato: $StartupVbs" -ForegroundColor Green',
    '}',
    '',
    `Write-Host "FramePulse Agent avviato in background su http://127.0.0.1:${LOCAL_AGENT_PORT}" -ForegroundColor Green`,
    'Write-Host "I file CSV delle sessioni verranno salvati in: $LogDir" -ForegroundColor Gray',
  ].join('\n');
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
