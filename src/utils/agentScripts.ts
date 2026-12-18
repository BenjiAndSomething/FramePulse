export const LOCAL_AGENT_PORT = 27182;

export function getPythonAgentScript(): string {
  return `#!/usr/bin/env python3
"""
FramePulse Telemetry Agent & Desktop HUD (v2.0)
Monitor leggero per FPS, Min, Max, Avg, 1% Low e Frame Time (ms) con:
- Interfaccia Desktop leggera (Tkinter HUD sempre in primo piano opzionale)
- Console Web locale integrata su http://127.0.0.1:27182/
- Modalità silenziosa in background (--background)

Sorgenti supportate automaticamente (zero dipendenze esterne richieste):
1. RivaTuner Statistics Server (RTSS Shared Memory v2) su Windows
2. PresentMon CLI (se presente nella cartella o in PATH) per DirectX/Vulkan/OpenGL
3. Windows DWM / Frame Timer ad alta risoluzione (fallback nativo Win32)

Compilazione .exe autonomo:
  pyinstaller --onefile --noconsole --hidden-import tkinter --name FramePulse framepulse_agent.py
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
import urllib.error
import urllib.request
import webbrowser

try:
    import tkinter as tk
    from tkinter import ttk
    HAS_TK = True
except Exception:
    tk = None  # type: ignore[assignment]
    ttk = None  # type: ignore[assignment]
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
    "targetProcess": "",
}


def sync_windows_autostart(enabled: bool) -> None:
    if sys.platform != "win32":
        return
    try:
        appdata = os.environ.get("APPDATA", "")
        if not appdata:
            return
        startup_vbs = Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup" / "FramePulse.vbs"
        if not enabled:
            if startup_vbs.exists():
                startup_vbs.unlink()
            return
        local_app = os.environ.get("LOCALAPPDATA", "")
        install_dir = Path(local_app) / "FramePulse" if local_app else Path(__file__).resolve().parent
        exe_path = install_dir / "FramePulse.exe"
        if exe_path.exists():
            cmd = f'""{exe_path}"" --background'
        else:
            py_exe = Path(sys.executable)
            pyw = py_exe.with_name("pythonw.exe")
            runner = pyw if pyw.exists() else py_exe
            agent_py = install_dir / "framepulse_agent.py"
            script_target = agent_py if agent_py.exists() else Path(__file__).resolve()
            cmd = f'""{runner}"" ""{script_target}"" --background'
        startup_vbs.parent.mkdir(parents=True, exist_ok=True)
        startup_vbs.write_text(f'CreateObject("WScript.Shell").Run "{cmd}", 0, False\\r\\n', encoding="ascii")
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
    if "startWithWindows" in updates:
        sync_windows_autostart(bool(current.get("startWithWindows", False)))
    return current


class TelemetryBuffer:
    def __init__(self, target_process: str = "", autosave_sec: int = 60) -> None:
        self._lock = threading.Lock()
        self.target_process = target_process.strip()
        self.autosave_sec = autosave_sec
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
            if fg and fg.lower() not in {"framepulse.exe", "framepulseagent.exe", "python.exe", "pythonw.exe"}:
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


LOCAL_DASHBOARD_HTML = """<!doctype html>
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
  .brand { font-size: 18px; font-weight: 700; letter-spacing: -0.02em; }
  .meta { font-size: 12px; color: #94A3B8; font-family: ui-monospace, Consolas, monospace; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  button { border: 1px solid #334155; background: #0F141E; color: #E2E8F0; border-radius: 6px; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
  button.primary { background: #22D3EE; color: #020617; border-color: #22D3EE; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin: 16px 0; }
  .card { background: #0B0F17; border: 1px solid #1E293B; border-radius: 8px; padding: 12px; }
  .lbl { font-size: 11px; color: #94A3B8; text-transform: uppercase; letter-spacing: 0.05em; }
  .val { font-size: 24px; font-weight: 700; font-family: ui-monospace, Consolas, monospace; margin-top: 4px; }
  .cyan { color: #22D3EE; } .emerald { color: #34D399; } .rose { color: #FB7185; } .amber { color: #FBBF24; }
  canvas { width: 100%; height: 280px; display: block; background: #0B0F17; border: 1px solid #1E293B; border-radius: 8px; }
  .note { margin-top: 10px; font-size: 12px; color: #94A3B8; }
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div>
      <div class="brand">FramePulse — Console Telemetria Locale</div>
      <div class="meta" id="metaLine">Connessione agente locale...</div>
    </div>
    <div class="actions">
      <button class="primary" onclick="saveCsv()">Salva CSV</button>
      <button onclick="resetData()">Azzera Sessione</button>
      <button onclick="toggleSettings()">Impostazioni</button>
      <button onclick="stopAgent()" style="border-color:#881337;color:#FDA4AF;">Termina Agente</button>
    </div>
  </div>

  <div id="settingsPanel" class="card" style="display:none;margin-top:14px;">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <strong style="font-size:13px;">Impostazioni FramePulse</strong>
      <span id="settingsSaved" style="font-size:11px;color:#34D399;"></span>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px;font-size:12px;color:#CBD5E1;">
      <label><input type="checkbox" id="sCloseExit" /> Termina app alla chiusura finestra (X)</label>
      <label><input type="checkbox" id="sTopmost" /> Finestra sempre in primo piano (Overlay)</label>
      <label><input type="checkbox" id="sAutoSaveExit" /> Salva CSV automaticamente alla chiusura</label>
      <label><input type="checkbox" id="sAutoSave60" /> Autosalvataggio CSV ogni 60 secondi</label>
      <label><input type="checkbox" id="sAutoWeb" /> Apri grafici web all'avvio</label>
      <label><input type="checkbox" id="sWinStart" /> Avvia con Windows (background)</label>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px;">
      <input id="sTargetProc" placeholder="Filtro processo (es. cs2.exe, vuoto = tutti)" style="flex:1;min-width:220px;background:#07090E;border:1px solid #334155;border-radius:6px;padding:6px 10px;color:#E2E8F0;font-size:12px;" />
      <button class="primary" onclick="saveSettingsWeb()">Salva Impostazioni</button>
    </div>
  </div>

  <div class="kpis">
    <div class="card"><div class="lbl">FPS Attuali</div><div class="val cyan" id="kCur">0.0</div></div>
    <div class="card"><div class="lbl">Media (AVG)</div><div class="val" id="kAvg">0.0</div></div>
    <div class="card"><div class="lbl">Minimo</div><div class="val rose" id="kMin">0.0</div></div>
    <div class="card"><div class="lbl">Massimo</div><div class="val emerald" id="kMax">0.0</div></div>
    <div class="card"><div class="lbl">1% Low</div><div class="val amber" id="kLow">0.0</div></div>
    <div class="card"><div class="lbl">Frame Time</div><div class="val" id="kFt">0.0 ms</div></div>
  </div>

  <canvas id="chart"></canvas>
  <div class="note" id="saveNote">I log vengono salvati automaticamente in %USERPROFILE%\\FramePulse\\logs.</div>
</div>

<script>
const c = document.getElementById('chart');
const ctx = c.getContext('2d');

function draw(samples) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth || 900;
  const h = 280;
  c.width = w * dpr;
  c.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 4; i++) {
    const y = (h / 5) * i;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  if (!samples || samples.length < 2) return;

  const view = samples.slice(-260);
  const maxFps = Math.max(70, ...view.map(s => s.fps)) * 1.1;
  const maxFt = Math.max(33, ...view.map(s => s.ft)) * 1.15;

  ctx.beginPath();
  ctx.strokeStyle = '#F59E0B';
  ctx.lineWidth = 1.4;
  view.forEach((s, i) => {
    const x = (i / (view.length - 1)) * w;
    const y = h - 14 - (s.ft / maxFt) * (h - 28);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.beginPath();
  ctx.strokeStyle = '#22D3EE';
  ctx.lineWidth = 2;
  view.forEach((s, i) => {
    const x = (i / (view.length - 1)) * w;
    const y = h - 14 - (s.fps / maxFps) * (h - 28);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

async function poll() {
  try {
    const r = await fetch('/status');
    const d = await r.json();
    document.getElementById('kCur').textContent = Number(d.currentFps || 0).toFixed(1);
    document.getElementById('kAvg').textContent = Number(d.avgFps || 0).toFixed(1);
    document.getElementById('kMin').textContent = Number(d.minFps || 0).toFixed(1);
    document.getElementById('kMax').textContent = Number(d.maxFps || 0).toFixed(1);
    document.getElementById('kLow').textContent = Number(d.onePercentLow || 0).toFixed(1);
    document.getElementById('kFt').textContent = Number(d.avgFrameTimeMs || 0).toFixed(2) + ' ms';
    document.getElementById('metaLine').textContent =
      (d.process || 'Sistema') + ' · Sorgente: ' + (d.source || '-') + ' · Frame: ' + (d.totalFrames || 0);
    if (d.lastSaved) {
      document.getElementById('saveNote').textContent = 'Ultimo CSV salvato: ' + d.lastSaved;
    }
    draw(d.samples || []);
  } catch (e) {}
}

async function toggleSettings() {
  const el = document.getElementById('settingsPanel');
  if (el.style.display === 'none') {
    el.style.display = 'block';
    const r = await fetch('/settings');
    const s = await r.json();
    document.getElementById('sCloseExit').checked = !!s.closeExitsApp;
    document.getElementById('sTopmost').checked = !!s.alwaysOnTop;
    document.getElementById('sAutoSaveExit').checked = !!s.autosaveOnExit;
    document.getElementById('sAutoSave60').checked = Number(s.autosaveIntervalSec || 0) > 0;
    document.getElementById('sAutoWeb').checked = !!s.autoOpenWebConsole;
    document.getElementById('sWinStart').checked = !!s.startWithWindows;
    document.getElementById('sTargetProc').value = s.targetProcess || '';
  } else {
    el.style.display = 'none';
  }
}

async function saveSettingsWeb() {
  const body = {
    closeExitsApp: document.getElementById('sCloseExit').checked,
    alwaysOnTop: document.getElementById('sTopmost').checked,
    autosaveOnExit: document.getElementById('sAutoSaveExit').checked,
    autosaveIntervalSec: document.getElementById('sAutoSave60').checked ? 60 : 0,
    autoOpenWebConsole: document.getElementById('sAutoWeb').checked,
    startWithWindows: document.getElementById('sWinStart').checked,
    targetProcess: document.getElementById('sTargetProc').value.trim(),
  };
  await fetch('/settings', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
  document.getElementById('settingsSaved').textContent = 'Impostazioni salvate!';
}

async function stopAgent() {
  await fetch('/stop', { method: 'POST' });
  document.getElementById('metaLine').textContent = 'Agente terminato correttamente.';
}

async function saveCsv() {
  const r = await fetch('/save', { method: 'POST' });
  const d = await r.json();
  if (d.saved) document.getElementById('saveNote').textContent = 'CSV salvato in: ' + d.saved;
}

async function resetData() {
  await fetch('/reset', { method: 'POST' });
  poll();
}

setInterval(poll, 350);
poll();
</script>
</body>
</html>
"""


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
            if self.path == "/" or self.path.startswith("/ui"):
                body = LOCAL_DASHBOARD_HTML.encode("utf-8")
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(body)
                return

            if self.path.startswith("/settings"):
                payload = json.dumps(load_settings()).encode("utf-8")
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(payload)
                return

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
            if self.path.startswith("/settings"):
                length = int(self.headers.get("Content-Length", "0") or "0")
                raw = self.rfile.read(length) if length > 0 else b"{}"
                try:
                    updates = json.loads(raw.decode("utf-8"))
                except Exception:
                    updates = {}
                saved = save_settings(updates if isinstance(updates, dict) else {}, buf)
                payload = json.dumps(saved).encode("utf-8")
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(payload)
                return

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
                st = load_settings()
                if st.get("autosaveOnExit", True):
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


def launch_desktop_hud(
    port: int,
    buf: Optional[TelemetryBuffer],
    log_dir: Path,
) -> str:
    """
    Apre la finestra desktop nativa Windows (Tkinter), ridimensionabile e DPI-aware.
    Ritorna 'background' se l'utente riduce in background, oppure 'quit' se chiude tutto.
    """
    if not HAS_TK or tk is None:
        webbrowser.open(f"http://127.0.0.1:{port}/")
        return "background"

    if sys.platform == "win32":
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            try:
                ctypes.windll.user32.SetProcessDPIAware()
            except Exception:
                pass

    settings_state = load_settings()
    result = {"action": "quit"}
    root = tk.Tk()
    root.title("FramePulse — Monitor FPS")
    root.geometry("640x460+40+40")
    root.minsize(560, 400)
    root.configure(bg="#07090E")
    root.resizable(True, True)

    topmost_var = tk.BooleanVar(value=bool(settings_state.get("alwaysOnTop", False)))
    root.attributes("-topmost", bool(topmost_var.get()))

    def api_post(path: str, payload: Optional[Dict[str, object]] = None) -> Optional[Dict[str, object]]:
        if buf is not None:
            if path == "/save":
                saved = buf.export_csv(log_dir)
                return {"saved": str(saved) if saved else None}
            if path == "/reset":
                buf.reset()
                return {"ok": True}
            if path == "/settings" and payload is not None:
                return save_settings(payload, buf)
            if path == "/stop":
                if load_settings().get("autosaveOnExit", True):
                    buf.export_csv(log_dir)
                buf.running = False
                return {"stopped": True}
            return None
        try:
            data = json.dumps(payload).encode("utf-8") if payload is not None else b""
            headers = {"Content-Type": "application/json"} if payload is not None else {}
            req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=1.5) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception:
            return None

    def toggle_topmost() -> None:
        val = bool(topmost_var.get())
        root.attributes("-topmost", val)
        settings_state["alwaysOnTop"] = val
        api_post("/settings", {"alwaysOnTop": val})

    def fetch_snap() -> Optional[Dict[str, object]]:
        if buf is not None:
            return buf.snapshot(limit=240)
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/status", timeout=1.0) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception:
            return None

    hdr = tk.Frame(root, bg="#0B0F17", padx=14, pady=10)
    hdr.pack(side="top", fill="x")
    tk.Label(hdr, text="FRAMEPULSE", fg="#F8FAFC", bg="#0B0F17", font=("Segoe UI", 11, "bold")).pack(side="left")
    proc_lbl = tk.Label(hdr, text="In ascolto...", fg="#94A3B8", bg="#0B0F17", font=("Consolas", 9))
    proc_lbl.pack(side="right")

    # Pack toolbar in basso PRIMA di main così i pulsanti non vengono mai tagliati
    btns = tk.Frame(root, bg="#0B0F17", padx=14, pady=10)
    btns.pack(side="bottom", fill="x")

    main = tk.Frame(root, bg="#07090E", padx=14, pady=10)
    main.pack(side="top", fill="both", expand=True)

    fps_row = tk.Frame(main, bg="#07090E")
    fps_row.pack(fill="x")
    cur_lbl = tk.Label(fps_row, text="0.0 FPS", fg="#22D3EE", bg="#07090E", font=("Consolas", 24, "bold"))
    cur_lbl.pack(side="left")
    ft_lbl = tk.Label(fps_row, text="0.00 ms  ·  0 frame", fg="#FBBF24", bg="#07090E", font=("Consolas", 11, "bold"))
    ft_lbl.pack(side="right", pady=6)

    stats_lbl = tk.Label(
        main,
        text="AVG 0.0   MIN 0.0   MAX 0.0   1% LOW 0.0",
        fg="#CBD5E1",
        bg="#07090E",
        font=("Consolas", 10),
        anchor="w",
    )
    stats_lbl.pack(fill="x", pady=(2, 8))

    spark = tk.Canvas(main, height=130, bg="#0B0F17", highlightthickness=1, highlightbackground="#1E293B")
    spark.pack(fill="both", expand=True, pady=(0, 8))

    controls_row = tk.Frame(main, bg="#07090E")
    controls_row.pack(fill="x")

    tk.Checkbutton(
        controls_row,
        text="Sempre in primo piano (Overlay)",
        variable=topmost_var,
        command=toggle_topmost,
        bg="#07090E",
        fg="#94A3B8",
        selectcolor="#0B0F17",
        activebackground="#07090E",
        activeforeground="#E2E8F0",
        font=("Segoe UI", 9),
        cursor="hand2",
    ).pack(side="left")

    status_lbl = tk.Label(controls_row, text="Pronto", fg="#34D399", bg="#07090E", font=("Segoe UI", 9), anchor="e")
    status_lbl.pack(side="right")

    settings_win_ref: Dict[str, Optional[object]] = {"win": None}

    def on_open_settings() -> None:
        existing = settings_win_ref["win"]
        if existing is not None:
            try:
                existing.lift()  # type: ignore[attr-defined]
                return
            except Exception:
                settings_win_ref["win"] = None

        latest = load_settings()
        settings_state.update(latest)

        win = tk.Toplevel(root)
        settings_win_ref["win"] = win
        win.title("Impostazioni — FramePulse")
        win.geometry("490x410")
        win.minsize(440, 380)
        win.configure(bg="#07090E")
        win.transient(root)

        v_close_exit = tk.BooleanVar(value=bool(latest.get("closeExitsApp", True)))
        v_topmost = tk.BooleanVar(value=bool(latest.get("alwaysOnTop", False)))
        v_autosave_exit = tk.BooleanVar(value=bool(latest.get("autosaveOnExit", True)))
        v_autosave_60 = tk.BooleanVar(value=int(latest.get("autosaveIntervalSec", 60) or 0) > 0)
        v_auto_web = tk.BooleanVar(value=bool(latest.get("autoOpenWebConsole", False)))
        v_win_start = tk.BooleanVar(value=bool(latest.get("startWithWindows", False)))
        v_target_proc = tk.StringVar(value=str(latest.get("targetProcess", "")))

        s_hdr = tk.Frame(win, bg="#0B0F17", padx=16, pady=12)
        s_hdr.pack(side="top", fill="x")
        tk.Label(s_hdr, text="Impostazioni Applicazione", fg="#F8FAFC", bg="#0B0F17", font=("Segoe UI", 11, "bold")).pack(anchor="w")

        s_btns = tk.Frame(win, bg="#0B0F17", padx=16, pady=12)
        s_btns.pack(side="bottom", fill="x")

        body = tk.Frame(win, bg="#07090E", padx=16, pady=12)
        body.pack(side="top", fill="both", expand=True)

        opts = [
            (v_close_exit, "Termina completamente l'app dopo aver chiuso la finestra (X)"),
            (v_topmost, "Mantieni finestra sempre in primo piano (Overlay)"),
            (v_autosave_exit, "Salva automaticamente il log CSV alla chiusura"),
            (v_autosave_60, "Autosalvataggio periodico CSV ogni 60 secondi"),
            (v_auto_web, "Apri automaticamente i grafici Web (127.0.0.1:27182) all'avvio"),
            (v_win_start, "Avvia silenziosamente in background all'accensione di Windows"),
        ]
        for var, label_txt in opts:
            tk.Checkbutton(
                body,
                text=label_txt,
                variable=var,
                bg="#07090E",
                fg="#E2E8F0",
                selectcolor="#0B0F17",
                activebackground="#07090E",
                activeforeground="#FFFFFF",
                font=("Segoe UI", 9),
                anchor="w",
                cursor="hand2",
            ).pack(fill="x", pady=3)

        tk.Label(
            body,
            text="Filtra gioco / processo specifico (es. cs2.exe, lascia vuoto per monitorare tutti):",
            fg="#94A3B8",
            bg="#07090E",
            font=("Segoe UI", 9),
            anchor="w",
        ).pack(fill="x", pady=(12, 4))

        proc_entry = tk.Entry(
            body,
            textvariable=v_target_proc,
            bg="#0B0F17",
            fg="#F8FAFC",
            insertbackground="#22D3EE",
            relief="flat",
            highlightthickness=1,
            highlightbackground="#334155",
            font=("Consolas", 10),
        )
        proc_entry.pack(fill="x", ipady=5)

        def open_logs_folder() -> None:
            log_dir.mkdir(parents=True, exist_ok=True)
            if sys.platform == "win32":
                try:
                    os.startfile(str(log_dir))  # type: ignore[attr-defined]
                    return
                except Exception:
                    pass
            webbrowser.open(log_dir.as_uri())

        def close_dialog() -> None:
            settings_win_ref["win"] = None
            win.destroy()

        def save_and_close() -> None:
            updates: Dict[str, object] = {
                "closeExitsApp": bool(v_close_exit.get()),
                "alwaysOnTop": bool(v_topmost.get()),
                "autosaveOnExit": bool(v_autosave_exit.get()),
                "autosaveIntervalSec": 60 if v_autosave_60.get() else 0,
                "autoOpenWebConsole": bool(v_auto_web.get()),
                "startWithWindows": bool(v_win_start.get()),
                "targetProcess": v_target_proc.get().strip(),
            }
            saved = api_post("/settings", updates) or save_settings(updates, buf)
            settings_state.update(saved)
            topmost_var.set(bool(settings_state.get("alwaysOnTop", False)))
            root.attributes("-topmost", bool(topmost_var.get()))
            status_lbl.config(text="Impostazioni salvate", fg="#34D399")
            close_dialog()

        win.protocol("WM_DELETE_WINDOW", close_dialog)
        tk.Button(s_btns, text="Cartella Log", command=open_logs_folder, bg="#1E293B", fg="#CBD5E1", relief="flat", font=("Segoe UI", 9), padx=10, pady=5, cursor="hand2").pack(side="left")
        tk.Button(s_btns, text="Salva Impostazioni", command=save_and_close, bg="#22D3EE", fg="#020617", relief="flat", font=("Segoe UI", 9, "bold"), padx=12, pady=5, cursor="hand2").pack(side="right", padx=(6, 0))
        tk.Button(s_btns, text="Annulla", command=close_dialog, bg="#1E293B", fg="#94A3B8", relief="flat", font=("Segoe UI", 9), padx=10, pady=5, cursor="hand2").pack(side="right")

    def on_open_web() -> None:
        webbrowser.open(f"http://127.0.0.1:{port}/")

    def on_save() -> None:
        res = api_post("/save")
        if res and res.get("saved"):
            status_lbl.config(text=f"Salvato: {Path(str(res['saved'])).name}", fg="#34D399")
        else:
            status_lbl.config(text="Servono almeno 2 frame.", fg="#FBBF24")

    def on_reset() -> None:
        api_post("/reset")
        spark.delete("all")
        status_lbl.config(text="Sessione azzerata", fg="#22D3EE")

    def on_background() -> None:
        result["action"] = "background"
        root.destroy()

    def on_quit() -> None:
        result["action"] = "quit"
        api_post("/stop")
        root.destroy()

    def on_window_close() -> None:
        latest = load_settings()
        if bool(latest.get("closeExitsApp", True)):
            on_quit()
        else:
            on_background()

    tk.Button(btns, text="Grafici Web", command=on_open_web, bg="#22D3EE", fg="#020617", activebackground="#67E8F9", relief="flat", font=("Segoe UI", 9, "bold"), padx=9, pady=5, cursor="hand2").pack(side="left", padx=(0, 4))
    tk.Button(btns, text="Salva CSV", command=on_save, bg="#1E293B", fg="#E2E8F0", activebackground="#334155", relief="flat", font=("Segoe UI", 9), padx=9, pady=5, cursor="hand2").pack(side="left", padx=4)
    tk.Button(btns, text="Azzera", command=on_reset, bg="#1E293B", fg="#E2E8F0", activebackground="#334155", relief="flat", font=("Segoe UI", 9), padx=9, pady=5, cursor="hand2").pack(side="left", padx=4)
    tk.Button(btns, text="Impostazioni", command=on_open_settings, bg="#1E293B", fg="#38BDF8", activebackground="#334155", relief="flat", font=("Segoe UI", 9, "bold"), padx=9, pady=5, cursor="hand2").pack(side="left", padx=4)
    tk.Button(btns, text="Background", command=on_background, bg="#1E293B", fg="#94A3B8", activebackground="#334155", relief="flat", font=("Segoe UI", 9), padx=9, pady=5, cursor="hand2").pack(side="left", padx=4)
    tk.Button(btns, text="Esci", command=on_quit, bg="#3F1D2B", fg="#FDA4AF", activebackground="#881337", relief="flat", font=("Segoe UI", 9, "bold"), padx=9, pady=5, cursor="hand2").pack(side="right")

    def tick() -> None:
        if buf is not None and not buf.running:
            root.destroy()
            return
        snap = fetch_snap()
        if snap:
            cur_fps = float(snap.get("currentFps", 0.0) or 0.0)
            avg_fps = float(snap.get("avgFps", 0.0) or 0.0)
            min_fps = float(snap.get("minFps", 0.0) or 0.0)
            max_fps = float(snap.get("maxFps", 0.0) or 0.0)
            low_fps = float(snap.get("onePercentLow", 0.0) or 0.0)
            ft_ms = float(snap.get("avgFrameTimeMs", 0.0) or 0.0)
            total_frames = int(snap.get("totalFrames", 0) or 0)
            proc = str(snap.get("process", "Sistema"))[:28]

            cur_lbl.config(text=f"{cur_fps:.1f} FPS")
            ft_lbl.config(text=f"{ft_ms:.2f} ms  ·  {total_frames} frame")
            proc_lbl.config(text=proc)
            stats_lbl.config(text=f"AVG {avg_fps:.1f}   MIN {min_fps:.1f}   MAX {max_fps:.1f}   1% LOW {low_fps:.1f}")

            samples = snap.get("samples", [])
            if isinstance(samples, list) and len(samples) >= 2:
                spark.delete("all")
                w = max(240, spark.winfo_width())
                h = max(90, spark.winfo_height())
                for frac in (0.25, 0.5, 0.75):
                    gy = h * frac
                    spark.create_line(0, gy, w, gy, fill="#1E293B", width=1)
                pts = samples[-160:]
                max_y = max(70.0, max(float(s.get("fps", 0.0)) for s in pts)) * 1.1
                max_ft = max(33.0, max(float(s.get("ft", 0.0)) for s in pts)) * 1.15
                ft_coords = []
                fps_coords = []
                for idx, s in enumerate(pts):
                    x = (idx / max(1, len(pts) - 1)) * (w - 16) + 8
                    y_ft = h - 10 - (float(s.get("ft", 0.0)) / max_ft) * (h - 20)
                    y_fps = h - 10 - (float(s.get("fps", 0.0)) / max_y) * (h - 20)
                    ft_coords.extend([x, y_ft])
                    fps_coords.extend([x, y_fps])
                spark.create_line(*ft_coords, fill="#F59E0B", width=1.4)
                spark.create_line(*fps_coords, fill="#22D3EE", width=2.0)
                spark.create_text(10, 12, text="FPS (ciano) / Frame Time ms (ambra)", fill="#64748B", anchor="w", font=("Segoe UI", 8))
        root.after(350, tick)

    root.protocol("WM_DELETE_WINDOW", on_window_close)
    root.after(150, tick)
    root.mainloop()
    return result["action"]


def main() -> None:
    parser = argparse.ArgumentParser(description="FramePulse FPS Telemetry Agent & HUD")
    parser.add_argument("--process", default="", help="Nome eseguibile gioco (es. Cyberpunk2077.exe)")
    parser.add_argument("--port", type=int, default=AGENT_PORT, help="Porta locale HTTP (default 27182)")
    parser.add_argument("--log-dir", default=str(DEFAULT_LOG_DIR), help="Cartella salvataggio log CSV")
    parser.add_argument("--autosave-sec", type=int, default=None, help="Intervallo autosalvataggio CSV in secondi")
    parser.add_argument("--background", action="store_true", help="Modalità silenziosa in background")
    args = parser.parse_args()

    settings = load_settings()
    log_dir = Path(args.log_dir)
    log_dir.mkdir(parents=True, exist_ok=True)

    target_proc = args.process or str(settings.get("targetProcess", ""))
    autosave_sec = args.autosave_sec if args.autosave_sec is not None else int(settings.get("autosaveIntervalSec", 60) or 0)
    buf = TelemetryBuffer(target_process=target_proc, autosave_sec=autosave_sec)

    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(buf, log_dir))
    except OSError:
        # L'agente è già attivo in background: se lanciato in modalità finestra, apri solo l'HUD client.
        if args.background:
            return
        launch_desktop_hud(args.port, None, log_dir)
        return

    mon_thread = threading.Thread(target=monitor_loop, args=(buf,), daemon=True)
    mon_thread.start()

    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    if not args.background:
        if bool(settings.get("autoOpenWebConsole", False)):
            webbrowser.open(f"http://127.0.0.1:{args.port}/")
        action = launch_desktop_hud(args.port, buf, log_dir)
        if action == "quit":
            buf.running = False
            if load_settings().get("autosaveOnExit", True):
                buf.export_csv(log_dir)
            server.shutdown()
            server.server_close()
            return

    last_autosave = time.time()
    try:
        while buf.running:
            time.sleep(0.25)
            if buf.autosave_sec > 0 and (time.time() - last_autosave) >= buf.autosave_sec:
                buf.export_csv(log_dir)
                last_autosave = time.time()
    except KeyboardInterrupt:
        pass
    finally:
        buf.running = False
        if load_settings().get("autosaveOnExit", True):
            buf.export_csv(log_dir)
        server.shutdown()
        server.server_close()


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
title FramePulse - Installer Unico (.exe + Interfaccia Desktop)

set "INSTALL_DIR=%LOCALAPPDATA%\\FramePulse"
set "LOG_DIR=%USERPROFILE%\\FramePulse\\logs"
set "STARTUP_DIR=%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup"

echo ============================================================
echo   FramePulse - Installer Autonomo (.exe + HUD Desktop)
echo ============================================================
echo.

powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:${LOCAL_AGENT_PORT}/stop -TimeoutSec 2 | Out-Null } catch {}" >nul 2>&1
taskkill /F /IM FramePulse.exe >nul 2>&1
taskkill /F /IM FramePulseAgent.exe >nul 2>&1
timeout /t 1 /nobreak >nul

if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"

if exist "%~dp0framepulse_agent.py" (
    copy /Y "%~dp0framepulse_agent.py" "%INSTALL_DIR%\\framepulse_agent.py" >nul
) else (
    echo [INFO] Estrazione di framepulse_agent.py...
    set "FP_SELF=%~f0"
    set "FP_AGENT_PY=%INSTALL_DIR%\\framepulse_agent.py"
    powershell -NoProfile -ExecutionPolicy Bypass -Command "$lines = Get-Content -LiteralPath $env:FP_SELF; $idx = [Array]::LastIndexOf($lines, '::===FRAMEPULSE_PAYLOAD==='); if ($idx -lt 0) { throw 'Payload non trovato' }; $b64 = ($lines[($idx+1)..($lines.Length-1)] -join ''); [IO.File]::WriteAllBytes($env:FP_AGENT_PY, [Convert]::FromBase64String($b64))"
    if errorlevel 1 (
        echo [ERRORE] Estrazione di framepulse_agent.py non riuscita.
        pause
        exit /b 1
    )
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

echo.
set "BUILD_EXE=S"
set /p BUILD_EXE="Compilare FramePulse.exe autonomo sul Desktop? [S/N, Invio=S]: "
if /I not "%BUILD_EXE%"=="N" (
    echo [INFO] Preparazione pip e PyInstaller...
    "!PY_BIN!" -m ensurepip --default-pip >nul 2>&1
    "!PY_BIN!" -m pip install --upgrade pyinstaller
    if not errorlevel 1 (
        echo [INFO] Compilazione di FramePulse.exe in corso...
        "!PY_BIN!" -m PyInstaller --onefile --noconsole --hidden-import tkinter --distpath "%INSTALL_DIR%" --workpath "%TEMP%\\fp_build" --specpath "%TEMP%\\fp_build" --name FramePulse "%INSTALL_DIR%\\framepulse_agent.py"
    )
)

set "EXE_READY=0"
if exist "%INSTALL_DIR%\\FramePulse.exe" (
    set "EXE_READY=1"
    copy /Y "%INSTALL_DIR%\\FramePulse.exe" "%~dp0FramePulse.exe" >nul 2>&1
    set "FP_TARGET=%INSTALL_DIR%\\FramePulse.exe"
    set "FP_ARGS="
    set "BG_CMD=""%INSTALL_DIR%\\FramePulse.exe"" --background"
    set "HUD_CMD=""%INSTALL_DIR%\\FramePulse.exe"""
) else (
    echo [AVVISO] FramePulse.exe non compilato: configuro avvio diretto tramite Python.
    set "FP_TARGET=!PYTHONW_BIN!"
    set "FP_ARGS=%INSTALL_DIR%\\framepulse_agent.py"
    set "BG_CMD=""!PYTHONW_BIN!"" ""%INSTALL_DIR%\\framepulse_agent.py"" --background"
    set "HUD_CMD=""!PYTHONW_BIN!"" ""%INSTALL_DIR%\\framepulse_agent.py"""
)

echo CreateObject("WScript.Shell").Run "%BG_CMD%", 0, False > "%INSTALL_DIR%\\Avvia_Background.vbs"
echo CreateObject("WScript.Shell").Run "%HUD_CMD%", 1, False > "%INSTALL_DIR%\\Avvia_HUD.vbs"
echo @echo off > "%INSTALL_DIR%\\Ferma_Agente.bat"
echo powershell -Command "try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:${LOCAL_AGENT_PORT}/stop } catch {}" >> "%INSTALL_DIR%\\Ferma_Agente.bat"

echo [INFO] Creazione collegamenti sul Desktop e nel Menu Start...
set "FP_WORKDIR=%INSTALL_DIR%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) { $s = $ws.CreateShortcut((Join-Path $dir 'FramePulse.lnk')); $s.TargetPath = $env:FP_TARGET; if ($env:FP_ARGS) { $s.Arguments = [char]34 + $env:FP_ARGS + [char]34 }; $s.WorkingDirectory = $env:FP_WORKDIR; $s.Description = 'FramePulse FPS Telemetry HUD'; $s.Save() }"

echo.
set "AUTOSTART=N"
set /p AUTOSTART="Avviare FramePulse in background all'avvio di Windows? [S/N, Invio=N]: "
if /I "%AUTOSTART%"=="S" (
    copy /Y "%INSTALL_DIR%\\Avvia_Background.vbs" "%STARTUP_DIR%\\FramePulse.vbs" >nul
    echo [OK] Avvio automatico configurato.
)

echo.
echo [INFO] Apertura di FramePulse HUD e Console Web...
if "%EXE_READY%"=="1" (
    start "" "%INSTALL_DIR%\\FramePulse.exe"
) else (
    wscript "%INSTALL_DIR%\\Avvia_HUD.vbs"
)
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:${LOCAL_AGENT_PORT}/"

echo.
echo ============================================================
echo   Installazione completata!
if "%EXE_READY%"=="1" (
echo   - Eseguibile:     %~dp0FramePulse.exe
echo   - Copia interna:  %INSTALL_DIR%\\FramePulse.exe
)
echo   - Collegamento:   Desktop ^> FramePulse
echo   - Console Locale: http://127.0.0.1:${LOCAL_AGENT_PORT}/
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

  return header + chunked + '\r\n';
}

export function getPowerShellInstallerScript(): string {
  return [
    '<#',
    '.SYNOPSIS',
    '  Installer automatico per FramePulse (.exe, collegamento Desktop e HUD).',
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
    '$LocalAgentSource = Join-Path $PSScriptRoot "framepulse_agent.py"',
    'if (-not (Test-Path $LocalAgentSource)) {',
    '  throw "File framepulse_agent.py non trovato nella stessa cartella dello script."',
    '}',
    'Copy-Item -Path $LocalAgentSource -Destination $AgentPy -Force',
    '',
    'if (-not (Get-Command python -ErrorAction SilentlyContinue)) {',
    '  Write-Host "Installazione Python 3.12 via winget..." -ForegroundColor Cyan',
    '  winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements',
    '  $env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User")',
    '}',
    '',
    'if ($BuildExe) {',
    '  Write-Host "Compilazione FramePulse.exe con PyInstaller..." -ForegroundColor Cyan',
    '  python -m ensurepip --default-pip | Out-Null',
    '  python -m pip install --upgrade pyinstaller',
    '  python -m PyInstaller --onefile --noconsole --hidden-import tkinter --distpath $InstallDir --workpath "$env:TEMP\\fp_build" --specpath "$env:TEMP\\fp_build" --name FramePulse $AgentPy',
    '  if (Test-Path $AgentExe) {',
    '    Copy-Item -Path $AgentExe -Destination (Join-Path $PSScriptRoot "FramePulse.exe") -Force',
    '  }',
    '}',
    '',
    '$ProcArgs = @()',
    'if ($BackgroundOnly) { $ProcArgs += "--background" }',
    'if ($TargetProcess) { $ProcArgs += @("--process", $TargetProcess) }',
    '',
    '$WshShell = New-Object -ComObject WScript.Shell',
    'if (Test-Path $AgentExe) {',
    '  $TargetPath = $AgentExe',
    '  $ShortcutArgs = ""',
    '  if ($ProcArgs.Count -gt 0) {',
    '    Start-Process -FilePath $AgentExe -ArgumentList $ProcArgs -WindowStyle Hidden',
    '  } else {',
    '    Start-Process -FilePath $AgentExe',
    '  }',
    '  $BgCmd = "`"$AgentExe`" --background"',
    '} else {',
    '  $PythonW = (Get-Command pythonw -ErrorAction SilentlyContinue).Source',
    '  if (-not $PythonW) { $PythonW = (Get-Command python).Source }',
    '  $TargetPath = $PythonW',
    '  $ShortcutArgs = "`"$AgentPy`""',
    '  $AllArgs = @("`"$AgentPy`"") + $ProcArgs',
    '  Start-Process -FilePath $PythonW -ArgumentList $AllArgs',
    '  $BgCmd = "`"$PythonW`" `"$AgentPy`" --background"',
    '}',
    '',
    'foreach ($Dir in @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))) {',
    '  $Shortcut = $WshShell.CreateShortcut((Join-Path $Dir "FramePulse.lnk"))',
    '  $Shortcut.TargetPath = $TargetPath',
    '  $Shortcut.Arguments = $ShortcutArgs',
    '  $Shortcut.WorkingDirectory = $InstallDir',
    '  $Shortcut.Save()',
    '}',
    '',
    'if ($AutoStart) {',
    '  $StartupVbs = Join-Path ([Environment]::GetFolderPath("Startup")) "FramePulse.vbs"',
    '  "CreateObject(`"WScript.Shell`").Run `"$($BgCmd -replace \'"\',\'""\')`", 0, False" | Set-Content -Path $StartupVbs -Encoding ASCII',
    '  Write-Host "Avvio automatico abilitato: $StartupVbs" -ForegroundColor Green',
    '}',
    '',
    'if (-not $BackgroundOnly) {',
    '  Start-Sleep -Seconds 2',
    `  Start-Process "http://127.0.0.1:${LOCAL_AGENT_PORT}/"`,
    '}',
    '',
    `Write-Host "FramePulse avviato! Console locale su http://127.0.0.1:${LOCAL_AGENT_PORT}/" -ForegroundColor Green`,
    'Write-Host "Collegamento creato sul Desktop e file CSV salvati in: $LogDir" -ForegroundColor Gray',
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
