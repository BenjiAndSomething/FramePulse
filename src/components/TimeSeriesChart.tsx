import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { FrameSample, SessionStats } from '../types/telemetry';
import { downsampleTimeSeries } from '../utils/metrics';

interface TimeSeriesChartProps {
  samples: FrameSample[];
  stats: SessionStats;
  isLive?: boolean;
}

type ChartChannelMode = 'both' | 'fps' | 'frametime';

export const TimeSeriesChart: React.FC<TimeSeriesChartProps> = ({
  samples,
  stats,
  isLive = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [channelMode, setChannelMode] = useState<ChartChannelMode>('both');
  const [showRefBands, setShowRefBands] = useState(true);
  const [zoomRange, setZoomRange] = useState<[number, number]>([0, 100]);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    sample: FrameSample;
  } | null>(null);

  // Reset zoom when switching to a different session length significantly
  const totalDuration = useMemo(() => {
    if (samples.length === 0) return 0;
    return samples[samples.length - 1].t;
  }, [samples.length > 0 ? samples[0].t : 0, samples.length > 0 ? Math.floor(samples[samples.length - 1].t) : 0]);

  const visibleSamples = useMemo(() => {
    if (samples.length === 0) return [];
    const maxT = samples[samples.length - 1].t;
    const minT = samples[0].t;
    const span = Math.max(0.01, maxT - minT);

    const startT = minT + (zoomRange[0] / 100) * span;
    const endT = minT + (zoomRange[1] / 100) * span;

    const sliced =
      zoomRange[0] === 0 && zoomRange[1] === 100
        ? samples
        : samples.filter((s) => s.t >= startT && s.t <= endT);

    return downsampleTimeSeries(sliced, 640);
  }, [samples, zoomRange]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const renderChart = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = Math.max(240, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Background
      ctx.fillStyle = '#0B0F17';
      ctx.fillRect(0, 0, width, height);

      const padLeft = 52;
      const padRight = channelMode === 'both' ? 54 : 18;
      const padTop = 18;
      const padBottom = 30;
      const plotW = Math.max(40, width - padLeft - padRight);
      const plotH = Math.max(40, height - padTop - padBottom);

      if (visibleSamples.length < 2) {
        ctx.fillStyle = '#64748B';
        ctx.font = '12px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(
          'In attesa di campioni sufficienti per il grafico...',
          width / 2,
          height / 2
        );
        return;
      }

      const minT = visibleSamples[0].t;
      const maxT = Math.max(minT + 0.1, visibleSamples[visibleSamples.length - 1].t);

      let maxFps = Math.max(60, stats.maxFps * 1.08);
      let maxFt = Math.max(33.3, stats.maxFrameTimeMs * 1.1);
      for (let i = 0; i < visibleSamples.length; i++) {
        if (visibleSamples[i].fps > maxFps) maxFps = visibleSamples[i].fps * 1.06;
        if (visibleSamples[i].ft > maxFt) maxFt = visibleSamples[i].ft * 1.08;
      }
      maxFps = Math.ceil(maxFps / 10) * 10;
      maxFt = Math.ceil(maxFt / 5) * 5;

      const xForT = (t: number) => padLeft + ((t - minT) / (maxT - minT)) * plotW;
      const yForFps = (fps: number) =>
        padTop + plotH - Math.min(1, Math.max(0, fps / maxFps)) * plotH;
      const yForFt = (ft: number) =>
        padTop + plotH - Math.min(1, Math.max(0, ft / maxFt)) * plotH;

      // Subtle horizontal gridlines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
      ctx.lineWidth = 1;
      const gridRows = 4;
      ctx.font = '11px "JetBrains Mono", monospace';
      for (let g = 0; g <= gridRows; g++) {
        const y = padTop + (g / gridRows) * plotH;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();

        if (channelMode !== 'frametime') {
          const fpsLabel = Math.round(maxFps * (1 - g / gridRows));
          ctx.fillStyle = '#94A3B8';
          ctx.textAlign = 'right';
          ctx.fillText(`${fpsLabel}`, padLeft - 8, y + 4);
        } else {
          const ftLabel = (maxFt * (1 - g / gridRows)).toFixed(0);
          ctx.fillStyle = '#F59E0B';
          ctx.textAlign = 'right';
          ctx.fillText(`${ftLabel}ms`, padLeft - 8, y + 4);
        }

        if (channelMode === 'both') {
          const ftLabel = (maxFt * (1 - g / gridRows)).toFixed(0);
          ctx.fillStyle = 'rgba(245, 158, 11, 0.8)';
          ctx.textAlign = 'left';
          ctx.fillText(`${ftLabel}ms`, padLeft + plotW + 8, y + 4);
        }
      }

      // Vertical time axis labels
      const timeTicks = 6;
      const timeSpan = maxT - minT;
      const decimals = timeSpan < 12 ? 1 : 0;
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'center';
      for (let k = 0; k <= timeTicks; k++) {
        const tVal = minT + (k / timeTicks) * timeSpan;
        const x = xForT(tVal);
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();

        ctx.fillText(`${tVal.toFixed(decimals)}s`, x, padTop + plotH + 18);
      }

      // Reference lines (AVG, MIN, MAX) when showing FPS
      if (showRefBands && channelMode !== 'frametime' && stats.avgFps > 0) {
        const drawRef = (fpsVal: number, color: string, label: string) => {
          const y = yForFps(fpsVal);
          ctx.save();
          ctx.strokeStyle = color;
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(padLeft + plotW, y);
          ctx.stroke();
          ctx.restore();

          ctx.fillStyle = color;
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(label, padLeft + 6, Math.max(padTop + 10, y - 4));
        };

        drawRef(stats.avgFps, 'rgba(34, 211, 238, 0.6)', `AVG ${stats.avgFps.toFixed(1)}`);
        drawRef(stats.onePercentLow, 'rgba(16, 185, 129, 0.55)', `1% LOW ${stats.onePercentLow.toFixed(1)}`);
      }

      // Frame Time trace (amber)
      if (channelMode === 'both' || channelMode === 'frametime') {
        ctx.save();
        ctx.strokeStyle = channelMode === 'both' ? 'rgba(245, 158, 11, 0.68)' : '#F59E0B';
        ctx.lineWidth = channelMode === 'both' ? 1.25 : 1.75;
        ctx.beginPath();
        for (let i = 0; i < visibleSamples.length; i++) {
          const x = xForT(visibleSamples[i].t);
          const y = yForFt(visibleSamples[i].ft);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      // FPS trace (cyan with subtle gradient fill)
      if (channelMode === 'both' || channelMode === 'fps') {
        ctx.save();
        const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
        grad.addColorStop(0, 'rgba(6, 182, 212, 0.22)');
        grad.addColorStop(1, 'rgba(6, 182, 212, 0.01)');

        ctx.beginPath();
        for (let i = 0; i < visibleSamples.length; i++) {
          const x = xForT(visibleSamples[i].t);
          const y = yForFps(visibleSamples[i].fps);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineTo(xForT(visibleSamples[visibleSamples.length - 1].t), padTop + plotH);
        ctx.lineTo(xForT(visibleSamples[0].t), padTop + plotH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < visibleSamples.length; i++) {
          const x = xForT(visibleSamples[i].t);
          const y = yForFps(visibleSamples[i].fps);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = '#06B6D4';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      }

      // Crosshair probe
      if (hoverInfo) {
        const cx = xForT(hoverInfo.sample.t);
        const cy =
          channelMode === 'frametime'
            ? yForFt(hoverInfo.sample.ft)
            : yForFps(hoverInfo.sample.fps);

        ctx.save();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, padTop);
        ctx.lineTo(cx, padTop + plotH);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = channelMode === 'frametime' ? '#F59E0B' : '#22D3EE';
        ctx.beginPath();
        ctx.arc(cx, cy, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    renderChart();

    const observer = new ResizeObserver(() => renderChart());
    observer.observe(container);
    return () => observer.disconnect();
  }, [visibleSamples, channelMode, showRefBands, stats, hoverInfo]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (visibleSamples.length < 2 || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const padLeft = 52;
    const padRight = channelMode === 'both' ? 54 : 18;
    const plotW = Math.max(40, rect.width - padLeft - padRight);

    const ratio = Math.min(1, Math.max(0, (relX - padLeft) / plotW));
    const minT = visibleSamples[0].t;
    const maxT = visibleSamples[visibleSamples.length - 1].t;
    const targetT = minT + ratio * (maxT - minT);

    // Binary search nearest sample
    let lo = 0;
    let hi = visibleSamples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (visibleSamples[mid].t < targetT) lo = mid + 1;
      else hi = mid;
    }
    const sample = visibleSamples[lo];
    if (sample) {
      setHoverInfo({ x: relX, y: e.clientY - rect.top, sample });
    }
  };

  return (
    <section
      aria-label="Andamento temporale FPS e Frame Time"
      className="rounded-lg border border-slate-800/90 bg-[#0F141E] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Andamento Temporale FPS e Frame Time
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {isLive
              ? 'Aggiornamento in tempo reale con conservazione dei picchi min/max'
              : `Analisi completa su ${stats.totalFrames.toLocaleString('it-IT')} frame registrati (${totalDuration.toFixed(1)}s)`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Canali grafico"
            className="flex items-center rounded-md border border-slate-800 bg-[#07090E] p-0.5"
          >
            <button
              type="button"
              onClick={() => setChannelMode('both')}
              className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                channelMode === 'both'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              FPS + ms
            </button>
            <button
              type="button"
              onClick={() => setChannelMode('fps')}
              className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                channelMode === 'fps'
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Solo FPS
            </button>
            <button
              type="button"
              onClick={() => setChannelMode('frametime')}
              className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                channelMode === 'frametime'
                  ? 'bg-slate-800 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Frame Time
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowRefBands((v) => !v)}
            className={`rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              showRefBands
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                : 'border-slate-800 bg-[#07090E] text-slate-400 hover:text-slate-200'
            }`}
          >
            Linee AVG / 1%
          </button>

          {(zoomRange[0] > 0 || zoomRange[1] < 100) && (
            <button
              type="button"
              onClick={() => setZoomRange([0, 100])}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-[#07090E] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Zoom</span>
            </button>
          )}
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative h-[300px] w-full overflow-hidden rounded-md border border-slate-800/80 bg-[#0B0F17]"
      >
        <canvas
          ref={canvasRef}
          data-testid="timeseries-canvas"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverInfo(null)}
          className="h-full w-full cursor-crosshair block"
        />

        {hoverInfo && (
          <div className="pointer-events-none absolute top-3 right-3 rounded-md border border-slate-700/80 bg-[#07090E]/95 px-3 py-2 font-mono text-xs tabular-nums">
            <div className="text-slate-400">
              Tempo: <span className="text-slate-100">{hoverInfo.sample.t.toFixed(2)}s</span>
            </div>
            <div className="text-cyan-400">
              FPS: <span className="font-semibold">{hoverInfo.sample.fps.toFixed(1)}</span>
            </div>
            <div className="text-amber-400">
              Frame Time: <span className="font-semibold">{hoverInfo.sample.ft.toFixed(2)} ms</span>
            </div>
          </div>
        )}
      </div>

      {/* Timeline range scrubber */}
      {!isLive && samples.length > 20 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/70 pt-3">
          <div className="flex items-center gap-4 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-xs bg-cyan-400 inline-block" aria-hidden="true" />
              FPS (sinistra)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-xs bg-amber-400 inline-block" aria-hidden="true" />
              Frame Time ms (destra)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs text-slate-400">
            <label htmlFor="zoom-start" className="whitespace-nowrap">
              Finestra temporale:
            </label>
            <input
              id="zoom-start"
              type="range"
              min={0}
              max={Math.max(0, zoomRange[1] - 10)}
              value={zoomRange[0]}
              onChange={(e) => setZoomRange([Number(e.target.value), zoomRange[1]])}
              aria-label="Inizio finestra temporale"
              className="w-20 sm:w-24 accent-cyan-400"
            />
            <input
              id="zoom-end"
              type="range"
              min={Math.min(100, zoomRange[0] + 10)}
              max={100}
              value={zoomRange[1]}
              onChange={(e) => setZoomRange([zoomRange[0], Number(e.target.value)])}
              aria-label="Fine finestra temporale"
              className="w-20 sm:w-24 accent-cyan-400"
            />
            <span className="font-mono text-[11px] text-slate-300 tabular-nums sm:w-20 text-right">
              {zoomRange[0]}%–{zoomRange[1]}%
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
