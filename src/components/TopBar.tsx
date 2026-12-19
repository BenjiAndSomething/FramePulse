import React from 'react';
import { Play, Square } from 'lucide-react';

export type AppView = 'dashboard' | 'capture' | 'compare';

interface TopBarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  isRecording: boolean;
  onToggleRecording: () => void;
  compactMode: boolean;
  onToggleCompactMode: () => void;
  onOpenImport: () => void;
  onOpenSettings: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeView,
  onSelectView,
  isRecording,
  onToggleRecording,
  compactMode,
  onToggleCompactMode,
  onOpenImport,
  onOpenSettings,
}) => {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-4 md:gap-8 border-b border-slate-800/90 bg-[#07090E]/95 px-4 md:px-6 py-3.5 backdrop-blur-sm">
      {/* Zone 1: Single-element brand wordmark */}
      <a
        href="#top"
        onClick={(e) => {
          e.preventDefault();
          onSelectView('dashboard');
        }}
        className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded"
      >
        FramePulse
      </a>

      {/* Zone 2: Concise single-line navigation links */}
      <nav
        aria-label="Navigazione principale"
        className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium"
      >
        <button
          type="button"
          onClick={() => onSelectView('dashboard')}
          className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
            activeView === 'dashboard' && !compactMode
              ? 'border-cyan-400 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Panoramica
        </button>
        <button
          type="button"
          onClick={() => onSelectView('capture')}
          className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
            activeView === 'capture' && !compactMode
              ? 'border-cyan-400 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Cattura Live
        </button>
        <button
          type="button"
          onClick={() => onSelectView('compare')}
          className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
            activeView === 'compare' && !compactMode
              ? 'border-cyan-400 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Confronta
        </button>
        <button
          type="button"
          onClick={onOpenImport}
          className="whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent text-slate-400 hover:text-slate-200 transition-colors"
        >
          Importa Log
        </button>
        <button
          type="button"
          onClick={onToggleCompactMode}
          className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
            compactMode
              ? 'border-cyan-400 text-cyan-300'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Vista Leggera
        </button>
        <button
          type="button"
          onClick={onOpenSettings}
          className="whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent text-slate-400 hover:text-slate-200 transition-colors"
        >
          Impostazioni
        </button>
      </nav>

      {/* Zone 3: Single primary action button */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onToggleRecording}
          className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold tracking-wide whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
            isRecording
              ? 'bg-rose-600 text-white hover:bg-rose-500'
              : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
          }`}
        >
          {isRecording ? (
            <>
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>Termina e Salva</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>Avvia Monitoraggio</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
