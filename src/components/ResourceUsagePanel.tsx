import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Cpu } from 'lucide-react';
import type { ResourceSample, ResourceUsageSummary } from '../types/telemetry';

interface ResourceUsagePanelProps {
  resources: ResourceUsageSummary;
  isLive?: boolean;
}

type TimelineMetric = 'cpu' | 'ram' | 'both';

function formatMemoryMb(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return '0 MB';
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${Math.round(mb)} MB`;
}

export const ResourceUsagePanel: React.FC<ResourceUsagePanelProps> = ({
  resources,
  isLive = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [metricView, setMetricView] = useState<TimelineMetric>('both');
  const [hoverPoint, setHoverPoint] = useState<{
    x: number;
    y: number;
    sample: ResourceSample;
  } | null>(null);

  const history = useMemo(() => resources.history || [], [resources.history]);

  // CPU breakdown (0..100 scale of whole PC)
  const gameCpuPct = Math.max(0, Math.min(100, resources.processCpuPct));
  const totalCpuPct = Math.max(gameCpuPct, Math.min(100, resources.totalCpuPct));
  const otherCpuPct = Math.max(0, totalCpuPct - gameCpuPct);
  const cpuShareOfActive =
    totalCpuPct > 0.2 ? Math.min(100, Math.round((gameCpuPct / totalCpuPct) * 100)) : 0;

  // RAM breakdown (0..totalRamMb scale)
  const totalRamMb = Math.max(1, resources.totalRamMb);
  const gameRamMb = Math.max(0, Math.min(totalRamMb, resources.processRamMb));
  const totalRamUsedMb = Math.max(gameRamMb, Math.min(totalRamMb, resources.totalRamUsedMb));
  const otherRamMb = Math.max(0, totalRamUsedMb - gameRamMb);
  const gameRamPctOfTotal = (gameRamMb / totalRamMb) * 100;
  const otherRamPctOfTotal = (otherRamMb / totalRamMb) * 100;
  const totalRamPct = (totalRamUsedMb / totalRamMb) * 100;
  const ramShareOfUsed =
    totalRamUsedMb > 1 ? Math.min(100, Math.round((gameRamMb / totalRamUsedMb) * 100)) : 0;

  // Optional GPU / VRAM breakdown
  const hasGpuPct =
    typeof resources.totalGpuPct === 'number' && Number.isFinite(resources.totalGpuPct);
  const gameGpuPct = Math.max(0, Math.min(100, resources.processGpuPct ?? 0));
  const totalGpuPct = Math.max(gameGpuPct, Math.min(100, resources.totalGpuPct ?? 0));
  const otherGpuPct = Math.max(0, totalGpuPct - gameGpuPct);
  const gpuShareOfUsed =
    totalGpuPct > 0.5 ? Math.min(100, Math.round((gameGpuPct / totalGpuPct) * 100)) : 0;

  const hasVram =
    typeof resources.totalVramMb === 'number' &&
    resources.totalVramMb > 0 &&
    typeof resources.processVramMb === 'number';
  const totalVramMb = Math.max(1, resources.totalVramMb ?? 1);
  const gameVramMb = Math.max(0, Math.min(totalVramMb, resources.processVramMb ?? 0));
  const totalVramUsedMb = Math.max(
    gameVramMb,
    Math.min(totalVramMb, resources.totalVramUsedMb ?? gameVramMb)
  );
  const otherVramMb = Math.max(0, totalVramUsedMb - gameVramMb);
  const gameVramPct = (gameVramMb / totalVramMb) * 100;
  const otherVramPct = (otherVramMb / totalVramMb) * 100;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || history.length < 2) return;

    const render = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(280, Math.floor(rect.width));
      const height = 190;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      ctx.fillStyle = '#0B0F17';
      ctx.fillRect(0, 0, width, height);

      const padLeft = 44;
      const padRight = 16;
      const padTop = 14;
      const padBottom = 26;
      const plotW = Math.max(40, width - padLeft - padRight);
      const plotH = Math.max(40, height - padTop - padBottom);

      const minT = history[0].t;
      const maxT = Math.max(minT + 0.5, history[history.length - 1].t);

      const xForT = (t: number) => padLeft + ((t - minT) / (maxT - minT)) * plotW;
      const yForPct = (pct: number) =>
        padTop + plotH - Math.min(1, Math.max(0, pct / 100)) * plotH;

      // Grid lines (0%, 25%, 50%, 75%, 100%)
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
      ctx.lineWidth = 1;
      ctx.fillStyle = '#64748B';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      for (const pct of [0, 25, 50, 75, 100]) {
        const y = yForPct(pct);
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();
        ctx.fillText(`${pct}%`, padLeft - 6, y);
      }

      // X-axis time ticks
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const showDecimal = maxT - minT < 10;
      for (let i = 0; i <= 4; i++) {
        const t = minT + ((maxT - minT) * i) / 4;
        ctx.fillText(
          `${showDecimal ? t.toFixed(1) : Math.round(t)}s`,
          xForT(t),
          padTop + plotH + 7
        );
      }

      const drawSeries = (
        getValue: (s: ResourceSample) => number,
        stroke: string,
        fill?: string,
        dashed?: boolean
      ) => {
        ctx.save();
        if (dashed) {
          ctx.setLineDash([4, 3]);
        }
        ctx.strokeStyle = stroke;
        ctx.lineWidth = dashed ? 1.5 : 2;
        ctx.beginPath();
        for (let i = 0; i < history.length; i++) {
          const x = xForT(history[i].t);
          const y = yForPct(getValue(history[i]));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        if (fill) {
          ctx.setLineDash([]);
          ctx.lineTo(xForT(history[history.length - 1].t), padTop + plotH);
          ctx.lineTo(xForT(history[0].t), padTop + plotH);
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
        }
        ctx.restore();
      };

      if (metricView === 'cpu' || metricView === 'both') {
        drawSeries((s) => s.totalCpuPct, '#94A3B8', 'rgba(148, 163, 184, 0.08)', true);
        drawSeries((s) => s.processCpuPct, '#22D3EE', 'rgba(34, 211, 238, 0.14)', false);
      }

      if (metricView === 'ram' || metricView === 'both') {
        drawSeries(
          (s) => (s.totalRamMb > 0 ? (s.totalRamUsedMb / s.totalRamMb) * 100 : 0),
          '#F59E0B',
          undefined,
          true
        );
        drawSeries(
          (s) => (s.totalRamMb > 0 ? (s.processRamMb / s.totalRamMb) * 100 : 0),
          '#34D399',
          metricView === 'ram' ? 'rgba(52, 211, 153, 0.14)' : undefined,
          false
        );
      }
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(container);
    return () => ro.disconnect();
  }, [history, metricView]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || history.length < 2) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const padLeft = 44;
    const padRight = 16;
    const plotW = Math.max(40, rect.width - padLeft - padRight);
    const ratio = Math.min(1, Math.max(0, (mx - padLeft) / plotW));
    const idx = Math.min(history.length - 1, Math.round(ratio * (history.length - 1)));
    setHoverPoint({ x: mx, y: my, sample: history[idx] });
  };

  return (
    <section
      aria-label="Confronto risorse gioco rispetto al totale PC"
      data-testid="resource-usage-panel"
      className="rounded-lg border border-slate-800/90 bg-[#0F141E] p-5 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-cyan-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-100">
              Risorse Computer: Gioco / App vs Totale PC
            </h2>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-mono text-slate-200">{resources.processName || 'Processo attivo'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {resources.processPidCount} {resources.processPidCount === 1 ? 'processo' : 'processi'}
            </span>
            {resources.collectorSource && (
              <>
                <span aria-hidden="true">·</span>
                <span>{resources.collectorSource}</span>
              </>
            )}
            {isLive && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-400">Aggiornamento ogni 1s</span>
              </>
            )}
          </div>
        </div>

        {/* Legend + Timeline Filter */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-3 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-cyan-400" aria-hidden="true" />
              Gioco / App
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-slate-500" aria-hidden="true" />
              Altro sul PC
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm border border-slate-700 bg-[#07090E]" aria-hidden="true" />
              Libero
            </span>
          </div>
        </div>
      </div>

      {/* Stacked Comparison Bars */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* CPU Comparison */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200">
              Utilizzo CPU (Processore)
            </span>
            <span className="font-mono text-xs text-cyan-300 tabular-nums">
              Gioco {gameCpuPct.toFixed(1)}% / Totale PC {totalCpuPct.toFixed(1)}%
            </span>
          </div>

          <div
            className="h-4 w-full overflow-hidden rounded border border-slate-800 bg-[#07090E] flex"
            role="img"
            aria-label={`CPU usata dal gioco ${gameCpuPct.toFixed(1)}% su ${totalCpuPct.toFixed(1)}% totale PC`}
          >
            <div
              style={{ width: `${gameCpuPct}%` }}
              className="h-full bg-cyan-400 transition-[width] duration-200"
              title={`Gioco: ${gameCpuPct.toFixed(1)}%`}
            />
            <div
              style={{ width: `${otherCpuPct}%` }}
              className="h-full bg-slate-500/80 transition-[width] duration-200"
              title={`Altro sul PC: ${otherCpuPct.toFixed(1)}%`}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
            <span>
              Gioco <strong className="text-cyan-300">{gameCpuPct.toFixed(1)}%</strong> · Altro{' '}
              <span className="text-slate-300">{otherCpuPct.toFixed(1)}%</span> · Media{' '}
              <span className="text-slate-300">{resources.avgProcessCpuPct.toFixed(1)}%</span> · Picco{' '}
              <span className="text-slate-300">{resources.peakProcessCpuPct.toFixed(1)}%</span>
            </span>
            <span className="text-slate-200">
              Quota sul carico totale: <strong>{cpuShareOfActive}%</strong>
            </span>
          </div>
        </div>

        {/* RAM Comparison */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200">
              Memoria RAM (Sistema {formatMemoryMb(totalRamMb)})
            </span>
            <span className="font-mono text-xs text-emerald-300 tabular-nums">
              Gioco {formatMemoryMb(gameRamMb)} / Totale PC {formatMemoryMb(totalRamUsedMb)} ({totalRamPct.toFixed(0)}%)
            </span>
          </div>

          <div
            className="h-4 w-full overflow-hidden rounded border border-slate-800 bg-[#07090E] flex"
            role="img"
            aria-label={`RAM usata dal gioco ${formatMemoryMb(gameRamMb)} su ${formatMemoryMb(totalRamUsedMb)} usati di ${formatMemoryMb(totalRamMb)} totali`}
          >
            <div
              style={{ width: `${gameRamPctOfTotal}%` }}
              className="h-full bg-emerald-400 transition-[width] duration-200"
              title={`Gioco: ${formatMemoryMb(gameRamMb)}`}
            />
            <div
              style={{ width: `${otherRamPctOfTotal}%` }}
              className="h-full bg-slate-500/80 transition-[width] duration-200"
              title={`Altro sul PC: ${formatMemoryMb(otherRamMb)}`}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
            <span>
              Gioco <strong className="text-emerald-300">{formatMemoryMb(gameRamMb)}</strong> · Altro{' '}
              <span className="text-slate-300">{formatMemoryMb(otherRamMb)}</span> · Picco gioco{' '}
              <span className="text-slate-300">{formatMemoryMb(resources.peakProcessRamMb)}</span>
            </span>
            <span className="text-slate-200">
              Quota sulla RAM usata: <strong>{ramShareOfUsed}%</strong>
            </span>
          </div>
        </div>

        {/* GPU Load Comparison (when available) */}
        {hasGpuPct && (
          <div className="space-y-2 border-t border-slate-800/70 pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Utilizzo GPU (Scheda Video)
              </span>
              <span className="font-mono text-xs text-cyan-300 tabular-nums">
                Gioco {gameGpuPct.toFixed(1)}% / Totale PC {totalGpuPct.toFixed(1)}%
              </span>
            </div>

            <div className="h-3.5 w-full overflow-hidden rounded border border-slate-800 bg-[#07090E] flex">
              <div
                style={{ width: `${gameGpuPct}%` }}
                className="h-full bg-cyan-400 transition-[width] duration-200"
              />
              <div
                style={{ width: `${otherGpuPct}%` }}
                className="h-full bg-slate-500/80 transition-[width] duration-200"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
              <span>
                Gioco {gameGpuPct.toFixed(1)}% · Altro PC {otherGpuPct.toFixed(1)}%
              </span>
              <span className="text-slate-200">Quota carico GPU: {gpuShareOfUsed}%</span>
            </div>
          </div>
        )}

        {/* VRAM Comparison (when available) */}
        {hasVram && (
          <div className="space-y-2 border-t border-slate-800/70 pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Memoria Video VRAM (Totale {formatMemoryMb(totalVramMb)})
              </span>
              <span className="font-mono text-xs text-amber-300 tabular-nums">
                Gioco {formatMemoryMb(gameVramMb)} / Totale PC {formatMemoryMb(totalVramUsedMb)}
              </span>
            </div>

            <div className="h-3.5 w-full overflow-hidden rounded border border-slate-800 bg-[#07090E] flex">
              <div
                style={{ width: `${gameVramPct}%` }}
                className="h-full bg-amber-400 transition-[width] duration-200"
              />
              <div
                style={{ width: `${otherVramPct}%` }}
                className="h-full bg-slate-500/80 transition-[width] duration-200"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
              <span>
                Gioco {formatMemoryMb(gameVramMb)} · Altro {formatMemoryMb(otherVramMb)}
              </span>
              <span className="text-slate-200">
                Occupazione VRAM: {((totalVramUsedMb / totalVramMb) * 100).toFixed(0)}%
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Resource Time Series Chart */}
      {history.length >= 2 && (
        <div className="border-t border-slate-800/80 pt-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-[11px]">
              <span className="font-medium text-slate-300">
                Andamento nel tempo: Gioco vs Totale PC
              </span>
              <div className="flex flex-wrap items-center gap-3 text-slate-400">
                {(metricView === 'cpu' || metricView === 'both') && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-0.5 w-3.5 bg-cyan-400" aria-hidden="true" />
                      CPU Gioco
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-0.5 w-3.5 border-t border-dashed border-slate-400" aria-hidden="true" />
                      CPU Totale PC
                    </span>
                  </>
                )}
                {(metricView === 'ram' || metricView === 'both') && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-0.5 w-3.5 bg-emerald-400" aria-hidden="true" />
                      RAM Gioco %
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-0.5 w-3.5 border-t border-dashed border-amber-400" aria-hidden="true" />
                      RAM Totale PC %
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 rounded border border-slate-800 bg-[#07090E] p-0.5">
              {(
                [
                  ['both', 'CPU + RAM'],
                  ['cpu', 'Solo CPU'],
                  ['ram', 'Solo RAM'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMetricView(key)}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    metricView === key
                      ? 'bg-slate-800 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div ref={containerRef} className="relative w-full h-[190px]">
            <canvas
              ref={canvasRef}
              onMouseMove={handleMouseMove}
              onMouseLeave={() => setHoverPoint(null)}
              data-testid="resource-history-canvas"
              className="w-full h-full rounded border border-slate-800/80 bg-[#0B0F17] cursor-crosshair"
            />
            {hoverPoint && (
              <div
                style={{
                  left: Math.min(Math.max(12, hoverPoint.x + 12), 480),
                  top: 10,
                }}
                className="pointer-events-none absolute z-10 rounded border border-slate-700 bg-[#07090E]/95 px-2.5 py-2 text-[11px] font-mono tabular-nums text-slate-200 shadow-lg"
              >
                <div className="text-slate-400 mb-1">t = {hoverPoint.sample.t}s</div>
                <div>
                  CPU Gioco: <span className="text-cyan-300">{hoverPoint.sample.processCpuPct.toFixed(1)}%</span> · PC:{' '}
                  <span>{hoverPoint.sample.totalCpuPct.toFixed(1)}%</span>
                </div>
                <div>
                  RAM Gioco: <span className="text-emerald-300">{formatMemoryMb(hoverPoint.sample.processRamMb)}</span> · PC:{' '}
                  <span>{formatMemoryMb(hoverPoint.sample.totalRamUsedMb)}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
