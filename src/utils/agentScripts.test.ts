import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getBatchInstallerScript,
  getPowerShellInstallerScript,
  getPythonAgentScript,
  LOCAL_AGENT_PORT,
} from './agentScripts';

test('getPythonAgentScript produces valid background telemetry agent', () => {
  const py = getPythonAgentScript();
  assert.ok(py.includes(`AGENT_PORT = ${LOCAL_AGENT_PORT}`));
  assert.ok(py.includes('RTSSSharedMemoryV2'));
  assert.ok(py.includes('PresentMon.exe'));
  assert.ok(py.includes('--background'));
  assert.ok(py.includes('def export_csv'));
  assert.ok(py.includes('ThreadingHTTPServer'));
});

test('getBatchInstallerScript includes PyInstaller exe build, silent background launch, and startup option', () => {
  const bat = getBatchInstallerScript();
  assert.ok(bat.includes('PyInstaller --onefile --noconsole'));
  assert.ok(bat.includes('FramePulseAgent.exe'));
  assert.ok(bat.includes('Avvia_Background.vbs'));
  assert.ok(bat.includes('Ferma_Agente.bat'));
  assert.ok(bat.includes(`http://127.0.0.1:${LOCAL_AGENT_PORT}`));
  assert.ok(!bat.includes('\\"'), 'Should use doubled quotes for VBScript rather than backslash escaping');
});

test('getPowerShellInstallerScript supports -BuildExe, -AutoStart, and hidden background launch', () => {
  const ps1 = getPowerShellInstallerScript();
  assert.ok(ps1.includes('[switch]$BuildExe'));
  assert.ok(ps1.includes('[switch]$AutoStart'));
  assert.ok(ps1.includes('-WindowStyle Hidden'));
  assert.ok(ps1.includes(`http://127.0.0.1:${LOCAL_AGENT_PORT}`));
});
