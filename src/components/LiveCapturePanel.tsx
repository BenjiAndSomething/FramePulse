import React, { useEffect, useRef, useState } from 'react';
import { Monitor, PictureInPicture2, Play, RotateCcw, Square, Zap } from 'lucide-react';
import type {
  CaptureSource,
  FrameSample,
  ResourceUsageSummary,
  SessionStats,
} from '../types/telemetry';
import { KpiStrip } from './KpiStrip';
import { LocalAgentPanel } from './LocalAgentPanel';
import { ResourceUsagePanel } from './ResourceUsagePanel';
import { TimeSeriesChart } from './TimeSeriesChart';

export type LiveCaptureMode = 'live-raf' | 'screen-capture' | 'local-agent';

interface LiveCapturePanelProps {
  isRecording: boolean;
  captureMode: LiveCaptureMode;
  onChangeCaptureMode: (mode: LiveCaptureMode) => void;
  agentUrl: string;
  onChangeAgentUrl: (url: string) => void;
  gameTitle: string;
  onChangeGameTitle: (title: string) => void;
  presetLabel: string;
  onChangePresetLabel: (preset: string) => void;
  resolution: string;
  onChangeResolution: (res: string) => void;
  liveSamples: FrameSample[];
  liveStats: SessionStats;
  liveFps: number;
  stressLoad: number;
  onChangeStressLoad: (load: number) => void;
  onTriggerStutter: () => void;
  onStartCapture: (source: CaptureSource) => void;
  onStopCapture: () => void;
  onResetCapture: () => void;
  captureError: string | null;
  videoStream: MediaStream | null;
  onOpenPipOverlay: () => void;
  pipSupported: boolean;
  monitorResources: boolean;
  onChangeMonitorResources: (enabled: boolean) => void;
  liveResources: ResourceUsageSummary | null;
}

export const LiveCapturePanel: React.FC<LiveCapturePanelProps> = ({
  isRecording,
  captureMode,
  onChangeCaptureMode,
  agentUrl,
  onChangeAgentUrl,
  gameTitle,
  onChangeGameTitle,
  presetLabel,
  onChangePresetLabel,
  resolution,
  onChangeResolution,
  liveSamples,
  liveStats,
  liveFps,
  stressLoad,
  onChangeStressLoad,
  onTriggerStutter,
  onStartCapture,
  onStopCapture,
  onResetCapture,
  captureError,
  videoStream,
  onOpenPipOverlay,
  pipSupported,
  monitorResources,
  onChangeMonitorResources,
  liveResources,
}) => {
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const stressCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const resetTimerRef = useRef<number>(0);
  const [showStressVisual, setShowStressVisual] = useState(true);
  const [resetNotice, setResetNotice] = useState(false);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const handleResetClick = () => {
    onResetCapture();
    setResetNotice(true);
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => setResetNotice(false), 2000);
  };

  const canReset =
    isRecording ||
    liveSamples.length > 0 ||
    liveResources !== null ||
    captureMode === 'local-agent';

  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video) return;
    if (videoStream) {
      video.srcObject = videoStream;
      video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
  }, [videoStream]);

  // Lightweight optional visual stress workload preview on canvas when in live-raf mode
  useEffect(() => {
    if (captureMode !== 'live-raf' || !showStressVisual) return;
    const canvas = stressCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let angle = 0;

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#07090E';
      ctx.fillRect(0, 0, w, h);

      // Draw deterministic geometric particles proportional to stressLoad
      const particleCount = Math.max(12, Math.floor(stressLoad * 6));
      angle += 0.03;

      ctx.strokeStyle = 'rgba(6, 182, 212, 0.35)';
      ctx.lineWidth = 1;
      for (let i = 0; i < particleCount; i++) {
        const ratio = i / particleCount;
        const r = 18 + ratio * (Math.min(w, h) * 0.38);
        const a = angle * (1 + (i % 5) * 0.15) + ratio * Math.PI * 6;
        const x = w / 2 + Math.cos(a) * r;
        const y = h / 2 + Math.sin(a * 1.3) * (r * 0.55);
        ctx.fillStyle = i % 7 === 0 ? '#F59E0B' : '#22D3EE';
        ctx.fillRect(x, y, 2.5, 2.5);
      }

      if (isRecording) {
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => cancelAnimationFrame(rafId);
  }, [captureMode, showStressVisual, stressLoad, isRecording]);

  return (
    <div className="space-y-5">
      {/* Capture Configuration Bar */}
      <section
        aria-label="Configurazione cattura live"
        className="rounded-lg border border-slate-800/90 bg-[#0F141E] p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-lg font-semibold text-slate-100">
                Monitoraggio FPS in Tempo Reale
              </h1>
              {isRecording && (
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-emerald-400">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                  Registrazione attiva
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400 max-w-2xl">
              Misura gli intervalli frame-to-frame in millisecondi con overhead vicino allo zero, calcola Min, Max, Avg, 1% Low e 0.1% Low in tempo reale.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pipSupported && (
              <button
                type="button"
                onClick={onOpenPipOverlay}
                className="inline-flex items-center gap-2 rounded-md border border-slate-700 bg-[#07090E] px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 transition-colors whitespace-nowrap"
              >
                <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Overlay Flottante</span>
              </button>
            )}

            {resetNotice && (
              <span className="font-mono text-xs text-cyan-300" role="status">
                Contatori azzerati
              </span>
            )}

            <button
              type="button"
              onClick={handleResetClick}
              disabled={!canReset}
              aria-label="Azzera monitoraggio"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#07090E] px-3 py-2 text-xs font-medium text-slate-200 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Azzera</span>
            </button>

            <button
              type="button"
              onClick={() =>
                isRecording ? onStopCapture() : onStartCapture(captureMode)
              }
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                isRecording
                  ? 'bg-rose-600 text-white hover:bg-rose-500'
                  : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>Termina e Salva Sessione</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>Inizia Cattura</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Source Mode Selector + Metadata Inputs */}
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
          <div className="md:col-span-2">
            <span className="block text-xs font-medium text-slate-300 mb-1.5">
              Sorgente Telemetria
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 rounded-md border border-slate-800 bg-[#07090E] p-1">
              <button
                type="button"
                disabled={isRecording}
                onClick={() => onChangeCaptureMode('live-raf')}
                className={`rounded px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                  captureMode === 'live-raf'
                    ? 'bg-slate-800 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Motore Browser
              </button>
              <button
                type="button"
                disabled={isRecording}
                onClick={() => onChangeCaptureMode('screen-capture')}
                className={`rounded px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                  captureMode === 'screen-capture'
                    ? 'bg-slate-800 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Finestra Gioco
              </button>
              <button
                type="button"
                disabled={isRecording}
                onClick={() => onChangeCaptureMode('local-agent')}
                className={`rounded px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                  captureMode === 'local-agent'
                    ? 'bg-slate-800 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Agente .exe / Py
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="capture-game-title"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Nome Gioco
            </label>
            <input
              id="capture-game-title"
              type="text"
              value={gameTitle}
              onChange={(e) => onChangeGameTitle(e.target.value)}
              placeholder="Es. Cyberpunk 2077"
              className="w-full rounded-md border border-slate-800 bg-[#07090E] px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="capture-preset"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Profilo / Impostazioni
            </label>
            <input
              id="capture-preset"
              type="text"
              value={presetLabel}
              onChange={(e) => onChangePresetLabel(e.target.value)}
              placeholder="Es. Alto · DLSS Qualità"
              className="w-full rounded-md border border-slate-800 bg-[#07090E] px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="capture-res"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Risoluzione
            </label>
            <select
              id="capture-res"
              value={resolution}
              onChange={(e) => onChangeResolution(e.target.value)}
              className="w-full rounded-md border border-slate-800 bg-[#07090E] px-3 py-1.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              <option value="1920×1080">1920×1080 (1080p)</option>
              <option value="2560×1440">2560×1440 (1440p)</option>
              <option value="3440×1440">3440×1440 (Ultrawide)</option>
              <option value="3840×2160">3840×2160 (4K UHD)</option>
            </select>
          </div>
        </div>

        {/* Mode-specific controls */}
        {captureMode === 'live-raf' ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-md border border-slate-800/80 bg-[#0B0F17] px-4 py-3">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-3">
                <label
                  htmlFor="stress-load-slider"
                  className="text-xs font-medium text-slate-300 whitespace-nowrap"
                >
                  Carico Benchmark CPU:
                </label>
                <input
                  id="stress-load-slider"
                  type="range"
                  min={0}
                  max={100}
                  value={stressLoad}
                  onChange={(e) => onChangeStressLoad(Number(e.target.value))}
                  className="w-32 accent-cyan-400"
                />
                <span className="font-mono text-xs text-cyan-300 tabular-nums w-10">
                  {stressLoad}%
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowStressVisual((v) => !v)}
                className="text-xs text-slate-400 hover:text-slate-200 underline-offset-4 hover:underline"
              >
                {showStressVisual ? 'Nascondi anteprima' : 'Mostra anteprima'}
              </button>
            </div>

            <button
              type="button"
              onClick={onTriggerStutter}
              disabled={!isRecording}
              className="inline-flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Simula Picco Stutter</span>
            </button>
          </div>
        ) : captureMode === 'screen-capture' ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-md border border-slate-800/80 bg-[#0B0F17] px-4 py-3">
            <div className="flex items-center gap-3 text-xs text-slate-300">
              <Monitor className="h-4 w-4 text-cyan-400 shrink-0" aria-hidden="true" />
              <span>
                Premi <strong>Inizia Cattura</strong> per selezionare la finestra del gioco (in modalità Finestra o Senza Bordi). Il monitor leggerà gli intervalli reali dei frame ricevuti dal compositor.
              </span>
            </div>
          </div>
        ) : (
          <LocalAgentPanel
            agentUrl={agentUrl}
            onChangeAgentUrl={onChangeAgentUrl}
            isRecording={isRecording}
          />
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-800/80 bg-[#0B0F17] px-4 py-2.5">
          <label className="inline-flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={monitorResources}
              onChange={(e) => onChangeMonitorResources(e.target.checked)}
              className="accent-cyan-400"
            />
            <span className="font-medium">
              Monitora risorse PC (CPU, RAM, GPU): gioco vs totale sistema
            </span>
          </label>
          <span className="text-[11px] text-slate-400">
            {monitorResources
              ? captureMode === 'local-agent'
                ? 'Telemetria processi Windows / NVML attiva durante la sessione'
                : 'Stima carico tab/sistema registrata nella sessione'
              : 'Disattivato (solo metriche FPS e Frame Time)'}
          </span>
        </div>

        {captureError && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
          >
            {captureError}
          </div>
        )}
      </section>

      {/* Live KPIs */}
      <KpiStrip stats={liveStats} isLive={isRecording} liveFps={liveFps} />

      {/* Live Viewport + Live Time Series */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-4">
        {((captureMode === 'live-raf' && showStressVisual) ||
          (captureMode === 'screen-capture' && videoStream)) && (
          <div className="rounded-lg border border-slate-800/90 bg-[#0F141E] p-4 xl:col-span-1 flex flex-col justify-between">
            <div className="flex items-center justify-between pb-2">
              <span className="text-xs font-medium text-slate-300">
                {captureMode === 'screen-capture'
                  ? 'Feed Finestra Catturata'
                  : 'Viewport Carico Live'}
              </span>
              <span className="font-mono text-xs text-cyan-400 tabular-nums">
                {liveFps.toFixed(0)} FPS
              </span>
            </div>

            {captureMode === 'screen-capture' ? (
              <video
                ref={previewVideoRef}
                muted
                playsInline
                className="w-full h-48 rounded border border-slate-800 bg-[#07090E] object-contain"
              />
            ) : (
              <canvas
                ref={stressCanvasRef}
                width={320}
                height={192}
                data-testid="live-stress-canvas"
                className="w-full h-48 rounded border border-slate-800 bg-[#07090E]"
              />
            )}

            <p className="mt-2 text-[11px] text-slate-400">
              {isRecording
                ? 'Campionamento attivo in memoria con aggiornamento HUD a bassa frequenza (4 Hz).'
                : 'Pronto per avviare la registrazione della sessione.'}
            </p>
          </div>
        )}

        <div
          className={
            (captureMode === 'live-raf' && showStressVisual) ||
            (captureMode === 'screen-capture' && videoStream)
              ? 'xl:col-span-3'
              : 'xl:col-span-4'
          }
        >
          <TimeSeriesChart samples={liveSamples} stats={liveStats} isLive={true} />
        </div>
      </div>

      {monitorResources && liveResources && liveResources.enabled !== false && (
        <ResourceUsagePanel resources={liveResources} isLive={isRecording} />
      )}
    </div>
  );
};
