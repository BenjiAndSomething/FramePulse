import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';
import {
  downloadTextFile,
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
      ? 'install_framepulse.bat'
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

  const handleDownloadAll = () => {
    downloadTextFile('framepulse_agent.py', getPythonAgentScript());
    window.setTimeout(() => {
      downloadTextFile('install_framepulse.bat', getBatchInstallerScript());
    }, 150);
    window.setTimeout(() => {
      downloadTextFile('install_framepulse.ps1', getPowerShellInstallerScript());
    }, 300);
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
          <button
            type="button"
            onClick={handleDownloadAll}
            className="inline-flex items-center gap-1.5 rounded-md bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 whitespace-nowrap transition-colors"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Scarica Pacchetto Completo (3 file)</span>
          </button>
        </div>
      </div>

      {/* Download individual files + Endpoint config */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadTextFile('install_framepulse.bat', getBatchInstallerScript())
            }
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#0F141E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>install_framepulse.bat</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'install_framepulse.ps1',
                getPowerShellInstallerScript()
              )
            }
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#0F141E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>install_framepulse.ps1</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile('framepulse_agent.py', getPythonAgentScript())
            }
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#0F141E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>framepulse_agent.py</span>
          </button>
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
          <span className="font-semibold text-cyan-300">1. Scarica nella stessa cartella</span>
          <p className="mt-1 text-[11px] text-slate-400">
            Salva <code className="font-mono text-slate-300">framepulse_agent.py</code> insieme a <code className="font-mono text-slate-300">install_framepulse.bat</code> (o <code className="font-mono text-slate-300">.ps1</code>).
          </p>
        </li>
        <li className="rounded border border-slate-800/80 bg-[#0F141E] px-3 py-2.5">
          <span className="font-semibold text-cyan-300">2. Installa (.exe o Python)</span>
          <p className="mt-1 text-[11px] text-slate-400">
            Avvia <code className="font-mono text-slate-300">install_framepulse.bat</code>: compila <code className="font-mono text-slate-300">FramePulseAgent.exe</code> (opzionale), crea l&apos;avvio in background e abilita Startup.
          </p>
        </li>
        <li className="rounded border border-slate-800/80 bg-[#0F141E] px-3 py-2.5">
          <span className="font-semibold text-cyan-300">3. Connetti o Importa Log</span>
          <p className="mt-1 text-[11px] text-slate-400">
            Premi <strong>Inizia Cattura</strong> per vedere i grafici live mentre giochi, oppure importa i CSV salvati in <code className="font-mono text-slate-300">FramePulse\logs</code>.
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
              install_framepulse.bat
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
