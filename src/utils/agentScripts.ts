export const LOCAL_AGENT_PORT = 27182;

export interface DesktopBundleAssets {
  uiZlibBase64?: string;
  icoBase64?: string;
}

export function getPythonAgentScript(): string {
  return `#!/usr/bin/env python3
"""
FramePulse Standalone Desktop App & Telemetry Agent (v3.0)
- Interfaccia Desktop completa (PyWebView / Edge WebView2) identica alla console web
- Icona dedicata nella barra delle applicazioni e nelle Icone Nascoste (System Tray)
- Monitoraggio FPS, Min, Max, Avg, 1% Low e Frame Time (ms) in background o finestra
- Supporto RTSS Shared Memory v2, PresentMon ETW e Win32 High-Res Timer

Compilazione .exe autonomo:
  pyinstaller --onefile --noconsole --icon=FramePulse.ico --add-data "framepulse_ui.html;." --add-data "FramePulse.ico;." --hidden-import webview --hidden-import pystray --hidden-import PIL.Image --name FramePulse framepulse_agent.py
"""

from __future__ import annotations

import argparse
import csv
import ctypes
import ctypes.wintypes as wintypes
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import mmap
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import threading
import time
from typing import Any, Dict, List, Optional
import urllib.error
import urllib.request
import webbrowser

if sys.stdout is None:
    try:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    except Exception:
        pass
if sys.stderr is None:
    try:
        _fp_log_dir = Path.home() / "FramePulse" / "logs"
        _fp_log_dir.mkdir(parents=True, exist_ok=True)
        sys.stderr = open(_fp_log_dir / "desktop_app.log", "a", encoding="utf-8", buffering=1)
    except Exception:
        try:
            sys.stderr = open(os.devnull, "w", encoding="utf-8")
        except Exception:
            pass

try:
    import webview  # type: ignore[import-not-found]
    HAS_WEBVIEW = True
except Exception:
    webview = None  # type: ignore[assignment]
    HAS_WEBVIEW = False

try:
    import pystray  # type: ignore[import-not-found]
    from PIL import Image, ImageDraw  # type: ignore[import-not-found]
    HAS_TRAY = True
except Exception:
    pystray = None  # type: ignore[assignment]
    Image = None  # type: ignore[assignment]
    ImageDraw = None  # type: ignore[assignment]
    HAS_TRAY = False

try:
    import psutil  # type: ignore[import-not-found]
    HAS_PSUTIL = True
except Exception:
    psutil = None  # type: ignore[assignment]
    HAS_PSUTIL = False

try:
    import tkinter as tk
    HAS_TK = True
except Exception:
    tk = None  # type: ignore[assignment]
    HAS_TK = False

AGENT_PORT = ${LOCAL_AGENT_PORT}
DEFAULT_APP_DIR = Path.home() / "FramePulse"
DEFAULT_LOG_DIR = DEFAULT_APP_DIR / "logs"
DEFAULT_SETTINGS_PATH = DEFAULT_APP_DIR / "settings.json"
DEFAULT_SETTINGS: Dict[str, object] = {
    "closeExitsApp": True,
    "alwaysOnTop": False,
    "autosaveOnExit": True,
    "autosaveIntervalSec": 60,
    "autoOpenWebConsole": False,
    "startWithWindows": False,
    "monitorResources": True,
    "targetProcess": "",
    "windowBackend": "auto",
}


def get_resource_path(filename: str) -> Optional[Path]:
    candidates: List[Path] = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(Path(str(meipass)) / filename)
    candidates.append(Path(__file__).resolve().with_name(filename))
    local_app = os.environ.get("LOCALAPPDATA", "")
    if local_app:
        candidates.append(Path(local_app) / "FramePulse" / filename)
    candidates.append(DEFAULT_APP_DIR / filename)
    for p in candidates:
        if p.exists():
            return p
    return None


def _vbs_ascii_expr(value: str) -> str:
    parts: List[str] = []
    buf: List[str] = []
    for ch in value:
        code = ord(ch)
        if 32 <= code <= 126 and ch != '"':
            buf.append(ch)
        else:
            if buf:
                parts.append('"' + "".join(buf) + '"')
                buf = []
            parts.append(f"ChrW({code})")
    if buf:
        parts.append('"' + "".join(buf) + '"')
    return " & ".join(parts) if parts else '""'


def cleanup_legacy_autostart() -> None:
    if sys.platform != "win32":
        return
    try:
        appdata = os.environ.get("APPDATA", "")
        if appdata:
            startup_dir = Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"
            legacy_vbs = startup_dir / "FramePulseAgent.vbs"
            if legacy_vbs.exists():
                legacy_vbs.unlink()
    except Exception:
        pass
    try:
        local_app = os.environ.get("LOCALAPPDATA", "")
        if local_app:
            legacy_exe = Path(local_app) / "FramePulse" / "FramePulseAgent.exe"
            if legacy_exe.exists() and Path(sys.executable).resolve() != legacy_exe.resolve():
                legacy_exe.unlink()
    except Exception:
        pass


def write_launcher_vbs(target_path: Path, args: str = "", window_style: int = 0, runner_override: str = "") -> None:
    if runner_override:
        runner = Path(runner_override)
    else:
        py_exe = Path(sys.executable)
        pyw = py_exe.with_name("pythonw.exe")
        runner = pyw if pyw.exists() else py_exe
    runner_expr = _vbs_ascii_expr(str(runner))
    arg_suffix = f" {args.strip()}" if args.strip() else ""
    vbs_lines = [
        "On Error Resume Next",
        'Set sh = CreateObject("WScript.Shell")',
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        r'exePath = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%\\FramePulse\\FramePulse.exe")',
        r'pyPath = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%\\FramePulse\\framepulse_agent.py")',
        "If fso.FileExists(exePath) Then",
        f'  sh.Run """" & exePath & """{arg_suffix}", {int(window_style)}, False',
        "ElseIf fso.FileExists(pyPath) Then",
        f"  runnerPath = {runner_expr}",
        "  If fso.FileExists(runnerPath) Then",
        f'    sh.Run """" & runnerPath & """ """ & pyPath & """{arg_suffix}", {int(window_style)}, False',
        "  End If",
        "End If",
    ]
    target_path.parent.mkdir(parents=True, exist_ok=True)
    target_path.write_text("\\r\\n".join(vbs_lines) + "\\r\\n", encoding="ascii")


def sync_windows_autostart(enabled: bool) -> None:
    if sys.platform != "win32":
        return
    cleanup_legacy_autostart()
    try:
        appdata = os.environ.get("APPDATA", "")
        if not appdata:
            return
        startup_vbs = Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup" / "FramePulse.vbs"
        if not enabled:
            if startup_vbs.exists():
                startup_vbs.unlink()
            return
        write_launcher_vbs(startup_vbs, "--background", 0)
    except Exception:
        pass


def load_settings() -> Dict[str, object]:
    merged = dict(DEFAULT_SETTINGS)
    try:
        if DEFAULT_SETTINGS_PATH.exists():
            raw = json.loads(DEFAULT_SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for k, default_v in DEFAULT_SETTINGS.items():
                    if k in raw:
                        if isinstance(default_v, bool):
                            merged[k] = bool(raw[k])
                        elif isinstance(default_v, int):
                            merged[k] = int(raw[k])
                        else:
                            merged[k] = str(raw[k])
    except Exception:
        pass
    return merged


def save_settings(
    updates: Dict[str, object],
    buf: Optional["TelemetryBuffer"] = None,
    ui_ctrl: Optional["DesktopController"] = None,
) -> Dict[str, object]:
    current = load_settings()
    for k, default_v in DEFAULT_SETTINGS.items():
        if k in updates:
            if isinstance(default_v, bool):
                current[k] = bool(updates[k])
            elif isinstance(default_v, int):
                try:
                    current[k] = max(0, int(updates[k]))  # type: ignore[arg-type]
                except Exception:
                    current[k] = default_v
            else:
                current[k] = str(updates[k]).strip()
    DEFAULT_SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    DEFAULT_SETTINGS_PATH.write_text(json.dumps(current, indent=2), encoding="utf-8")
    if buf is not None:
        buf.target_process = str(current.get("targetProcess", "")).strip()
        buf.autosave_sec = int(current.get("autosaveIntervalSec", 60) or 0)
        buf.monitor_resources = bool(current.get("monitorResources", True))
    if "startWithWindows" in updates:
        sync_windows_autostart(bool(current.get("startWithWindows", False)))
    if ui_ctrl is not None:
        ui_ctrl.apply_on_top(bool(current.get("alwaysOnTop", False)))
    return current


IGNORED_PROCESS_NAMES = {
    "framepulse.exe",
    "framepulseagent.exe",
    "python.exe",
    "pythonw.exe",
    "msedgewebview2.exe",
    "conhost.exe",
    "explorer.exe",
}


class TelemetryBuffer:
    def __init__(
        self,
        target_process: str = "",
        autosave_sec: int = 60,
        monitor_resources: bool = True,
    ) -> None:
        self._lock = threading.Lock()
        self.target_process = target_process.strip()
        self.autosave_sec = autosave_sec
        self.monitor_resources = monitor_resources
        self.active_process = target_process.strip() or "Sistema / Gioco Attivo"
        self.source_mode = "dwm-timing"
        self.running = True
        self.start_ts = time.perf_counter()
        self.samples: List[Dict[str, float]] = []
        self.resource_history: List[Dict[str, object]] = []
        self.latest_resource: Optional[Dict[str, object]] = None
        self.peak_proc_cpu = 0.0
        self.peak_proc_ram = 0.0
        self.sum_proc_cpu = 0.0
        self.sum_tot_cpu = 0.0
        self.res_count = 0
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
            if len(self.samples) > 180000:
                self.samples = self.samples[-180000:]

    def add_resource_sample(self, sample: Dict[str, object]) -> None:
        with self._lock:
            proc_cpu = float(sample.get("processCpuPct", 0.0) or 0.0)
            tot_cpu = float(sample.get("totalCpuPct", 0.0) or 0.0)
            proc_ram = float(sample.get("processRamMb", 0.0) or 0.0)
            self.peak_proc_cpu = max(self.peak_proc_cpu, proc_cpu)
            self.peak_proc_ram = max(self.peak_proc_ram, proc_ram)
            self.sum_proc_cpu += proc_cpu
            self.sum_tot_cpu += tot_cpu
            self.res_count += 1
            self.latest_resource = sample

            compact = {
                "t": sample.get("t", 0.0),
                "processCpuPct": sample.get("processCpuPct", 0.0),
                "totalCpuPct": sample.get("totalCpuPct", 0.0),
                "processRamMb": sample.get("processRamMb", 0.0),
                "totalRamUsedMb": sample.get("totalRamUsedMb", 0.0),
                "totalRamMb": sample.get("totalRamMb", 0.0),
                "processGpuPct": sample.get("processGpuPct"),
                "totalGpuPct": sample.get("totalGpuPct"),
                "processVramMb": sample.get("processVramMb"),
                "totalVramMb": sample.get("totalVramMb"),
            }
            self.resource_history.append(compact)
            if len(self.resource_history) > 3600:
                self.resource_history = self.resource_history[-3600:]

    def _build_resource_summary(self, limit: int = 300) -> Dict[str, object]:
        if not self.monitor_resources:
            return {
                "enabled": False,
                "processName": self.active_process,
                "processPidCount": 0,
                "processCpuPct": 0.0,
                "avgProcessCpuPct": 0.0,
                "peakProcessCpuPct": 0.0,
                "totalCpuPct": 0.0,
                "avgTotalCpuPct": 0.0,
                "processRamMb": 0.0,
                "peakProcessRamMb": 0.0,
                "totalRamUsedMb": 0.0,
                "totalRamMb": 0.0,
                "totalRamPct": 0.0,
                "history": [],
            }
        latest = self.latest_resource or {}
        cnt = max(1, self.res_count)
        tot_ram = float(latest.get("totalRamMb", 0.0) or 0.0)
        used_ram = float(latest.get("totalRamUsedMb", 0.0) or 0.0)
        hist = self.resource_history[-limit:] if limit > 0 else list(self.resource_history)
        return {
            "enabled": True,
            "processName": str(latest.get("processName") or self.active_process),
            "processPidCount": int(latest.get("processPidCount", 0) or 0),
            "processCpuPct": float(latest.get("processCpuPct", 0.0) or 0.0),
            "avgProcessCpuPct": round(self.sum_proc_cpu / cnt, 1),
            "peakProcessCpuPct": round(self.peak_proc_cpu, 1),
            "totalCpuPct": float(latest.get("totalCpuPct", 0.0) or 0.0),
            "avgTotalCpuPct": round(self.sum_tot_cpu / cnt, 1),
            "processRamMb": float(latest.get("processRamMb", 0.0) or 0.0),
            "peakProcessRamMb": round(self.peak_proc_ram, 1),
            "totalRamUsedMb": used_ram,
            "totalRamMb": tot_ram,
            "totalRamPct": round((used_ram / tot_ram) * 100.0, 1) if tot_ram > 0 else 0.0,
            "processGpuPct": latest.get("processGpuPct"),
            "totalGpuPct": latest.get("totalGpuPct"),
            "processVramMb": latest.get("processVramMb"),
            "totalVramUsedMb": latest.get("totalVramUsedMb"),
            "totalVramMb": latest.get("totalVramMb"),
            "collectorSource": str(latest.get("collectorSource") or ("psutil" if HAS_PSUTIL else "win32-api")),
            "history": hist,
        }

    def snapshot(self, limit: int = 2400) -> Dict[str, object]:
        with self._lock:
            all_s = self.samples
            tail = all_s[-limit:] if limit > 0 else list(all_s)
            total = len(all_s)
            res_summary = self._build_resource_summary(limit=300 if limit > 0 else 1800)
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
                    "resources": res_summary,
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
                "resources": res_summary,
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
            self.resource_history.clear()
            self.latest_resource = None
            self.peak_proc_cpu = 0.0
            self.peak_proc_ram = 0.0
            self.sum_proc_cpu = 0.0
            self.sum_tot_cpu = 0.0
            self.res_count = 0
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
    if sys.platform != "win32":
        return None
    try:
        shm = mmap.mmap(-1, 4096, tagname="RTSSSharedMemoryV2", access=mmap.ACCESS_READ)
        try:
            sig, version, app_entry_size, app_arr_offset, app_arr_size, osd_entry_size, osd_arr_offset, osd_arr_size, osd_frame = struct.unpack_from("<9I", shm, 0)
            if sig != 0x52545353 or app_arr_size == 0:
                return None
            for idx in range(min(app_arr_size, 16)):
                offset = app_arr_offset + idx * app_entry_size
                if offset + 280 > len(shm):
                    break
                pid = struct.unpack_from("<I", shm, offset)[0]
                if pid == 0:
                    continue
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

    last_t = time.perf_counter()
    last_proc_check = 0.0
    cached_proc = buf.target_process or "Sistema Attivo"

    while buf.running:
        now = time.perf_counter()
        if now - last_proc_check > 1.5:
            fg = get_foreground_process_name()
            if fg and fg.lower() not in {"framepulse.exe", "framepulseagent.exe", "python.exe", "pythonw.exe", "msedgewebview2.exe"}:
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


class ResourceCollector:
    """Rileva CPU, RAM e GPU/VRAM del gioco/app a confronto con il totale PC."""

    def __init__(self) -> None:
        self._proc_cache: Dict[int, Any] = {}
        self._prev_sys_times: Optional[tuple] = None
        self._prev_proc_times: Dict[int, int] = {}
        self._prev_wall = time.perf_counter()
        self._nvidia_smi = shutil.which("nvidia-smi")
        if not self._nvidia_smi and sys.platform == "win32":
            cand = Path(r"C:\\Windows\\System32\\nvidia-smi.exe")
            if cand.exists():
                self._nvidia_smi = str(cand)
        self._last_gpu_ts = 0.0
        self._cached_gpu: Dict[str, Any] = {}
        if HAS_PSUTIL and psutil is not None:
            try:
                psutil.cpu_percent(interval=None)
            except Exception:
                pass

    def _query_nvidia_gpu(self, matching_pids: set) -> Dict[str, Any]:
        now = time.perf_counter()
        if not self._nvidia_smi:
            return {}
        if now - self._last_gpu_ts < 1.5 and self._cached_gpu:
            return self._cached_gpu
        self._last_gpu_ts = now
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        res: Dict[str, Any] = {}
        try:
            out = subprocess.check_output(
                [
                    self._nvidia_smi,
                    "--query-gpu=utilization.gpu,memory.used,memory.total",
                    "--format=csv,noheader,nounits",
                ],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=1.0,
                creationflags=flags,
            ).strip()
            if out:
                parts = [p.strip() for p in out.splitlines()[0].split(",")]
                if len(parts) >= 3:
                    res["totalGpuPct"] = round(float(parts[0]), 1)
                    res["totalVramUsedMb"] = round(float(parts[1]), 1)
                    res["totalVramMb"] = round(float(parts[2]), 1)
        except Exception:
            pass

        if matching_pids and "totalVramMb" in res:
            try:
                out_procs = subprocess.check_output(
                    [
                        self._nvidia_smi,
                        "--query-compute-apps=pid,used_memory",
                        "--format=csv,noheader,nounits",
                    ],
                    stderr=subprocess.DEVNULL,
                    text=True,
                    timeout=1.0,
                    creationflags=flags,
                ).strip()
                proc_vram = 0.0
                for line in out_procs.splitlines():
                    p = [x.strip() for x in line.split(",")]
                    if len(p) >= 2 and p[0].isdigit() and int(p[0]) in matching_pids:
                        proc_vram += float(p[1])
                if proc_vram > 0:
                    res["processVramMb"] = round(proc_vram, 1)
            except Exception:
                pass
        self._cached_gpu = res
        return res

    def _collect_win32_ctypes(self, target_lower: str) -> Optional[Dict[str, object]]:
        if sys.platform != "win32":
            return None
        try:
            kernel32 = ctypes.windll.kernel32
            psapi = ctypes.windll.psapi

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", wintypes.DWORD),
                    ("dwMemoryLoad", wintypes.DWORD),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            mem = MEMORYSTATUSEX()
            mem.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            kernel32.GlobalMemoryStatusEx(ctypes.byref(mem))
            total_ram_mb = mem.ullTotalPhys / (1024.0 * 1024.0)
            used_ram_mb = (mem.ullTotalPhys - mem.ullAvailPhys) / (1024.0 * 1024.0)

            idle_ft, kernel_ft, user_ft = wintypes.FILETIME(), wintypes.FILETIME(), wintypes.FILETIME()
            kernel32.GetSystemTimes(ctypes.byref(idle_ft), ctypes.byref(kernel_ft), ctypes.byref(user_ft))
            to_int = lambda ft: (ft.dwHighDateTime << 32) | ft.dwLowDateTime
            idle_v, kern_v, user_v = to_int(idle_ft), to_int(kernel_ft), to_int(user_ft)
            total_cpu_pct = 0.0
            sys_total_delta = 1
            if self._prev_sys_times is not None:
                p_idle, p_kern, p_user = self._prev_sys_times
                d_idle = max(0, idle_v - p_idle)
                d_sys = max(1, (kern_v - p_kern) + (user_v - p_user))
                sys_total_delta = d_sys
                total_cpu_pct = max(0.0, min(100.0, ((d_sys - d_idle) / d_sys) * 100.0))
            self._prev_sys_times = (idle_v, kern_v, user_v)

            class PROCESSENTRY32W(ctypes.Structure):
                _fields_ = [
                    ("dwSize", wintypes.DWORD),
                    ("cntUsage", wintypes.DWORD),
                    ("th32ProcessID", wintypes.DWORD),
                    ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
                    ("th32ModuleID", wintypes.DWORD),
                    ("cntThreads", wintypes.DWORD),
                    ("th32ParentProcessID", wintypes.DWORD),
                    ("pcPriClassBase", ctypes.c_long),
                    ("dwFlags", wintypes.DWORD),
                    ("szExeFile", ctypes.c_wchar * 260),
                ]

            class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            snap = kernel32.CreateToolhelp32Snapshot(0x00000002, 0)
            matched_pids: set = set()
            proc_ram_mb = 0.0
            proc_cpu_pct = 0.0
            if snap != wintypes.HANDLE(-1).value:
                try:
                    pe = PROCESSENTRY32W()
                    pe.dwSize = ctypes.sizeof(PROCESSENTRY32W)
                    ok = kernel32.Process32FirstW(snap, ctypes.byref(pe))
                    while ok:
                        exe_name = pe.szExeFile.lower()
                        if target_lower and (target_lower in exe_name or exe_name == target_lower):
                            pid = int(pe.th32ProcessID)
                            matched_pids.add(pid)
                            h = kernel32.OpenProcess(0x0400 | 0x0010, False, pid)
                            if h:
                                try:
                                    pmc = PROCESS_MEMORY_COUNTERS()
                                    pmc.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
                                    if psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
                                        proc_ram_mb += pmc.WorkingSetSize / (1024.0 * 1024.0)
                                    c_ft, e_ft, k_ft, u_ft = wintypes.FILETIME(), wintypes.FILETIME(), wintypes.FILETIME(), wintypes.FILETIME()
                                    if kernel32.GetProcessTimes(h, ctypes.byref(c_ft), ctypes.byref(e_ft), ctypes.byref(k_ft), ctypes.byref(u_ft)):
                                        tot_t = to_int(k_ft) + to_int(u_ft)
                                        if pid in self._prev_proc_times and sys_total_delta > 1:
                                            proc_cpu_pct += max(0.0, (tot_t - self._prev_proc_times[pid]) / sys_total_delta) * 100.0
                                        self._prev_proc_times[pid] = tot_t
                                finally:
                                    kernel32.CloseHandle(h)
                        ok = kernel32.Process32NextW(snap, ctypes.byref(pe))
                finally:
                    kernel32.CloseHandle(snap)

            gpu = self._query_nvidia_gpu(matched_pids)
            total_cpu_pct = max(total_cpu_pct, proc_cpu_pct)
            return {
                "processPidCount": len(matched_pids),
                "processCpuPct": round(min(100.0, proc_cpu_pct), 1),
                "totalCpuPct": round(min(100.0, total_cpu_pct), 1),
                "processRamMb": round(proc_ram_mb, 1),
                "totalRamUsedMb": round(used_ram_mb, 1),
                "totalRamMb": round(total_ram_mb, 1),
                "collectorSource": "Win32 API + NVML" if gpu else "Win32 API",
                **gpu,
            }
        except Exception:
            return None

    def _collect_linux_proc(self, target_lower: str) -> Dict[str, object]:
        total_ram_mb = 8192.0
        avail_ram_mb = 4096.0
        try:
            meminfo: Dict[str, float] = {}
            for line in Path("/proc/meminfo").read_text(encoding="utf-8", errors="ignore").splitlines():
                if ":" in line:
                    k, v = line.split(":", 1)
                    nums = v.strip().split()
                    if nums and nums[0].isdigit():
                        meminfo[k] = float(nums[0]) / 1024.0
            total_ram_mb = meminfo.get("MemTotal", 8192.0)
            avail_ram_mb = meminfo.get("MemAvailable", meminfo.get("MemFree", 4096.0))
        except Exception:
            pass
        used_ram_mb = max(0.0, total_ram_mb - avail_ram_mb)

        total_cpu_pct = 0.0
        sys_delta = 1
        try:
            first = Path("/proc/stat").read_text(encoding="utf-8").splitlines()[0].split()
            vals = [int(x) for x in first[1:8]]
            idle_v = vals[3] + (vals[4] if len(vals) > 4 else 0)
            tot_v = sum(vals)
            if self._prev_sys_times is not None:
                p_idle, p_tot = self._prev_sys_times[0], self._prev_sys_times[1]
                sys_delta = max(1, tot_v - p_tot)
                total_cpu_pct = max(0.0, min(100.0, ((sys_delta - max(0, idle_v - p_idle)) / sys_delta) * 100.0))
            self._prev_sys_times = (idle_v, tot_v)
        except Exception:
            pass

        matched_pids: set = set()
        proc_ram_mb = 0.0
        proc_cpu_pct = 0.0
        page_size_mb = os.sysconf("SC_PAGE_SIZE") / (1024.0 * 1024.0) if hasattr(os, "sysconf") else (4096.0 / (1024.0 * 1024.0))
        try:
            for entry in Path("/proc").iterdir():
                if not entry.name.isdigit():
                    continue
                pid = int(entry.name)
                try:
                    comm = (entry / "comm").read_text(encoding="utf-8", errors="ignore").strip().lower()
                    if target_lower and target_lower in comm:
                        stat_raw = (entry / "stat").read_text(encoding="utf-8", errors="ignore")
                        rparen = stat_raw.rfind(")")
                        if rparen > 0:
                            fields = stat_raw[rparen + 2 :].split()
                            utime, stime = int(fields[11]), int(fields[12])
                            rss_pages = int(fields[21])
                            matched_pids.add(pid)
                            proc_ram_mb += rss_pages * page_size_mb
                            tot_ticks = utime + stime
                            if pid in self._prev_proc_times and sys_delta > 1:
                                proc_cpu_pct += max(0.0, (tot_ticks - self._prev_proc_times[pid]) / sys_delta) * 100.0
                            self._prev_proc_times[pid] = tot_ticks
                except Exception:
                    continue
        except Exception:
            pass

        total_cpu_pct = max(total_cpu_pct, proc_cpu_pct)
        return {
            "processPidCount": len(matched_pids),
            "processCpuPct": round(min(100.0, proc_cpu_pct), 1),
            "totalCpuPct": round(min(100.0, total_cpu_pct), 1),
            "processRamMb": round(proc_ram_mb, 1),
            "totalRamUsedMb": round(used_ram_mb, 1),
            "totalRamMb": round(total_ram_mb, 1),
            "collectorSource": "/proc Linux",
        }

    def collect(self, buf: TelemetryBuffer) -> Dict[str, object]:
        proc_label = (buf.target_process or buf.active_process or "").strip()
        target_lower = proc_label.lower()
        if target_lower in {"sistema attivo", "sistema / gioco attivo", "desktop session"}:
            fg = get_foreground_process_name()
            if fg and fg.lower() not in IGNORED_PROCESS_NAMES:
                proc_label = fg
                target_lower = fg.lower()
            else:
                target_lower = ""

        t_rel = round(time.perf_counter() - buf.start_ts, 1)

        if HAS_PSUTIL and psutil is not None:
            try:
                vm = psutil.virtual_memory()
                total_ram_mb = vm.total / (1024.0 * 1024.0)
                used_ram_mb = (vm.total - vm.available) / (1024.0 * 1024.0)
                total_cpu_pct = float(psutil.cpu_percent(interval=None))
                logical_cpus = max(1, int(psutil.cpu_count(logical=True) or 1))

                matched_pids: set = set()
                proc_ram_mb = 0.0
                proc_cpu_pct = 0.0
                seen_pids: set = set()

                for p in psutil.process_iter(["pid", "name", "memory_info"]):
                    try:
                        info = p.info
                        pname = str(info.get("name") or "").lower()
                        pid = int(info.get("pid") or 0)
                        if target_lower and (target_lower in pname or pname == target_lower):
                            seen_pids.add(pid)
                            matched_pids.add(pid)
                            mem_info = info.get("memory_info")
                            if mem_info is not None:
                                proc_ram_mb += float(mem_info.rss) / (1024.0 * 1024.0)
                            cached = self._proc_cache.get(pid)
                            if cached is None:
                                cached = psutil.Process(pid)
                                cached.cpu_percent(interval=None)
                                self._proc_cache[pid] = cached
                            else:
                                proc_cpu_pct += float(cached.cpu_percent(interval=None)) / logical_cpus
                    except Exception:
                        continue

                for stale_pid in list(self._proc_cache.keys()):
                    if stale_pid not in seen_pids:
                        self._proc_cache.pop(stale_pid, None)

                gpu = self._query_nvidia_gpu(matched_pids)
                total_cpu_pct = max(total_cpu_pct, proc_cpu_pct)
                return {
                    "t": t_rel,
                    "processName": proc_label or "Sistema / Gioco Attivo",
                    "processPidCount": len(matched_pids),
                    "processCpuPct": round(min(100.0, proc_cpu_pct), 1),
                    "totalCpuPct": round(min(100.0, total_cpu_pct), 1),
                    "processRamMb": round(proc_ram_mb, 1),
                    "totalRamUsedMb": round(used_ram_mb, 1),
                    "totalRamMb": round(total_ram_mb, 1),
                    "collectorSource": "psutil + NVML" if gpu else "psutil",
                    **gpu,
                }
            except Exception:
                pass

        win_data = self._collect_win32_ctypes(target_lower)
        if win_data is not None:
            return {"t": t_rel, "processName": proc_label or "Sistema / Gioco Attivo", **win_data}

        lin_data = self._collect_linux_proc(target_lower)
        return {"t": t_rel, "processName": proc_label or "Sistema / Gioco Attivo", **lin_data}


def resource_loop(buf: TelemetryBuffer) -> None:
    collector = ResourceCollector()
    while buf.running:
        if buf.monitor_resources:
            try:
                sample = collector.collect(buf)
                buf.add_resource_sample(sample)
            except Exception:
                pass
        time.sleep(1.0)


FALLBACK_CONSOLE_HTML = """<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>FramePulse — Console Locale</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: #07090E; color: #F1F5F9; }
  .wrap { max-width: 1120px; margin: 0 auto; padding: 20px; }
  .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; border-bottom: 1px solid #1E293B; padding-bottom: 14px; }
  .brand { font-size: 18px; font-weight: 700; }
  .meta { font-size: 12px; color: #94A3B8; font-family: ui-monospace, Consolas, monospace; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  button { border: 1px solid #334155; background: #0F141E; color: #E2E8F0; border-radius: 6px; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
  button.primary { background: #22D3EE; color: #020617; border-color: #22D3EE; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin: 16px 0; }
  .card { background: #0B0F17; border: 1px solid #1E293B; border-radius: 8px; padding: 12px; }
  .lbl { font-size: 11px; color: #94A3B8; text-transform: uppercase; }
  .val { font-size: 24px; font-weight: 700; font-family: ui-monospace, Consolas, monospace; margin-top: 4px; }
  .res-panel { background: #0B0F17; border: 1px solid #1E293B; border-radius: 8px; padding: 14px; margin-bottom: 16px; font-size: 12px; }
  .bar-bg { height: 10px; background: #07090E; border: 1px solid #1E293B; border-radius: 4px; overflow: hidden; display: flex; margin: 6px 0; }
  .bar-game { background: #22D3EE; height: 100%; }
  .bar-pc { background: #64748B; height: 100%; }
  canvas { width: 100%; height: 240px; display: block; background: #0B0F17; border: 1px solid #1E293B; border-radius: 8px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div><div class="brand">FramePulse — Telemetria FPS</div><div class="meta" id="metaLine">Connessione...</div></div>
    <div class="actions">
      <label style="font-size:12px;color:#CBD5E1;display:flex;align-items:center;gap:6px;cursor:pointer;">
        <input type="checkbox" id="chkRes" checked onchange="fetch('/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({monitorResources:this.checked})})" />
        Monitora Risorse PC
      </label>
      <button onclick="fetch('/reset',{method:'POST'})">Azzera</button>
      <button class="primary" onclick="fetch('/save',{method:'POST'})">Salva CSV</button>
      <button onclick="fetch('/stop',{method:'POST'})">Termina App</button>
    </div>
  </div>
  <div class="kpis">
    <div class="card"><div class="lbl">FPS</div><div class="val" id="kCur">0.0</div></div>
    <div class="card"><div class="lbl">AVG</div><div class="val" id="kAvg">0.0</div></div>
    <div class="card"><div class="lbl">MIN</div><div class="val" id="kMin">0.0</div></div>
    <div class="card"><div class="lbl">MAX</div><div class="val" id="kMax">0.0</div></div>
    <div class="card"><div class="lbl">1% Low</div><div class="val" id="kLow">0.0</div></div>
  </div>
  <div class="res-panel" id="resBox">
    <div style="display:flex;justify-content:space-between;margin-bottom:8px;"><strong>Risorse: Gioco vs Totale PC</strong><span class="meta" id="resProc">—</span></div>
    <div>CPU — <span class="meta" id="resCpuTxt">0% / 0%</span></div>
    <div class="bar-bg"><div class="bar-game" id="bCpuG" style="width:0%"></div><div class="bar-pc" id="bCpuP" style="width:0%"></div></div>
    <div style="margin-top:8px;">RAM — <span class="meta" id="resRamTxt">0 MB / 0 MB</span></div>
    <div class="bar-bg"><div class="bar-game" id="bRamG" style="width:0%"></div><div class="bar-pc" id="bRamP" style="width:0%"></div></div>
  </div>
  <canvas id="chart"></canvas>
</div>
<script>
const c = document.getElementById('chart'), ctx = c.getContext('2d');
setInterval(async () => {
  try {
    const d = await (await fetch('/status')).json();
    document.getElementById('kCur').textContent = Number(d.currentFps||0).toFixed(1);
    document.getElementById('kAvg').textContent = Number(d.avgFps||0).toFixed(1);
    document.getElementById('kMin').textContent = Number(d.minFps||0).toFixed(1);
    document.getElementById('kMax').textContent = Number(d.maxFps||0).toFixed(1);
    document.getElementById('kLow').textContent = Number(d.onePercentLow||0).toFixed(1);
    document.getElementById('metaLine').textContent = (d.process||'Sistema') + ' · Frame: ' + (d.totalFrames||0);
    const r = d.resources || {};
    document.getElementById('resBox').style.display = r.enabled === false ? 'none' : 'block';
    if (r.enabled !== false) {
      const gc = Number(r.processCpuPct||0), tc = Math.max(gc, Number(r.totalCpuPct||0));
      document.getElementById('resProc').textContent = r.processName || d.process || '—';
      document.getElementById('resCpuTxt').textContent = 'Gioco ' + gc.toFixed(1) + '% / Totale PC ' + tc.toFixed(1) + '%';
      document.getElementById('bCpuG').style.width = Math.min(100, gc) + '%';
      document.getElementById('bCpuP').style.width = Math.max(0, Math.min(100-gc, tc-gc)) + '%';
      const gr = Number(r.processRamMb||0), ur = Math.max(gr, Number(r.totalRamUsedMb||0)), tr = Math.max(1, Number(r.totalRamMb||1));
      document.getElementById('resRamTxt').textContent = 'Gioco ' + Math.round(gr) + ' MB / Usata PC ' + Math.round(ur) + ' MB di ' + Math.round(tr) + ' MB';
      const gp = (gr/tr)*100, pp = ((ur-gr)/tr)*100;
      document.getElementById('bRamG').style.width = Math.min(100, gp) + '%';
      document.getElementById('bRamP').style.width = Math.max(0, pp) + '%';
    }
  } catch(e) {}
}, 500);
</script>
</body>
</html>
"""


def load_desktop_ui_html() -> str:
    ui_path = get_resource_path("framepulse_ui.html")
    if ui_path is not None:
        try:
            return ui_path.read_text(encoding="utf-8")
        except Exception:
            pass
    return FALLBACK_CONSOLE_HTML


def open_folder_native(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    if sys.platform == "win32":
        try:
            os.startfile(str(path))  # type: ignore[attr-defined]
            return
        except Exception:
            pass
    webbrowser.open(path.as_uri())


def apply_window_icon_win32(title: str = "FramePulse") -> None:
    if sys.platform != "win32":
        return
    ico_path = get_resource_path("FramePulse.ico")
    if ico_path is None:
        return
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, title)
        if not hwnd:
            return
        IMAGE_ICON = 1
        LR_LOADFROMFILE = 0x0010
        WM_SETICON = 0x0080
        hicon_small = user32.LoadImageW(None, str(ico_path), IMAGE_ICON, 16, 16, LR_LOADFROMFILE)
        hicon_big = user32.LoadImageW(None, str(ico_path), IMAGE_ICON, 48, 48, LR_LOADFROMFILE)
        if hicon_small:
            user32.SendMessageW(hwnd, WM_SETICON, 0, hicon_small)
        if hicon_big:
            user32.SendMessageW(hwnd, WM_SETICON, 1, hicon_big)
    except Exception:
        pass


class DesktopController:
    def __init__(self, port: int, buf: TelemetryBuffer, log_dir: Path) -> None:
        self.port = port
        self.buf = buf
        self.log_dir = log_dir
        self.window: Any = None
        self.tray_icon: Any = None
        self.server: Optional[ThreadingHTTPServer] = None
        self.force_hide = False
        self.hidden_in_tray = False
        self.ui_served_event = threading.Event()

    def apply_on_top(self, on_top: bool) -> None:
        if self.window is not None:
            try:
                self.window.on_top = on_top
            except Exception:
                pass

    def hide_window(self) -> None:
        self.hidden_in_tray = True
        if self.window is not None:
            try:
                self.force_hide = True
                self.window.hide()
            except Exception:
                pass

    def show_window(self, compact: bool = False) -> None:
        self.hidden_in_tray = False
        self.force_hide = False
        if self.window is not None:
            try:
                if compact:
                    self.window.load_url(f"http://127.0.0.1:{self.port}/?desktop=1&compact=1")
                self.window.show()
                self.window.restore()
                apply_window_icon_win32("FramePulse")
                return
            except Exception:
                pass
        # Se avviato in background senza WebView ancora aperta, apri finestra in processo client dedicato
        url_suffix = "?desktop=1&compact=1" if compact else "?desktop=1"
        launch_standalone_window_process(self.port, url_suffix)

    def shutdown_all(self) -> None:
        self.buf.running = False
        if load_settings().get("autosaveOnExit", True):
            self.buf.export_csv(self.log_dir)
        if self.tray_icon is not None:
            try:
                self.tray_icon.stop()
            except Exception:
                pass
        if self.window is not None:
            try:
                self.window.destroy()
            except Exception:
                pass
        if self.server is not None:
            try:
                self.server.server_close()
            except Exception:
                pass
        os._exit(0)


def create_tray_image() -> Any:
    ico_path = get_resource_path("FramePulse.ico")
    if ico_path is not None and Image is not None:
        try:
            return Image.open(str(ico_path))
        except Exception:
            pass
    if Image is not None and ImageDraw is not None:
        img = Image.new("RGBA", (64, 64), (11, 15, 23, 255))
        draw = ImageDraw.Draw(img)
        draw.rounded_rectangle([2, 2, 61, 61], radius=14, outline=(14, 116, 144, 255), width=3)
        draw.line([(10, 36), (20, 36), (26, 46), (33, 15), (39, 43), (44, 29), (48, 36), (54, 36)], fill=(34, 211, 238, 255), width=4)
        draw.ellipse([46, 12, 54, 20], fill=(52, 211, 153, 255))
        return img
    return None


def start_system_tray(ctrl: DesktopController) -> None:
    if not HAS_TRAY or pystray is None:
        return
    tray_img = create_tray_image()
    if tray_img is None:
        return

    menu = pystray.Menu(
        pystray.MenuItem("Apri FramePulse", lambda icon, item: ctrl.show_window(compact=False), default=True),
        pystray.MenuItem("Overlay Compatto", lambda icon, item: ctrl.show_window(compact=True)),
        pystray.MenuItem("Azzera Monitoraggio", lambda icon, item: ctrl.buf.reset()),
        pystray.MenuItem("Salva Log CSV Adesso", lambda icon, item: ctrl.buf.export_csv(ctrl.log_dir)),
        pystray.MenuItem("Apri Cartella Log", lambda icon, item: open_folder_native(ctrl.log_dir)),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("Termina FramePulse", lambda icon, item: threading.Thread(target=ctrl.shutdown_all, daemon=True).start()),
    )
    icon = pystray.Icon("FramePulse", tray_img, "FramePulse — Monitor FPS", menu)
    ctrl.tray_icon = icon

    def tooltip_updater() -> None:
        while ctrl.buf.running:
            time.sleep(2.0)
            try:
                snap = ctrl.buf.snapshot(limit=10)
                cur = float(snap.get("currentFps", 0.0) or 0.0)
                avg = float(snap.get("avgFps", 0.0) or 0.0)
                icon.title = f"FramePulse — {cur:.0f} FPS (AVG {avg:.0f})"
            except Exception:
                pass

    threading.Thread(target=tooltip_updater, daemon=True).start()
    threading.Thread(target=icon.run, daemon=True).start()


def find_edge_or_chrome() -> Optional[str]:
    candidates = [
        shutil.which("msedge"),
        r"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        r"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        shutil.which("chrome"),
        r"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    ]
    for c in candidates:
        if c and Path(c).exists():
            return c
    return None


def launch_standalone_window_process(port: int, query: str = "?desktop=1") -> None:
    url = f"http://127.0.0.1:{port}/{query}"
    if getattr(sys, "frozen", False):
        subprocess.Popen([sys.executable, "--window-only", "--query", query])
        return
    py_exe = Path(sys.executable)
    pyw = py_exe.with_name("pythonw.exe")
    runner = str(pyw if pyw.exists() else py_exe)
    subprocess.Popen([runner, str(Path(__file__).resolve()), "--window-only", "--query", query])


def wait_for_server(port: int, timeout_sec: float = 4.0) -> bool:
    deadline = time.time() + timeout_sec
    url = f"http://127.0.0.1:{port}/status"
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=0.6) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.1)
    return False


def _launch_chromium_app_window(port: int, url: str, ctrl: Optional[DesktopController]) -> bool:
    browser_bin = find_edge_or_chrome()
    if not browser_bin:
        return False
    profile_dir = DEFAULT_APP_DIR / "app_profile"
    profile_dir.mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen([
        browser_bin,
        f"--app={url}",
        "--new-window",
        f"--user-data-dir={profile_dir}",
        "--window-size=1280,820",
        "--disable-background-timer-throttling",
    ])
    proc.wait()
    if bool(load_settings().get("closeExitsApp", True)):
        if ctrl is not None:
            ctrl.shutdown_all()
        else:
            try:
                urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/stop", data=b"", method="POST"), timeout=1.5)
            except Exception:
                pass
    return True


def _log_boot(message: str) -> None:
    try:
        DEFAULT_LOG_DIR.mkdir(parents=True, exist_ok=True)
        with (DEFAULT_LOG_DIR / "desktop_app.log").open("a", encoding="utf-8") as fh:
            fh.write(f"[{datetime.now().isoformat(timespec='seconds')}] {message}\\n")
    except Exception:
        pass


def _is_edge_app_preferred() -> bool:
    try:
        if DEFAULT_SETTINGS_PATH.exists():
            raw = json.loads(DEFAULT_SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and raw.get("windowBackend") == "edge-app":
                return True
    except Exception:
        pass
    return False


def _save_window_backend_preference(backend: str) -> None:
    try:
        raw: Dict[str, object] = {}
        if DEFAULT_SETTINGS_PATH.exists():
            loaded = json.loads(DEFAULT_SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                raw = loaded
        raw["windowBackend"] = backend
        DEFAULT_SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
        DEFAULT_SETTINGS_PATH.write_text(json.dumps(raw, indent=2), encoding="utf-8")
    except Exception:
        pass


def _prepare_webview_storage() -> Path:
    wv_dir = DEFAULT_APP_DIR / "webview_profile"
    try:
        wv_dir.mkdir(parents=True, exist_ok=True)
        # Rimuove eventuali lock corrotti lasciati da avvii interrotti
        for lock_name in ("SingletonLock", "SingletonCookie", "SingletonSocket"):
            lp = wv_dir / lock_name
            if lp.exists():
                try:
                    lp.unlink()
                except Exception:
                    pass
    except Exception:
        pass
    return wv_dir


def run_window_loop(port: int, query: str = "?desktop=1", ctrl: Optional[DesktopController] = None) -> None:
    url = f"http://127.0.0.1:{port}/{query}"
    wait_for_server(port, timeout_sec=4.0)
    settings = load_settings()

    if _is_edge_app_preferred() and find_edge_or_chrome() is not None:
        if _launch_chromium_app_window(port, url, ctrl):
            return

    if HAS_WEBVIEW and webview is not None:
        wv_failed = threading.Event()
        wv_loaded = threading.Event()
        fallback_triggered = [False]
        if ctrl is not None:
            ctrl.ui_served_event.clear()

        # pywebview cattura internamente l'eccezione WebView2 (es. 0x8007139F) e la scrive su logger/stderr
        class _WvFailHandler(logging.Handler):
            def emit(self, record: logging.LogRecord) -> None:
                try:
                    msg = record.getMessage()
                    if "WebView2 initialization failed" in msg or "0x8007139F" in msg or "CoreWebView2" in msg:
                        wv_failed.set()
                except Exception:
                    pass

        class _StderrTap:
            def __init__(self, wrapped: Any) -> None:
                self._wrapped = wrapped

            def write(self, data: str) -> int:
                if data and ("WebView2 initialization failed" in data or "0x8007139F" in data):
                    wv_failed.set()
                try:
                    if self._wrapped is not None:
                        return int(self._wrapped.write(data) or len(data))
                except Exception:
                    pass
                return len(data)

            def flush(self) -> None:
                try:
                    if self._wrapped is not None:
                        self._wrapped.flush()
                except Exception:
                    pass

            def isatty(self) -> bool:
                return False

        wv_logger = logging.getLogger("pywebview")
        log_handler = _WvFailHandler()
        wv_logger.addHandler(log_handler)
        orig_stderr = sys.stderr
        sys.stderr = _StderrTap(orig_stderr)  # type: ignore[assignment]

        try:
            wv_profile = _prepare_webview_storage()
            os.environ["WEBVIEW2_USER_DATA_FOLDER"] = str(wv_profile)

            win = webview.create_window(
                "FramePulse",
                url,
                width=1280,
                height=820,
                min_size=(920, 620),
                background_color="#07090E",
                resizable=True,
                on_top=bool(settings.get("alwaysOnTop", False)),
            )
            if ctrl is not None:
                ctrl.window = win

            def on_loaded() -> None:
                wv_loaded.set()

            def on_closing() -> bool:
                if fallback_triggered[0]:
                    return True
                if ctrl is not None and ctrl.force_hide:
                    ctrl.force_hide = False
                    return False
                close_exits = bool(load_settings().get("closeExitsApp", True))
                if not close_exits and ctrl is not None:
                    ctrl.hidden_in_tray = True
                    try:
                        win.hide()
                    except Exception:
                        pass
                    return False
                if ctrl is not None:
                    threading.Thread(target=ctrl.shutdown_all, daemon=True).start()
                elif not close_exits:
                    return True
                else:
                    try:
                        req = urllib.request.Request(f"http://127.0.0.1:{port}/stop", data=b"", method="POST")
                        urllib.request.urlopen(req, timeout=1.5).read()
                    except Exception:
                        pass
                return True

            win.events.loaded += on_loaded
            win.events.closing += on_closing

            def trigger_fallback(reason: str) -> None:
                if fallback_triggered[0]:
                    return
                fallback_triggered[0] = True
                _log_boot(f"Fallback automatico Edge/Chrome app ({reason})")
                _save_window_backend_preference("edge-app")
                if ctrl is not None:
                    ctrl.window = None
                try:
                    win.destroy()
                except Exception:
                    pass

            def watchdog() -> None:
                deadline = time.time() + 5.5
                while time.time() < deadline:
                    if wv_loaded.is_set() or (ctrl is not None and ctrl.ui_served_event.is_set()):
                        return
                    if wv_failed.is_set():
                        time.sleep(0.15)
                        trigger_fallback("WebView2 0x8007139F / init error")
                        return
                    time.sleep(0.15)
                if not wv_loaded.is_set() and (ctrl is None or not ctrl.ui_served_event.is_set()):
                    trigger_fallback("timeout caricamento interfaccia")

            def on_shown() -> None:
                time.sleep(0.2)
                apply_window_icon_win32("FramePulse")
                threading.Thread(target=watchdog, daemon=True).start()

            if sys.platform == "win32":
                webview.start(on_shown, gui="edgechromium", private_mode=False, storage_path=str(wv_profile))
            else:
                webview.start(on_shown, private_mode=False, storage_path=str(wv_profile))
            if not fallback_triggered[0]:
                return
        except Exception as exc:
            _log_boot(f"WebView2 eccezione, fallback browser Chromium app: {exc}")
            _save_window_backend_preference("edge-app")
            if ctrl is not None:
                ctrl.window = None
        finally:
            try:
                wv_logger.removeHandler(log_handler)
            except Exception:
                pass
            sys.stderr = orig_stderr

    # Fallback affidabile: Microsoft Edge / Chrome in modalità App nativa (rendering Chromium completo)
    if _launch_chromium_app_window(port, url, ctrl):
        return

    webbrowser.open(url)


def make_handler(buf: TelemetryBuffer, log_dir: Path, ctrl: DesktopController):
    desktop_html = load_desktop_ui_html()

    class AgentHandler(BaseHTTPRequestHandler):
        def _send_cors(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._send_cors()
            self.end_headers()

        def _write_bytes(self, status: int, content_type: str, body: bytes) -> None:
            self.send_response(status)
            self._send_cors()
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(body)
            except Exception:
                pass

        def do_GET(self) -> None:
            nonlocal desktop_html
            clean_path = self.path.split("?", 1)[0]
            if clean_path in {"/", "/ui", "/index.html"}:
                ctrl.ui_served_event.set()
                if len(desktop_html) < 5000:
                    reloaded = load_desktop_ui_html()
                    if len(reloaded) > len(desktop_html):
                        desktop_html = reloaded
                self._write_bytes(200, "text/html; charset=utf-8", desktop_html.encode("utf-8"))
                return

            if clean_path == "/favicon.svg":
                svg = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0B0F17" stroke="#0E7490" stroke-width="3"/><polyline points="10,36 20,36 26,46 33,15 39,43 44,29 48,36 54,36" fill="none" stroke="#22D3EE" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
                self._write_bytes(200, "image/svg+xml", svg)
                return

            if clean_path == "/FramePulse.ico":
                ico = get_resource_path("FramePulse.ico")
                if ico is not None:
                    self._write_bytes(200, "image/x-icon", ico.read_bytes())
                    return

            if clean_path.startswith("/settings"):
                self._write_bytes(200, "application/json", json.dumps(load_settings()).encode("utf-8"))
                return

            if clean_path.startswith("/status") or clean_path.startswith("/stream"):
                self._write_bytes(200, "application/json", json.dumps(buf.snapshot(limit=1200)).encode("utf-8"))
                return

            if clean_path.startswith("/session"):
                self._write_bytes(200, "application/json", json.dumps(buf.snapshot(limit=0)).encode("utf-8"))
                return

            self.send_response(404)
            self._send_cors()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_POST(self) -> None:
            clean_path = self.path.split("?", 1)[0]
            if clean_path.startswith("/settings"):
                length = int(self.headers.get("Content-Length", "0") or "0")
                raw = self.rfile.read(length) if length > 0 else b"{}"
                try:
                    updates = json.loads(raw.decode("utf-8"))
                except Exception:
                    updates = {}
                saved = save_settings(updates if isinstance(updates, dict) else {}, buf, ctrl)
                payload = json.dumps(saved).encode("utf-8")
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(payload)
                return

            if clean_path.startswith("/save"):
                saved = buf.export_csv(log_dir)
                payload = json.dumps({"saved": str(saved) if saved else None}).encode("utf-8")
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(payload)
                return

            if clean_path.startswith("/reset"):
                buf.reset()
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"ok":true}')
                return

            if clean_path.startswith("/hide"):
                ctrl.hide_window()
                self.send_response(200)
                self._send_cors()
                self.end_headers()
                self.wfile.write(b'{"hidden":true}')
                return

            if clean_path.startswith("/show"):
                compact = "compact=1" in self.path
                threading.Thread(target=ctrl.show_window, args=(compact,), daemon=True).start()
                self.send_response(200)
                self._send_cors()
                self.end_headers()
                self.wfile.write(b'{"shown":true}')
                return

            if clean_path.startswith("/open-logs"):
                threading.Thread(target=open_folder_native, args=(log_dir,), daemon=True).start()
                self.send_response(200)
                self._send_cors()
                self.end_headers()
                self.wfile.write(b'{"ok":true}')
                return

            if clean_path.startswith("/stop"):
                if load_settings().get("autosaveOnExit", True):
                    buf.export_csv(log_dir)
                buf.running = False
                self.send_response(200)
                self._send_cors()
                self.end_headers()
                self.wfile.write(b'{"stopped":true}')
                threading.Timer(0.15, ctrl.shutdown_all).start()
                return

            self.send_response(404)
            self._send_cors()
            self.end_headers()

        def log_message(self, format: str, *args: object) -> None:
            return

    return AgentHandler


def main() -> None:
    parser = argparse.ArgumentParser(description="FramePulse Standalone Desktop App & FPS Agent")
    parser.add_argument("--process", default="", help="Nome eseguibile gioco (es. Cyberpunk2077.exe)")
    parser.add_argument("--port", type=int, default=AGENT_PORT, help="Porta locale HTTP (default 27182)")
    parser.add_argument("--log-dir", default=str(DEFAULT_LOG_DIR), help="Cartella salvataggio log CSV")
    parser.add_argument("--autosave-sec", type=int, default=None, help="Intervallo autosalvataggio CSV in secondi")
    parser.add_argument("--background", action="store_true", help="Avvia in background nelle Icone Nascoste")
    parser.add_argument("--window-only", action="store_true", help="Apre solo la finestra collegata all'agente attivo")
    parser.add_argument("--query", default="?desktop=1", help="Query string interfaccia")
    args = parser.parse_args()

    if args.window_only:
        run_window_loop(args.port, args.query, None)
        return

    cleanup_legacy_autostart()
    settings = load_settings()
    log_dir = Path(args.log_dir)
    log_dir.mkdir(parents=True, exist_ok=True)

    target_proc = args.process or str(settings.get("targetProcess", ""))
    autosave_sec = args.autosave_sec if args.autosave_sec is not None else int(settings.get("autosaveIntervalSec", 60) or 0)
    mon_resources = bool(settings.get("monitorResources", True))
    buf = TelemetryBuffer(target_process=target_proc, autosave_sec=autosave_sec, monitor_resources=mon_resources)
    ctrl = DesktopController(args.port, buf, log_dir)

    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(buf, log_dir, ctrl))
        ctrl.server = server
    except OSError:
        # Un'istanza di FramePulse è già attiva in background/tray: chiedile di mostrare la finestra
        if not args.background:
            try:
                urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{args.port}/show", data=b"", method="POST"), timeout=1.5).read()
            except Exception:
                webbrowser.open(f"http://127.0.0.1:{args.port}/?desktop=1")
        return

    mon_thread = threading.Thread(target=monitor_loop, args=(buf,), daemon=True)
    mon_thread.start()

    res_thread = threading.Thread(target=resource_loop, args=(buf,), daemon=True)
    res_thread.start()

    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    start_system_tray(ctrl)

    def autosave_worker() -> None:
        last_autosave = time.time()
        while buf.running:
            time.sleep(0.25)
            if buf.autosave_sec > 0 and (time.time() - last_autosave) >= buf.autosave_sec:
                buf.export_csv(log_dir)
                last_autosave = time.time()

    threading.Thread(target=autosave_worker, daemon=True).start()

    if not args.background:
        run_window_loop(args.port, "?desktop=1", ctrl)
        # Se run_window_loop ritorna (es. closeExitsApp=True), shutdown_all è già stato chiamato
        if not buf.running:
            return

    try:
        while buf.running:
            time.sleep(0.3)
    except KeyboardInterrupt:
        pass
    finally:
        ctrl.shutdown_all()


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

export function getBatchInstallerScript(assets?: DesktopBundleAssets): string {
  const pyB64 = encodeUtf8ToBase64(getPythonAgentScript());
  const chunkedPy = pyB64.match(/.{1,76}/g)?.join('\r\n') ?? pyB64;

  const uiSection = assets?.uiZlibBase64
    ? `::===FRAMEPULSE_UI_ZLIB===\r\n${assets.uiZlibBase64.match(/.{1,76}/g)?.join('\r\n') ?? assets.uiZlibBase64}\r\n`
    : '';
  const icoSection = assets?.icoBase64
    ? `::===FRAMEPULSE_ICO===\r\n${assets.icoBase64.match(/.{1,76}/g)?.join('\r\n') ?? assets.icoBase64}\r\n`
    : '';

  const header = `@echo off
setlocal enabledelayedexpansion
title FramePulse - Installer App Desktop Autonoma

set "INSTALL_DIR=%LOCALAPPDATA%\\FramePulse"
set "LOG_DIR=%USERPROFILE%\\FramePulse\\logs"
set "STARTUP_DIR=%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup"

echo ============================================================
echo   FramePulse - Installer App Desktop Completa (.exe)
echo ============================================================
echo.

powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:${LOCAL_AGENT_PORT}/stop -TimeoutSec 2 | Out-Null } catch {}" >nul 2>&1
taskkill /F /IM FramePulse.exe >nul 2>&1
taskkill /F /IM FramePulseAgent.exe >nul 2>&1
if exist "%STARTUP_DIR%\\FramePulseAgent.vbs" del /F /Q "%STARTUP_DIR%\\FramePulseAgent.vbs" >nul 2>&1
timeout /t 1 /nobreak >nul

if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"
if exist "%INSTALL_DIR%\\FramePulseAgent.exe" del /F /Q "%INSTALL_DIR%\\FramePulseAgent.exe" >nul 2>&1
if exist "%USERPROFILE%\\FramePulse\\webview_profile" rmdir /S /Q "%USERPROFILE%\\FramePulse\\webview_profile" >nul 2>&1

if exist "%~dp0framepulse_agent.py" (
    copy /Y "%~dp0framepulse_agent.py" "%INSTALL_DIR%\\framepulse_agent.py" >nul
)
if exist "%~dp0framepulse_ui.html" (
    copy /Y "%~dp0framepulse_ui.html" "%INSTALL_DIR%\\framepulse_ui.html" >nul
)
if exist "%~dp0FramePulse.ico" (
    copy /Y "%~dp0FramePulse.ico" "%INSTALL_DIR%\\FramePulse.ico" >nul
)

call :FIND_PYTHON
if not defined PY_BIN (
    echo [INFO] Python non trovato. Installazione automatica tramite winget...
    winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements
    for /f "delims=" %%P in ('powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"') do set "PATH=%%P"
    call :FIND_PYTHON
)

if not defined PY_BIN (
    echo [ERRORE] Impossibile trovare un interprete Python 3 valido.
    echo Scaricalo da https://www.python.org/downloads/ spuntando "Add python.exe to PATH".
    pause
    exit /b 1
)

echo [OK] Python trovato: !PY_BIN!
for /f "delims=" %%D in ("!PY_BIN!") do set "PY_DIR=%%~dpD"
set "PYTHONW_BIN=!PY_DIR!pythonw.exe"
if not exist "!PYTHONW_BIN!" set "PYTHONW_BIN=!PY_BIN!"

echo [INFO] Estrazione file app desktop, interfaccia e icona...
set "FP_SELF=%~f0"
set "FP_INSTALL=%INSTALL_DIR%"
"!PY_BIN!" -c "import base64, os, pathlib, zlib; lines=pathlib.Path(os.environ['FP_SELF']).read_text(encoding='utf-8', errors='ignore').splitlines(); out=pathlib.Path(os.environ['FP_INSTALL']); markers=['::===FRAMEPULSE_PAYLOAD===','::===FRAMEPULSE_UI_ZLIB===','::===FRAMEPULSE_ICO===']; pos={m: max((i for i,l in enumerate(lines) if l.strip()==m), default=-1) for m in markers}; ordered=sorted([(idx,m) for m,idx in pos.items() if idx>=0]); ext=lambda m: ''.join(lines[pos[m]+1 : next((i for i,mm in ordered if i>pos[m]), len(lines))]) if pos[m]>=0 else ''; p=ext('::===FRAMEPULSE_PAYLOAD==='); ui=ext('::===FRAMEPULSE_UI_ZLIB==='); ic=ext('::===FRAMEPULSE_ICO==='); p and (out/'framepulse_agent.py').write_bytes(base64.b64decode(p)); ui and (out/'framepulse_ui.html').write_bytes(zlib.decompress(base64.b64decode(ui))); ic and (out/'FramePulse.ico').write_bytes(base64.b64decode(ic))"
if errorlevel 1 (
    echo [ERRORE] Estrazione risorse non riuscita.
    pause
    exit /b 1
)

echo.
set "BUILD_EXE=S"
set /p BUILD_EXE="Compilare FramePulse.exe autonomo con icona e System Tray? [S/N, Invio=S]: "
if /I not "%BUILD_EXE%"=="N" (
    echo [INFO] Installazione componenti desktop ^(pyinstaller, pywebview, pystray, pillow, psutil^)...
    "!PY_BIN!" -m ensurepip --default-pip >nul 2>&1
    "!PY_BIN!" -m pip install --upgrade pyinstaller pystray pillow pywebview psutil
    if not errorlevel 1 (
        echo [INFO] Compilazione di FramePulse.exe in corso...
        "!PY_BIN!" -c "import os, pathlib, subprocess, sys; d=pathlib.Path(os.environ['FP_INSTALL']); tmp=pathlib.Path(os.environ.get('TEMP', str(d)))/'fp_build'; cmd=[sys.executable,'-m','PyInstaller','--noconfirm','--clean','--onefile','--noconsole']; ico=d/'FramePulse.ico'; ui=d/'framepulse_ui.html'; (ico.exists() and cmd.extend(['--icon',str(ico),'--add-data',f'{ico};.'])); (ui.exists() and cmd.extend(['--add-data',f'{ui};.'])); cmd.extend(['--collect-all','webview','--collect-submodules','clr_loader','--collect-submodules','pythonnet','--hidden-import','webview.platforms.edgechromium','--hidden-import','webview.platforms.winforms','--hidden-import','pystray','--hidden-import','PIL.Image','--hidden-import','PIL.ImageDraw','--hidden-import','psutil','--hidden-import','tkinter','--distpath',str(d),'--workpath',str(tmp),'--specpath',str(tmp),'--name','FramePulse',str(d/'framepulse_agent.py')]); raise SystemExit(subprocess.call(cmd))"
    )
) else (
    "!PY_BIN!" -m pip install --quiet pystray pillow pywebview psutil >nul 2>&1
)

set "EXE_READY=0"
if exist "%INSTALL_DIR%\\FramePulse.exe" (
    set "EXE_READY=1"
    copy /Y "%INSTALL_DIR%\\FramePulse.exe" "%~dp0FramePulse.exe" >nul 2>&1
    set "FP_TARGET=%INSTALL_DIR%\\FramePulse.exe"
    set "FP_ARGS="
) else (
    echo [AVVISO] FramePulse.exe non compilato: configuro avvio diretto tramite Python.
    set "FP_TARGET=!PYTHONW_BIN!"
    set "FP_ARGS=%INSTALL_DIR%\\framepulse_agent.py"
)

"!PY_BIN!" -c "import pathlib, sys; d=pathlib.Path(sys.argv[1]); sys.path.insert(0, str(d)); import framepulse_agent as fa; fa.write_launcher_vbs(d/'Avvia_Background.vbs', '--background', 0, sys.argv[2]); fa.write_launcher_vbs(d/'Avvia_App.vbs', '', 1, sys.argv[2])" "%INSTALL_DIR%" "!PYTHONW_BIN!"
echo @echo off > "%INSTALL_DIR%\\Ferma_Agente.bat"
echo powershell -Command "try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:${LOCAL_AGENT_PORT}/stop } catch {}" >> "%INSTALL_DIR%\\Ferma_Agente.bat"

echo [INFO] Creazione collegamenti Desktop e Menu Start con icona FramePulse...
set "FP_WORKDIR=%INSTALL_DIR%"
set "FP_ICO=%INSTALL_DIR%\\FramePulse.ico"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) { $s = $ws.CreateShortcut((Join-Path $dir 'FramePulse.lnk')); $s.TargetPath = $env:FP_TARGET; if ($env:FP_ARGS) { $s.Arguments = [char]34 + $env:FP_ARGS + [char]34 }; $s.WorkingDirectory = $env:FP_WORKDIR; if (Test-Path $env:FP_ICO) { $s.IconLocation = $env:FP_ICO + ',0' }; $s.Description = 'FramePulse FPS Telemetry'; $s.Save() }"

echo.
set "AUTOSTART=N"
set /p AUTOSTART="Avviare FramePulse nelle Icone Nascoste all'avvio di Windows? [S/N, Invio=N]: "
if /I "%AUTOSTART%"=="S" (
    copy /Y "%INSTALL_DIR%\\Avvia_Background.vbs" "%STARTUP_DIR%\\FramePulse.vbs" >nul
    echo [OK] Avvio automatico configurato.
) else (
    if exist "%STARTUP_DIR%\\FramePulse.vbs" del /F /Q "%STARTUP_DIR%\\FramePulse.vbs" >nul 2>&1
)

echo.
echo [INFO] Apertura dell'app desktop FramePulse...
if "%EXE_READY%"=="1" (
    start "" "%INSTALL_DIR%\\FramePulse.exe"
) else (
    wscript "%INSTALL_DIR%\\Avvia_App.vbs"
)

echo.
echo ============================================================
echo   Installazione completata!
if "%EXE_READY%"=="1" (
echo   - Eseguibile:     %~dp0FramePulse.exe
echo   - Copia interna:  %INSTALL_DIR%\\FramePulse.exe
)
echo   - Collegamento:   Desktop ^> FramePulse (con nuova icona)
echo   - Icone Nascoste: Tray icon attiva in background
echo   - Log CSV:        %LOG_DIR%
echo ============================================================
pause
exit /b 0

:FIND_PYTHON
set "PY_BIN="
for /f "delims=" %%I in ('py -3 -c "import sys; print(sys.executable)" 2^>nul') do (
    if exist "%%I" set "PY_BIN=%%I"
)
if defined PY_BIN exit /b 0
for /f "delims=" %%I in ('where python 2^>nul') do (
    echo "%%I" | findstr /I "WindowsApps" >nul
    if errorlevel 1 (
        "%%I" -c "import sys; assert sys.version_info >= (3,8)" >nul 2>&1
        if not errorlevel 1 (
            set "PY_BIN=%%I"
            exit /b 0
        )
    )
)
for %%R in ("%LOCALAPPDATA%\\Programs\\Python" "C:\\Program Files" "%ProgramFiles%") do (
    if exist "%%~R" (
        for /d %%D in ("%%~R\\Python3*") do (
            if exist "%%~D\\python.exe" (
                "%%~D\\python.exe" -c "import sys; assert sys.version_info >= (3,8)" >nul 2>&1
                if not errorlevel 1 (
                    set "PY_BIN=%%~D\\python.exe"
                    exit /b 0
                )
            )
        )
    )
)
exit /b 0
::===FRAMEPULSE_PAYLOAD===
`;

  return header + chunkedPy + '\r\n' + uiSection + icoSection;
}

export function getPowerShellInstallerScript(): string {
  return [
    '<#',
    '.SYNOPSIS',
    '  Installer automatico per FramePulse App Desktop (.exe, System Tray e UI completa).',
    '.EXAMPLE',
    '  .\\install_framepulse.ps1 -BuildExe -AutoStart',
    '#>',
    'param(',
    '  [switch]$BuildExe = $true,',
    '  [switch]$AutoStart,',
    '  [switch]$BackgroundOnly,',
    '  [string]$TargetProcess = ""',
    ')',
    '',
    '$ErrorActionPreference = "Stop"',
    '$InstallDir = Join-Path $env:LOCALAPPDATA "FramePulse"',
    '$LogDir = Join-Path $env:USERPROFILE "FramePulse\\logs"',
    '$AgentPy = Join-Path $InstallDir "framepulse_agent.py"',
    '$AgentExe = Join-Path $InstallDir "FramePulse.exe"',
    '',
    'New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null',
    'New-Item -ItemType Directory -Force -Path $LogDir | Out-Null',
    '',
    'foreach ($f in @("framepulse_agent.py", "framepulse_ui.html", "FramePulse.ico")) {',
    '  $src = Join-Path $PSScriptRoot $f',
    '  if (Test-Path $src) { Copy-Item -Path $src -Destination (Join-Path $InstallDir $f) -Force }',
    '}',
    '',
    'if (-not (Test-Path $AgentPy)) {',
    '  throw "File framepulse_agent.py non trovato nella stessa cartella dello script."',
    '}',
    '',
    'if (-not (Get-Command python -ErrorAction SilentlyContinue)) {',
    '  Write-Host "Installazione Python 3.12 via winget..." -ForegroundColor Cyan',
    '  winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements',
    '  $env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")',
    '}',
    '',
    'if ($BuildExe) {',
    '  Write-Host "Compilazione FramePulse.exe con PyInstaller, PyWebView e System Tray..." -ForegroundColor Cyan',
    '  python -m ensurepip --default-pip | Out-Null',
    '  python -m pip install --upgrade pyinstaller pystray pillow pywebview psutil',
    '  $ExtraArgs = @()',
    '  $IcoPath = Join-Path $InstallDir "FramePulse.ico"',
    '  $UiPath = Join-Path $InstallDir "framepulse_ui.html"',
    '  if (Test-Path $IcoPath) { $ExtraArgs += @("--icon=$IcoPath", "--add-data", "$IcoPath;.") }',
    '  if (Test-Path $UiPath) { $ExtraArgs += @("--add-data", "$UiPath;.") }',
    '  python -m PyInstaller --noconfirm --clean --onefile --noconsole @ExtraArgs --collect-all webview --collect-submodules clr_loader --collect-submodules pythonnet --hidden-import webview.platforms.edgechromium --hidden-import webview.platforms.winforms --hidden-import pystray --hidden-import PIL.Image --hidden-import PIL.ImageDraw --hidden-import psutil --hidden-import tkinter --distpath $InstallDir --workpath "$env:TEMP\\fp_build" --specpath "$env:TEMP\\fp_build" --name FramePulse $AgentPy',
    '  if (Test-Path $AgentExe) {',
    '    Copy-Item -Path $AgentExe -Destination (Join-Path $PSScriptRoot "FramePulse.exe") -Force',
    '  }',
    '}',
    '',
    '$StartupDir = [Environment]::GetFolderPath("Startup")',
    '$LegacyVbs = Join-Path $StartupDir "FramePulseAgent.vbs"',
    'if (Test-Path $LegacyVbs) { Remove-Item $LegacyVbs -Force -ErrorAction SilentlyContinue }',
    '$LegacyExe = Join-Path $InstallDir "FramePulseAgent.exe"',
    'if (Test-Path $LegacyExe) { Remove-Item $LegacyExe -Force -ErrorAction SilentlyContinue }',
    '',
    '$ProcArgs = @()',
    'if ($BackgroundOnly) { $ProcArgs += "--background" }',
    'if ($TargetProcess) { $ProcArgs += @("--process", $TargetProcess) }',
    '',
    '$WshShell = New-Object -ComObject WScript.Shell',
    'if (Test-Path $AgentExe) {',
    '  $TargetPath = $AgentExe',
    '  $ShortcutArgs = ""',
    '  Start-Process -FilePath $AgentExe -ArgumentList $ProcArgs',
    '} else {',
    '  $PythonW = (Get-Command pythonw -ErrorAction SilentlyContinue).Source',
    '  if (-not $PythonW) { $PythonW = (Get-Command python).Source }',
    '  $TargetPath = $PythonW',
    '  $ShortcutArgs = "`"$AgentPy`""',
    '  $AllArgs = @("`"$AgentPy`"") + $ProcArgs',
    '  Start-Process -FilePath $PythonW -ArgumentList $AllArgs',
    '}',
    '',
    '$IcoLoc = Join-Path $InstallDir "FramePulse.ico"',
    'foreach ($Dir in @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))) {',
    '  $Shortcut = $WshShell.CreateShortcut((Join-Path $Dir "FramePulse.lnk"))',
    '  $Shortcut.TargetPath = $TargetPath',
    '  $Shortcut.Arguments = $ShortcutArgs',
    '  $Shortcut.WorkingDirectory = $InstallDir',
    '  if (Test-Path $IcoLoc) { $Shortcut.IconLocation = "$IcoLoc,0" }',
    '  $Shortcut.Save()',
    '}',
    '',
    '$StartupVbs = Join-Path $StartupDir "FramePulse.vbs"',
    'if ($AutoStart) {',
    '  $Vbs = @(',
    '    "On Error Resume Next",',
    '    "Set sh = CreateObject(`"WScript.Shell`")",',
    '    "Set fso = CreateObject(`"Scripting.FileSystemObject`")",',
    '    "exePath = sh.ExpandEnvironmentStrings(`"%LOCALAPPDATA%\\FramePulse\\FramePulse.exe`")",',
    '    "If fso.FileExists(exePath) Then sh.Run `"`"`"`" & exePath & `"`"`" --background`", 0, False"',
    '  ) -join "`r`n"',
    '  Set-Content -Path $StartupVbs -Value $Vbs -Encoding ASCII',
    '}',
    '',
    'Write-Host "FramePulse Desktop avviato! Icona visibile anche nelle Icone Nascoste." -ForegroundColor Green',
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
