import React, { useMemo } from 'react';
import type { FrameSample, SessionStats } from '../types/telemetry';
import { buildHistogram, downsampleTimeSeries } from '../utils/metrics';

interface DistributionChartsProps {
  samples: FrameSample[];
  stats: SessionStats;
}

const TIER_COLORS: Record<string, string> = {
  critical: 'bg-rose-500',
  low: 'bg-amber-500',
  playable: 'bg-yellow-400',
  smooth: 'bg-emerald-400',
  high: 'bg-cyan-400',
  competitive: 'bg-sky-400',
};

export const DistributionCharts: React.FC<DistributionChartsProps> = ({
  samples,
  stats,
}) => {
  const buckets = useMemo(() => buildHistogram(samples), [samples]);
  const maxPct = useMemo(
    () => Math.max(10, ...buckets.map((b) => b.timePercent)),
    [buckets]
  );

  // Compute frame-to-frame delta spikes for frame pacing analysis
  const deltaSeries = useMemo(() => {
    const reduced = downsampleTimeSeries(samples, 180);
    if (reduced.length < 2) return [];
    const out: Array<{ t: number; deltaMs: number }> = [];
    for (let i = 1; i < reduced.length; i++) {
      out.push({
        t: reduced[i].t,
        deltaMs: Math.abs(reduced[i].ft - reduced[i - 1].ft),
      });
    }
    return out;
  }, [samples]);

  const maxDelta = useMemo(
    () => Math.max(8, ...deltaSeries.map((d) => d.deltaMs)),
    [deltaSeries]
  );

  const percentiles = [
    { label: 'Minimo (P0)', ms: stats.minFrameTimeMs, fps: stats.maxFps },
    { label: 'Mediana (P50)', ms: stats.p50FrameTimeMs, fps: stats.medianFps },
    { label: 'P95 (5% più lenti)', ms: stats.p95FrameTimeMs, fps: stats.p95FrameTimeMs > 0 ? 1000 / stats.p95FrameTimeMs : 0 },
    { label: 'P99 (1% più lenti)', ms: stats.p99FrameTimeMs, fps: stats.p99FrameTimeMs > 0 ? 1000 / stats.p99FrameTimeMs : 0 },
    { label: 'P99.9 (Picchi)', ms: stats.p999FrameTimeMs, fps: stats.p999FrameTimeMs > 0 ? 1000 / stats.p999FrameTimeMs : 0 },
  ];

  return (
    <section
      aria-label="Analisi distribuzione FPS e varianza frame time"
      className="grid grid-cols-1 gap-4 lg:grid-cols-2"
    >
      {/* Panel 1: FPS Tier Distribution Histogram */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0F141E] p-5">
        <div className="flex items-baseline justify-between gap-4 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Distribuzione FPS per Fascia
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Percentuale del tempo di sessione trascorsa in ogni intervallo
            </p>
          </div>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            {stats.totalFrames.toLocaleString('it-IT')} frame
          </span>
        </div>

        <div className="space-y-3">
          {buckets.map((bucket) => {
            const barWidth = (bucket.timePercent / maxPct) * 100;
            return (
              <div key={bucket.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-medium text-slate-200">
                    {bucket.label}
                  </span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    <strong className="text-slate-100">
                      {bucket.timePercent.toFixed(1)}%
                    </strong>
                    <span className="mx-1.5 text-slate-600">·</span>
                    {bucket.frameCount.toLocaleString('it-IT')} frame
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-sm bg-[#07090E] border border-slate-800/80">
                  <div
                    className={`h-full transition-all duration-200 ${TIER_COLORS[bucket.tier]}`}
                    style={{ width: `${Math.max(bucket.frameCount > 0 ? 1.5 : 0, barWidth)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Panel 2: Percentile Breakdown + Frame Pacing Delta Sparkbars */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0F141E] p-5 flex flex-col justify-between gap-5">
        <div>
          <div className="flex items-baseline justify-between gap-4 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Percentili Frame Time &amp; Frame Pacing
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Deviazione standard: <span className="font-mono text-slate-200 tabular-nums">{stats.stdDevMs.toFixed(2)} ms</span>
              </p>
            </div>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              Stutter: {stats.stutterCount}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="pb-2 font-medium">Percentile</th>
                  <th className="pb-2 font-medium text-right">Frame Time</th>
                  <th className="pb-2 font-medium text-right">FPS Equivalenti</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                {percentiles.map((row) => (
                  <tr key={row.label} className="hover:bg-slate-800/25">
                    <td className="py-2 font-sans text-slate-200">{row.label}</td>
                    <td className="py-2 text-right text-amber-300">
                      {row.ms.toFixed(2)} ms
                    </td>
                    <td className="py-2 text-right text-cyan-300">
                      {row.fps.toFixed(1)} FPS
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Consecutive Frame Delta SVG visualization */}
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
            <span>Varianza consecutiva frame-to-frame (Δ ms)</span>
            <span className="font-mono tabular-nums">Picco Δ {maxDelta.toFixed(1)} ms</span>
          </div>
          <div className="h-20 w-full rounded border border-slate-800/80 bg-[#0B0F17] p-1.5">
            {deltaSeries.length > 0 ? (
              <svg
                viewBox={`0 0 ${deltaSeries.length} 100`}
                preserveAspectRatio="none"
                className="h-full w-full"
                aria-label="Grafico varianza frame time"
              >
                {deltaSeries.map((pt, idx) => {
                  const h = Math.min(100, Math.max(2, (pt.deltaMs / maxDelta) * 100));
                  const isSpike = pt.deltaMs > 12;
                  return (
                    <rect
                      key={idx}
                      x={idx}
                      y={100 - h}
                      width={0.85}
                      height={h}
                      fill={isSpike ? '#F43F5E' : '#38BDF8'}
                      opacity={isSpike ? 0.9 : 0.65}
                    />
                  );
                })}
              </svg>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                Nessun dato di varianza disponibile
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
