import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  getBatchInstallerScript,
  getPowerShellInstallerScript,
  getPythonAgentScript,
} from '../src/utils/agentScripts';

let html = fs.readFileSync('dist/index.html', 'utf8');
const cssFiles = fs.readdirSync('dist/assets').filter((f) => f.endsWith('.css'));
const jsFiles = fs.readdirSync('dist/assets').filter((f) => f.endsWith('.js'));

for (const cssFile of cssFiles) {
  const css = fs
    .readFileSync(path.join('dist/assets', cssFile), 'utf8')
    .replace(/<\/style/gi, '<\\/style');
  const escaped = cssFile.replace(/\./g, '\\.');
  const tagRe = new RegExp(`<link[^>]*href="[^"]*${escaped}"[^>]*>`, 'i');
  html = html.replace(tagRe, () => `<style>${css}</style>`);
}

for (const jsFile of jsFiles) {
  const js = fs
    .readFileSync(path.join('dist/assets', jsFile), 'utf8')
    .replace(/<\/script/gi, '<\\/script');
  const escaped = jsFile.replace(/\./g, '\\.');
  const tagRe = new RegExp(
    `<script[^>]*src="[^"]*${escaped}"[^>]*><\\/script>`,
    'i'
  );
  html = html.replace(tagRe, () => `<script type="module">${js}</script>`);
}

fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/framepulse_ui.html', html, 'utf8');

const uiZlibBase64 = zlib
  .deflateSync(Buffer.from(html, 'utf8'))
  .toString('base64');
const icoBase64 = fs.readFileSync('public/FramePulse.ico').toString('base64');

fs.writeFileSync('public/framepulse_agent.py', getPythonAgentScript(), 'utf8');
fs.writeFileSync(
  'public/install_framepulse.ps1',
  getPowerShellInstallerScript(),
  'utf8'
);
fs.writeFileSync(
  'public/FramePulse_Setup.bat',
  getBatchInstallerScript({ uiZlibBase64, icoBase64 }),
  'utf8'
);

console.log(
  'Generated desktop assets:',
  'UI HTML =',
  Buffer.byteLength(html),
  'bytes,',
  'Setup.bat =',
  fs.statSync('public/FramePulse_Setup.bat').size,
  'bytes'
);
