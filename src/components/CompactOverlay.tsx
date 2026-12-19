import React from 'react';
import { Maximize2, Play, RotateCcw, Square } from 'lucide-react';
import type { FrameSample, SessionStats } from '../types/telemetry';

interface CompactOverlayProps {
  gameTitle: string;
  stats: SessionStats;
  samples: FrameSample[];
  isRecording: boolean;
  liveFps: number;
  onToggleRecording: () => void;
  onResetCapture: () => void;
  onExitCompact: () => void;
}

export const CompactOverlay: React.FC<CompactOverlayProps> = ({
  gameTitle,
  stats,
  samples,
  isRecording,
  liveFps,
  onToggleRecording,
  onResetCapture,
  onExitCompact,
}) => {
  const tail = samples.slice(-90);
  const maxFps = Math.max(60, ...tail.map((s) => s.fps));
  const points =
    tail.length > 1
      ? tail
          .map((s, i) => {
            const x = (i / (tail.length - 1)) * 200;
            const y = 38 - Math.min(36, Math.max(2, (s.fps / maxFps) * 34));
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : '0,20 200,20';

  return (
    <section
      aria-label="Monitor ultra leggero compatto"
      className="mx-auto mt-10 max-w-2xl rounded-lg border border-slate-800 bg-[#0F141E] p-5"
    >
      <div className="flex items-center justify-between gap-4 border-b border-slate-800/80 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-semibold text-slate-100">{gameTitle}</h1>
            {isRecording && (
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                Live
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            Modalità ultra-leggera a minimo consumo CPU e GPU
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleRecording}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
              isRecording
                ? 'bg-rose-600 text-white hover:bg-rose-500'
                : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>Stop</span>
              </>
            ) : (
              <>
                <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>Avvia</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onResetCapture}
            aria-label="Azzera monitoraggio"
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#07090E] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-amber-500/50 hover:text-amber-300 whitespace-nowrap"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Azzera</span>
          </button>

          <button
            type="button"
            onClick={onExitCompact}
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-[#07090E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Analisi Completa</span>
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-5 gap-3 font-mono tabular-nums">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-400">
            {isRecording ? 'Live' : 'Avg'}
          </div>
          <div className="mt-0.5 text-2xl font-bold text-cyan-400">
            {(isRecording ? liveFps : stats.avgFps).toFixed(0)}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Min</div>
          <div className="mt-0.5 text-xl font-semibold text-amber-400">
            {stats.minFps.toFixed(0)}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Max</div>
          <div className="mt-0.5 text-xl font-semibold text-emerald-400">
            {stats.maxFps.toFixed(0)}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Avg</div>
          <div className="mt-0.5 text-xl font-semibold text-slate-100">
            {stats.avgFps.toFixed(0)}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-slate-400">1% Low</div>
          <div className="mt-0.5 text-xl font-semibold text-slate-200">
            {stats.onePercentLow.toFixed(0)}
          </div>
        </div>
      </div>

      <div className="mt-4 rounded border border-slate-800/80 bg-[#07090E] px-2 py-1.5">
        <svg viewBox="0 0 200 40" className="h-10 w-full" aria-label="Sparkline FPS compatta">
          <polyline
            fill="none"
            stroke="#06B6D4"
            strokeWidth="1.75"
            points={points}
          />
        </svg>
      </div>
    </section>
  );
};
