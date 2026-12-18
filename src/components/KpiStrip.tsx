import React from 'react';
import type { SessionStats } from '../types/telemetry';

interface KpiStripProps {
  stats: SessionStats;
  isLive?: boolean;
  liveFps?: number;
}

export const KpiStrip: React.FC<KpiStripProps> = ({
  stats,
  isLive = false,
  liveFps = 0,
}) => {
  const cards = [
    {
      label: isLive ? 'FPS Attuali' : 'Media Sessione',
      sublabel: isLive ? `Avg ${stats.avgFps.toFixed(1)}` : 'Media ponderata',
      value: isLive ? liveFps.toFixed(1) : stats.avgFps.toFixed(1),
      unit: 'FPS',
      tone: 'text-cyan-400',
    },
    {
      label: 'Minimo Assoluto',
      sublabel: `Picco ${stats.maxFrameTimeMs.toFixed(1)} ms`,
      value: stats.minFps.toFixed(1),
      unit: 'FPS',
      tone: stats.minFps < 30 ? 'text-rose-400' : 'text-amber-400',
    },
    {
      label: 'Massimo',
      sublabel: `Min ${stats.minFrameTimeMs.toFixed(1)} ms`,
      value: stats.maxFps.toFixed(1),
      unit: 'FPS',
      tone: 'text-emerald-400',
    },
    {
      label: '1% Low',
      sublabel: 'Frame lenti 1%',
      value: stats.onePercentLow.toFixed(1),
      unit: 'FPS',
      tone: stats.onePercentLow < 45 ? 'text-amber-400' : 'text-slate-100',
    },
    {
      label: '0.1% Low',
      sublabel: 'Picchi estremi 0.1%',
      value: stats.zeroOnePercentLow.toFixed(1),
      unit: 'FPS',
      tone: stats.zeroOnePercentLow < 30 ? 'text-rose-400' : 'text-slate-200',
    },
    {
      label: 'Frame Time Medio',
      sublabel: `${stats.stutterCount} stutter (${stats.stutterPercent.toFixed(1)}%)`,
      value: stats.avgFrameTimeMs.toFixed(2),
      unit: 'ms',
      tone: 'text-slate-100',
    },
  ];

  return (
    <section
      aria-label="Metriche principali della sessione"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6"
    >
      {cards.map((card) => (
        <div
          key={card.label}
          className="rounded-lg border border-slate-800/90 bg-[#0F141E] px-4 py-3.5"
        >
          <div className="text-[11px] font-medium tracking-wider text-slate-400 uppercase">
            {card.label}
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span
              className={`font-mono text-2xl font-bold tracking-tight tabular-nums ${card.tone}`}
            >
              {card.value}
            </span>
            <span className="font-mono text-[11px] uppercase text-slate-500">
              {card.unit}
            </span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums truncate">
            {card.sublabel}
          </div>
        </div>
      ))}
    </section>
  );
};
