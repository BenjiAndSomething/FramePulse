import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';
import {
  getBatchInstallerScript,
  getPowerShellInstallerScript,
  getPythonAgentScript,
  LOCAL_AGENT_PORT,
} from '../utils/agentScripts';

interface LocalAgentPanelProps {
  agentUrl: string;
  onChangeAgentUrl: (url: string) => void;
  isRecording: boolean;
}

type ScriptTab = 'bat' | 'ps1' | 'py';

export const LocalAgentPanel: React.FC<LocalAgentPanelProps> = ({
  agentUrl,
  onChangeAgentUrl,
  isRecording,
}) => {
  const [activeTab, setActiveTab] = useState<ScriptTab>('bat');
  const [copied, setCopied] = useState(false);

  const scriptContent = useMemo(() => {
    if (activeTab === 'bat') return getBatchInstallerScript();
    if (activeTab === 'ps1') return getPowerShellInstallerScript();
    return getPythonAgentScript();
  }, [activeTab]);

  const activeFileName =
    activeTab === 'bat'
      ? 'FramePulse_Setup.bat'
      : activeTab === 'ps1'
      ? 'install_framepulse.ps1'
      : 'framepulse_agent.py';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(scriptContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div className="mt-4 min-w-0 space-y-4 rounded-md border border-slate-800/80 bg-[#0B0F17] p-4">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/70 pb-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
            <Terminal className="h-4 w-4 text-cyan-400 shrink-0" aria-hidden="true" />
            <span>Agente Autonomo Windows (.exe / Python) in Background</span>
          </div>
          <p className="text-xs text-slate-400">
            Legge gli FPS reali di qualsiasi gioco (RTSS Shared Memory, PresentMon ETW o timer Win32), li salva in automatico in{' '}
            <code className="font-mono text-slate-300">%USERPROFILE%\FramePulse\logs</code> e li trasmette in tempo reale a questa console su{' '}
            <code className="font-mono text-cyan-300">http://127.0.0.1:{LOCAL_AGENT_PORT}</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/FramePulse_Setup.bat"
            download="FramePulse_Setup.bat"
            className="inline-flex items-center gap-1.5 rounded-md bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 whitespace-nowrap transition-colors"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Scarica Installer Unico (.bat)</span>
          </a>
        </div>
      </div>

      {/* Download individual files + Endpoint config */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 flex flex-wrap items-center gap-2">
          <a
            href="/FramePulse_Setup.bat"
            download="FramePulse_Setup.bat"
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#0F141E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>FramePulse_Setup.bat</span>
          </a>
          <a
            href="/install_framepulse.ps1"
            download="install_framepulse.ps1"
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#0F141E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>install_framepulse.ps1</span>
          </a>
          <a
            href="/framepulse_agent.py"
            download="framepulse_agent.py"
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#0F141E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>framepulse_agent.py</span>
          </a>
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="local-agent-url"
            className="text-xs text-slate-400 whitespace-nowrap"
          >
            Endpoint:
          </label>
          <input
            id="local-agent-url"
            type="url"
            disabled={isRecording}
            value={agentUrl}
            onChange={(e) => onChangeAgentUrl(e.target.value)}
            className="w-full rounded border border-slate-800 bg-[#07090E] px-2.5 py-1.5 font-mono text-xs text-slate-200 focus:border-cyan-500 focus:outline-none disabled:opacity-60"
          />
        </div>
      </div>

      {/* Quick setup instructions */}
      <ol className="grid grid-cols-1 gap-2 text-xs text-slate-300 md:grid-cols-3">
        <li className="rounded border border-slate-800/80 bg-[#0F141E] px-3 py-2.5">
          <span className="font-semibold text-cyan-300">1. Scarica 1 solo file</span>
          <p className="mt-1 text-[11px] text-slate-400">
            Clicca <strong>Scarica Installer Unico (.bat)</strong>: contiene già l&apos;agente Python, l&apos;HUD Desktop e la console locale dentro <code className="font-mono text-slate-300">FramePulse_Setup.bat</code>.
          </p>
        </li>
        <li className="rounded border border-slate-800/80 bg-[#0F141E] px-3 py-2.5">
          <span className="font-semibold text-cyan-300">2. Crea .exe e Icona Desktop</span>
          <p className="mt-1 text-[11px] text-slate-400">
            Avvia <code className="font-mono text-slate-300">FramePulse_Setup.bat</code> e premi Invio: compila <code className="font-mono text-slate-300">FramePulse.exe</code> nella stessa cartella, crea l&apos;icona <strong>FramePulse</strong> sul Desktop e apre subito l&apos;HUD.
          </p>
        </li>
        <li className="rounded border border-slate-800/80 bg-[#0F141E] px-3 py-2.5">
          <span className="font-semibold text-cyan-300">3. HUD, Impostazioni o Background</span>
          <p className="mt-1 text-[11px] text-slate-400">
            Dall&apos;app puoi aprire <strong>Impostazioni</strong> (chiusura app su <code className="font-mono text-slate-300">[X]</code>, overlay, avvio Windows, filtro gioco) o vedere i grafici su <code className="font-mono text-slate-300">127.0.0.1:27182</code>.
          </p>
        </li>
      </ol>

      {/* Script Inspector & Copy */}
      <div className="min-w-0 overflow-hidden rounded border border-slate-800 bg-[#07090E]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
          <div role="tablist" aria-label="Anteprima script" className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'bat'}
              onClick={() => setActiveTab('bat')}
              className={`rounded px-2.5 py-1 font-mono text-[11px] transition-colors ${
                activeTab === 'bat'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              FramePulse_Setup.bat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ps1'}
              onClick={() => setActiveTab('ps1')}
              className={`rounded px-2.5 py-1 font-mono text-[11px] transition-colors ${
                activeTab === 'ps1'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              install_framepulse.ps1
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'py'}
              onClick={() => setActiveTab('py')}
              className={`rounded px-2.5 py-1 font-mono text-[11px] transition-colors ${
                activeTab === 'py'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              framepulse_agent.py
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded border border-slate-800 bg-[#0F141E] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span className="text-emerald-300">Copiato</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copia {activeFileName}</span>
              </>
            )}
          </button>
        </div>

        <pre className="max-h-48 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-slate-300">
          <code>{scriptContent}</code>
        </pre>
      </div>
    </div>
  );
};
