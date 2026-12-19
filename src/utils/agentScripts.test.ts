import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import {
  getBatchInstallerScript,
  getPowerShellInstallerScript,
  getPythonAgentScript,
  LOCAL_AGENT_PORT,
} from './agentScripts';

test('getPythonAgentScript produces standalone Desktop App + System Tray telemetry agent', () => {
  const py = getPythonAgentScript();
  assert.ok(py.includes(`AGENT_PORT = ${LOCAL_AGENT_PORT}`));
  assert.ok(py.includes('RTSSSharedMemoryV2'));
  assert.ok(py.includes('PresentMon.exe'));
  assert.ok(py.includes('--background'));
  assert.ok(py.includes('def start_system_tray'));
  assert.ok(py.includes('def run_window_loop'));
  assert.ok(py.includes('def apply_window_icon_win32'));
  assert.ok(py.includes('load_desktop_ui_html'));
  assert.ok(py.includes('"closeExitsApp": True'));
  assert.ok(py.includes('"monitorResources": True'));
  assert.ok(py.includes('class ResourceCollector'));
  assert.ok(py.includes('def resource_loop'));
  assert.ok(py.includes('/settings'));
  assert.ok(py.includes('/reset'));
  assert.ok(py.includes('Azzera Monitoraggio'));
  assert.ok(py.includes('/hide'));
  assert.ok(py.includes('/show'));
  assert.ok(py.includes('def cleanup_legacy_autostart'));
  assert.ok(py.includes('FramePulseAgent.vbs'));
  assert.ok(py.includes('def write_launcher_vbs'));
  assert.ok(py.includes('fso.FileExists(exePath)'));
  assert.ok(py.includes('gui="edgechromium"'));
  assert.ok(py.includes('def wait_for_server'));
  assert.ok(py.includes('"Content-Length"'));
  assert.ok(py.includes('"Cache-Control", "no-store"'));
  assert.ok(py.includes('WEBVIEW2_USER_DATA_FOLDER'));
  assert.ok(py.includes('0x8007139F'));
  assert.ok(py.includes('"windowBackend": "auto"'));
  assert.ok(py.includes('ui_served_event'));
});

test('getBatchInstallerScript embeds FramePulse_agent, optional UI zlib & ICO payloads, PyInstaller + tray/webview deps', () => {
  const bat = getBatchInstallerScript();
  assert.ok(bat.includes('--onefile'));
  assert.ok(bat.includes('--noconsole'));
  assert.ok(bat.includes('--collect-all'));
  assert.ok(bat.includes('webview.platforms.edgechromium'));
  assert.ok(bat.includes('FramePulseAgent.vbs'));
  assert.ok(bat.includes('write_launcher_vbs'));
  assert.ok(bat.includes('pystray pillow pywebview psutil'));
  assert.ok(bat.includes('FramePulse.ico'));
  assert.ok(bat.includes('FramePulse.exe'));
  assert.ok(bat.includes('FramePulse.lnk'));
  assert.ok(bat.includes('::===FRAMEPULSE_PAYLOAD==='));
});

test('public static installer files exist and FramePulse_Setup.bat bundles full UI + custom icon', () => {
  const bat = fs.readFileSync('public/FramePulse_Setup.bat', 'utf8');
  assert.equal(fs.readFileSync('public/framepulse_agent.py', 'utf8'), getPythonAgentScript());
  assert.equal(fs.readFileSync('public/install_framepulse.ps1', 'utf8'), getPowerShellInstallerScript());
  assert.ok(fs.existsSync('public/FramePulse.ico'));
  assert.ok(fs.existsSync('public/framepulse_ui.html'));

  const lines = bat.split(/\r?\n/);
  const markers = ['::===FRAMEPULSE_PAYLOAD===', '::===FRAMEPULSE_UI_ZLIB===', '::===FRAMEPULSE_ICO==='] as const;
  const pos: Record<string, number> = {};
  for (const m of markers) {
    pos[m] = lines.findIndex((l) => l.trim() === m);
    assert.ok(pos[m] >= 0, `Missing marker ${m}`);
  }
  const ordered = markers.map((m) => pos[m]).sort((a, b) => a - b);
  const extract = (m: string) => {
    const start = pos[m] + 1;
    const end = ordered.find((i) => i > pos[m]) ?? lines.length;
    return lines.slice(start, end).join('').trim();
  };

  assert.equal(Buffer.from(extract('::===FRAMEPULSE_PAYLOAD==='), 'base64').toString('utf8'), getPythonAgentScript());
  const uiHtml = zlib.inflateSync(Buffer.from(extract('::===FRAMEPULSE_UI_ZLIB==='), 'base64')).toString('utf8');
  assert.equal(uiHtml, fs.readFileSync('public/framepulse_ui.html', 'utf8'));
  const icoBuf = Buffer.from(extract('::===FRAMEPULSE_ICO==='), 'base64');
  assert.deepEqual(icoBuf, fs.readFileSync('public/FramePulse.ico'));
});
