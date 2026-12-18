import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  getBatchInstallerScript,
  getPowerShellInstallerScript,
  getPythonAgentScript,
  LOCAL_AGENT_PORT,
} from './agentScripts';

test('getPythonAgentScript produces valid telemetry agent with Desktop HUD and local web UI', () => {
  const py = getPythonAgentScript();
  assert.ok(py.includes(`AGENT_PORT = ${LOCAL_AGENT_PORT}`));
  assert.ok(py.includes('RTSSSharedMemoryV2'));
  assert.ok(py.includes('PresentMon.exe'));
  assert.ok(py.includes('--background'));
  assert.ok(py.includes('def export_csv'));
  assert.ok(py.includes('ThreadingHTTPServer'));
  assert.ok(py.includes('def launch_desktop_hud'));
  assert.ok(py.includes('root.resizable(True, True)'));
  assert.ok(py.includes('SetProcessDpiAwareness'));
  assert.ok(py.includes('btns.pack(side="bottom"'));
  assert.ok(py.includes('text="Azzera"'));
  assert.ok(py.includes('text="Impostazioni"'));
  assert.ok(py.includes('"closeExitsApp": True'));
  assert.ok(py.includes('def on_open_settings'));
  assert.ok(py.includes('root.protocol("WM_DELETE_WINDOW", on_window_close)'));
  assert.ok(py.includes('/settings'));
  assert.ok(py.includes('LOCAL_DASHBOARD_HTML'));
});

test('getBatchInstallerScript embeds self-extracting Python payload, FramePulse.exe build, Desktop shortcut, and immediate launch', () => {
  const bat = getBatchInstallerScript();
  assert.ok(bat.includes('PyInstaller --onefile --noconsole --hidden-import tkinter'));
  assert.ok(bat.includes('taskkill /F /IM FramePulse.exe'));
  assert.ok(bat.includes('FramePulse.exe'));
  assert.ok(bat.includes("FramePulse.lnk"));
  assert.ok(bat.includes('Avvia_Background.vbs'));
  assert.ok(bat.includes('Avvia_HUD.vbs'));
  assert.ok(bat.includes('Ferma_Agente.bat'));
  assert.ok(bat.includes(`http://127.0.0.1:${LOCAL_AGENT_PORT}/`));
  assert.ok(bat.includes('::===FRAMEPULSE_PAYLOAD==='));

  const lines = bat.split(/\r?\n/);
  const markerIdx = lines.lastIndexOf('::===FRAMEPULSE_PAYLOAD===');
  assert.ok(markerIdx > 0);
  const b64 = lines.slice(markerIdx + 1).join('').trim();
  const decoded = Buffer.from(b64, 'base64').toString('utf8');
  assert.equal(decoded, getPythonAgentScript());
});

test('getPowerShellInstallerScript supports -BuildExe, -AutoStart, Desktop shortcut, and HUD launch', () => {
  const ps1 = getPowerShellInstallerScript();
  assert.ok(ps1.includes('[switch]$BuildExe = $true'));
  assert.ok(ps1.includes('[switch]$AutoStart'));
  assert.ok(ps1.includes('FramePulse.exe'));
  assert.ok(ps1.includes('FramePulse.lnk'));
  assert.ok(ps1.includes(`http://127.0.0.1:${LOCAL_AGENT_PORT}/`));
});

test('public static installer files exist and match generator output', () => {
  assert.equal(fs.readFileSync('public/FramePulse_Setup.bat', 'utf8'), getBatchInstallerScript());
  assert.equal(fs.readFileSync('public/framepulse_agent.py', 'utf8'), getPythonAgentScript());
  assert.equal(fs.readFileSync('public/install_framepulse.ps1', 'utf8'), getPowerShellInstallerScript());
});
