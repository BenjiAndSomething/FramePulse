import React, { useEffect, useState } from 'react';
import { FolderOpen, Minimize2, Power, RotateCcw, Save, Sliders, X } from 'lucide-react';

export interface DesktopSettings {
  closeExitsApp: boolean;
  alwaysOnTop: boolean;
  autosaveOnExit: boolean;
  autosaveIntervalSec: number;
  autoOpenWebConsole: boolean;
  startWithWindows: boolean;
  monitorResources: boolean;
  targetProcess: string;
}

const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  closeExitsApp: true,
  alwaysOnTop: false,
  autosaveOnExit: true,
  autosaveIntervalSec: 60,
  autoOpenWebConsole: false,
  startWithWindows: false,
  monitorResources: true,
  targetProcess: '',
};

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  agentUrl: string;
  isDesktopApp: boolean;
  onOpenLocalAgent: () => void;
  monitorResources: boolean;
  onChangeMonitorResources: (enabled: boolean) => void;
  onResetCapture: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  agentUrl,
  isDesktopApp,
  onOpenLocalAgent,
  monitorResources,
  onChangeMonitorResources,
  onResetCapture,
}) => {
  const [settings, setSettings] = useState<DesktopSettings>({
    ...DEFAULT_DESKTOP_SETTINGS,
    monitorResources,
  });
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const baseUrl = (isDesktopApp ? window.location.origin : agentUrl).replace(/\/+$/, '');

  useEffect(() => {
    if (!isOpen) return;
    setFeedback(null);
    setErrorMsg(null);
    let cancelled = false;
    setLoading(true);
    fetch(`${baseUrl}/settings`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setConnected(true);
        const monRes = Boolean(data.monitorResources ?? true);
        onChangeMonitorResources(monRes);
        setSettings({
          closeExitsApp: Boolean(data.closeExitsApp ?? true),
          alwaysOnTop: Boolean(data.alwaysOnTop ?? false),
          autosaveOnExit: Boolean(data.autosaveOnExit ?? true),
          autosaveIntervalSec: Number(data.autosaveIntervalSec ?? 60),
          autoOpenWebConsole: Boolean(data.autoOpenWebConsole ?? false),
          startWithWindows: Boolean(data.startWithWindows ?? false),
          monitorResources: monRes,
          targetProcess: String(data.targetProcess ?? ''),
        });
      })
      .catch(() => {
        if (cancelled) return;
        setConnected(false);
        setSettings((s) => ({ ...s, monitorResources }));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, baseUrl, monitorResources, onChangeMonitorResources]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    onChangeMonitorResources(settings.monitorResources);
    try {
      const res = await fetch(`${baseUrl}/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setConnected(true);
      setFeedback('Impostazioni salvate e applicate.');
    } catch {
      setErrorMsg('Preferenza locale aggiornata. Per salvare tutte le opzioni desktop avvia FramePulse.exe sul PC.');
    }
  };

  const handleHideToTray = async () => {
    try {
      await fetch(`${baseUrl}/hide`, { method: 'POST' });
    } catch {
      // ignore
    }
  };

  const handleOpenLogs = async () => {
    try {
      await fetch(`${baseUrl}/open-logs`, { method: 'POST' });
    } catch {
      // ignore
    }
  };

  const handleResetMonitoring = () => {
    setErrorMsg(null);
    onResetCapture();
    setFeedback('Monitoraggio azzerato: contatori FPS e risorse riportati a zero.');
  };

  const handleQuitApp = async () => {
    try {
      await fetch(`${baseUrl}/stop`, { method: 'POST' });
      setFeedback('App terminata correttamente.');
    } catch {
      setErrorMsg('Impossibile contattare l’agente locale.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-3xl rounded-lg border border-slate-800 bg-[#0B0F17] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Sliders className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <h2 id="settings-modal-title" className="text-base font-semibold text-slate-100">
              Impostazioni FramePulse Desktop
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi impostazioni"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-5">
          {!loading && !connected && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
              <span>Agente locale non rilevato su {baseUrl}. Avvia FramePulse.exe sul PC per sincronizzare queste opzioni.</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenLocalAgent();
                }}
                className="font-semibold text-cyan-300 underline"
              >
                Scarica / Configura
              </button>
            </div>
          )}

          <div className="space-y-2.5 text-xs text-slate-200">
            <label className="flex items-start gap-2.5 rounded border border-slate-800/80 bg-[#07090E] p-3 cursor-pointer hover:border-slate-700">
              <input
                type="checkbox"
                checked={settings.closeExitsApp}
                onChange={(e) => setSettings((s) => ({ ...s, closeExitsApp: e.target.checked }))}
                className="mt-0.5 accent-cyan-400"
              />
              <div>
                <div className="font-semibold text-slate-100">Termina completamente l&apos;app alla chiusura finestra (X)</div>
                <div className="text-[11px] text-slate-400">
                  Se disattivato, chiudendo la finestra l&apos;app continua a registrare nelle Icone Nascoste (System Tray).
                </div>
              </div>
            </label>

            <label className="flex items-start gap-2.5 rounded border border-slate-800/80 bg-[#07090E] p-3 cursor-pointer hover:border-slate-700">
              <input
                type="checkbox"
                checked={settings.alwaysOnTop}
                onChange={(e) => setSettings((s) => ({ ...s, alwaysOnTop: e.target.checked }))}
                className="mt-0.5 accent-cyan-400"
              />
              <div>
                <div className="font-semibold text-slate-100">Mantieni finestra sempre in primo piano (Overlay)</div>
                <div className="text-[11px] text-slate-400">
                  Utile in modalità finestra o Vista Leggera per vedere gli FPS sopra il gioco.
                </div>
              </div>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex items-center gap-2.5 rounded border border-slate-800/80 bg-[#07090E] p-3 cursor-pointer hover:border-slate-700">
                <input
                  type="checkbox"
                  checked={settings.autosaveOnExit}
                  onChange={(e) => setSettings((s) => ({ ...s, autosaveOnExit: e.target.checked }))}
                  className="accent-cyan-400"
                />
                <span>Salva CSV alla chiusura</span>
              </label>

              <label className="flex items-center gap-2.5 rounded border border-slate-800/80 bg-[#07090E] p-3 cursor-pointer hover:border-slate-700">
                <input
                  type="checkbox"
                  checked={settings.autosaveIntervalSec > 0}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, autosaveIntervalSec: e.target.checked ? 60 : 0 }))
                  }
                  className="accent-cyan-400"
                />
                <span>Autosalvataggio ogni 60s</span>
              </label>

              <label className="flex items-start gap-2.5 rounded border border-slate-800/80 bg-[#07090E] p-3 cursor-pointer hover:border-slate-700 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={settings.monitorResources}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setSettings((s) => ({ ...s, monitorResources: checked }));
                    onChangeMonitorResources(checked);
                  }}
                  className="mt-0.5 accent-cyan-400"
                />
                <div>
                  <div className="font-semibold text-slate-100">
                    Monitora risorse PC (CPU, RAM, GPU): gioco vs totale sistema
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Confronta quanta CPU, memoria RAM e VRAM sta usando il gioco rispetto al consumo complessivo del computer.
                  </div>
                </div>
              </label>

              <label className="flex items-center gap-2.5 rounded border border-slate-800/80 bg-[#07090E] p-3 cursor-pointer hover:border-slate-700 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={settings.startWithWindows}
                  onChange={(e) => setSettings((s) => ({ ...s, startWithWindows: e.target.checked }))}
                  className="accent-cyan-400"
                />
                <span>Avvia silenziosamente nelle Icone Nascoste all&apos;accensione di Windows</span>
              </label>
            </div>
          </div>

          <div>
            <label htmlFor="desktop-target-proc" className="block text-xs font-medium text-slate-300 mb-1.5">
              Filtra gioco / processo specifico (es. cs2.exe — vuoto = monitora tutti)
            </label>
            <input
              id="desktop-target-proc"
              type="text"
              value={settings.targetProcess}
              onChange={(e) => setSettings((s) => ({ ...s, targetProcess: e.target.value }))}
              placeholder="es. Cyberpunk2077.exe"
              className="w-full rounded border border-slate-800 bg-[#07090E] px-3 py-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          {feedback && (
            <div className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {feedback}
            </div>
          )}
          {errorMsg && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleResetMonitoring}
                className="inline-flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-300 hover:bg-amber-500/20 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Azzera Monitoraggio</span>
              </button>
              <button
                type="button"
                disabled={!connected}
                onClick={handleOpenLogs}
                className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#07090E] px-2.5 py-1.5 text-xs text-slate-300 hover:text-white disabled:opacity-40 whitespace-nowrap"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cartella Log</span>
              </button>
              <button
                type="button"
                disabled={!connected}
                onClick={handleHideToTray}
                className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#07090E] px-2.5 py-1.5 text-xs text-slate-300 hover:text-white disabled:opacity-40 whitespace-nowrap"
              >
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Icone Nascoste</span>
              </button>
              <button
                type="button"
                disabled={!connected}
                onClick={handleQuitApp}
                className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20 disabled:opacity-40 whitespace-nowrap"
              >
                <Power className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Termina App</span>
              </button>
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-md bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Salva Impostazioni</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
