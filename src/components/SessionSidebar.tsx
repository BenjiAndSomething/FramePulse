import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Download, Plus, Terminal, Trash2, Upload } from 'lucide-react';
import type { GameSession } from '../types/telemetry';
import { formatDuration } from '../utils/metrics';

interface SessionSidebarProps {
  sessions: GameSession[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onExportCsv: (session: GameSession) => void;
  onOpenImport: () => void;
  onStartLive: () => void;
  onOpenLocalAgent: () => void;
  isDesktopApp?: boolean;
  onOpenSettings?: () => void;
  onHideToTray?: () => void;
  isRecording: boolean;
}

const SOURCE_LABELS: Record<GameSession['source'], string> = {
  'live-raf': 'Cattura Live',
  'screen-capture': 'Cattura Schermo',
  'local-agent': 'Agente Locale',
  'imported-csv': 'Log Importato',
  'demo-preset': 'Benchmark Demo',
};

export const SessionSidebar: React.FC<SessionSidebarProps> = ({
  sessions,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  onExportCsv,
  onOpenImport,
  onStartLive,
  onOpenLocalAgent,
  isDesktopApp = false,
  onOpenSettings,
  onHideToTray,
  isRecording,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <aside
      aria-label="Sessioni registrate"
      className="w-full lg:w-[290px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800/90 bg-[#0B0F17] flex flex-col"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3.5">
        <div className="flex items-center gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Sessioni</h2>
            <p className="text-[11px] text-slate-400 font-mono tabular-nums">
              {sessions.length} {sessions.length === 1 ? 'sessione salvata' : 'sessioni salvate'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen((o) => !o)}
            aria-expanded={mobileOpen}
            className="inline-flex lg:hidden items-center gap-1 rounded border border-slate-800 bg-[#0F141E] px-2 py-1 text-[11px] text-slate-300"
          >
            <span>{mobileOpen ? 'Nascondi' : 'Elenco'}</span>
            {mobileOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenImport}
            aria-label="Importa log CSV o JSON"
            title="Importa log CSV o JSON"
            className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-800 bg-[#0F141E] text-slate-300 hover:border-slate-700 hover:text-white transition-colors"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onStartLive}
            disabled={isRecording}
            aria-label="Nuova cattura live"
            title="Nuova cattura live"
            className="inline-flex h-8 w-8 items-center justify-center rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-40 transition-colors"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        className={`${
          mobileOpen ? 'block' : 'hidden'
        } lg:block flex-1 overflow-y-auto divide-y divide-slate-800/60 max-h-[300px] lg:max-h-[calc(100vh-140px)]`}
      >
        {sessions.length === 0 ? (
          <div className="p-5 text-center">
            <p className="text-xs text-slate-400">
              Nessuna sessione salvata. Avvia un monitoraggio o importa un file CSV.
            </p>
          </div>
        ) : (
          sessions.map((session) => {
            const isSelected = session.id === activeSessionId;
            return (
              <div
                key={session.id}
                className={`group px-4 py-3 transition-colors ${
                  isSelected
                    ? 'bg-cyan-500/[0.07]'
                    : 'hover:bg-slate-800/30'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectSession(session.id)}
                    className="flex-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 rounded"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-sm font-semibold truncate ${
                          isSelected ? 'text-cyan-300' : 'text-slate-100'
                        }`}
                      >
                        {session.gameTitle}
                      </span>
                      <span className="font-mono text-xs font-semibold text-cyan-400 tabular-nums shrink-0">
                        {session.stats.avgFps.toFixed(0)} FPS
                      </span>
                    </div>

                    <div className="mt-1 text-[11px] text-slate-400 truncate">
                      {session.presetLabel}
                      <span className="mx-1.5 text-slate-600">·</span>
                      {session.resolution}
                    </div>

                    <div className="mt-1.5 flex items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
                      <span>Min {session.stats.minFps.toFixed(0)}</span>
                      <span className="text-slate-600">/</span>
                      <span>Max {session.stats.maxFps.toFixed(0)}</span>
                      <span className="text-slate-600">·</span>
                      <span>{formatDuration(session.stats.durationSec)}</span>
                    </div>

                    <div className="mt-1 text-[10px] text-slate-500">
                      {SOURCE_LABELS[session.source]}
                    </div>
                  </button>

                  <div className="flex flex-col gap-1 shrink-0 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onExportCsv(session)}
                      aria-label={`Esporta CSV di ${session.gameTitle}`}
                      title="Esporta CSV"
                      className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200 transition-colors"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSession(session.id)}
                      aria-label={`Elimina sessione ${session.gameTitle}`}
                      title="Elimina sessione"
                      className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-slate-800/80 bg-[#07090E]/70 p-4 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <Terminal className="h-3.5 w-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
          <span>{isDesktopApp ? 'App Desktop Autonoma' : 'Agente PC (.exe / Python)'}</span>
        </div>
        {isDesktopApp ? (
          <>
            <p className="text-[11px] leading-snug text-slate-400">
              Agente locale attivo in tempo reale. Puoi configurare chiusura, avvio Windows e tray.
            </p>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-cyan-500/15 border border-cyan-500/40 px-3 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/25 transition-colors whitespace-nowrap"
              >
                <span>Impostazioni App</span>
              </button>
              <button
                type="button"
                onClick={onHideToTray}
                className="text-[11px] text-slate-400 hover:text-slate-200 text-center py-0.5 transition-colors"
              >
                Riduci nelle Icone Nascoste
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[11px] leading-snug text-slate-400">
              Compila FramePulse.exe, crea l&apos;icona sul Desktop e apre l&apos;app completa offline.
            </p>
            <div className="flex flex-col gap-1.5">
              <a
                href="/FramePulse_Setup.bat"
                download="FramePulse_Setup.bat"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-cyan-500/15 border border-cyan-500/40 px-3 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/25 transition-colors whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Scarica FramePulse_Setup.bat</span>
              </a>
              <button
                type="button"
                onClick={onOpenLocalAgent}
                className="text-[11px] text-slate-400 hover:text-slate-200 text-center py-0.5 transition-colors"
              >
                Apri istruzioni e connessione live
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
