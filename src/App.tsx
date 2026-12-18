import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileJson, Pencil, Play, RotateCcw, Upload } from 'lucide-react';
import { CompactOverlay } from './components/CompactOverlay';
import { CompareView } from './components/CompareView';
import { DistributionCharts } from './components/DistributionCharts';
import { ImportModal } from './components/ImportModal';
import { KpiStrip } from './components/KpiStrip';
import { LiveCapturePanel, type LiveCaptureMode } from './components/LiveCapturePanel';
import { SessionSidebar } from './components/SessionSidebar';
import { TimeSeriesChart } from './components/TimeSeriesChart';
import { TopBar, type AppView } from './components/TopBar';
import type { CaptureSource, FrameSample, GameSession, SessionStats } from './types/telemetry';
import { LOCAL_AGENT_PORT } from './utils/agentScripts';
import {
  computeSessionStats,
  EMPTY_STATS,
  formatDuration,
  sessionToCsv,
} from './utils/metrics';
import { createDemoSessions } from './utils/sampleData';
import {
  loadActiveSessionId,
  loadSessions,
  saveActiveSessionId,
  saveSessions,
} from './utils/storage';

type PipWindowHandle = {
  requestWindow: (opts?: { width?: number; height?: number }) => Promise<Window>;
};

function getPipApi(): PipWindowHandle | undefined {
  return (window as unknown as { documentPictureInPicture?: PipWindowHandle })
    .documentPictureInPicture;
}

export default function App() {
  const [sessions, setSessions] = useState<GameSession[]>(() => loadSessions());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() =>
    loadActiveSessionId(loadSessions())
  );
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [compactMode, setCompactMode] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');

  // Live capture state
  const [isRecording, setIsRecording] = useState(false);
  const [captureMode, setCaptureMode] = useState<LiveCaptureMode>('live-raf');
  const [agentUrl, setAgentUrl] = useState(`http://127.0.0.1:${LOCAL_AGENT_PORT}`);
  const [liveGameTitle, setLiveGameTitle] = useState('Sessione Live');
  const [livePreset, setLivePreset] = useState('Profilo Personalizzato');
  const [liveResolution, setLiveResolution] = useState('2560×1440');
  const [stressLoad, setStressLoad] = useState(15);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [videoStream, setVideoStream] = useState<MediaStream | null>(null);

  // Throttled HUD states (updated at 4Hz)
  const [liveSamples, setLiveSamples] = useState<FrameSample[]>([]);
  const [liveStats, setLiveStats] = useState<SessionStats>(EMPTY_STATS);
  const [liveFps, setLiveFps] = useState(0);

  // High-frequency refs (zero React re-renders inside frame loop)
  const samplesRef = useRef<FrameSample[]>([]);
  const stressLoadRef = useRef(stressLoad);
  const injectStutterRef = useRef(false);
  const rafIdRef = useRef<number>(0);
  const streamRef = useRef<MediaStream | null>(null);
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);
  const vfcHandleRef = useRef<number>(0);
  const hudTimerRef = useRef<number>(0);
  const agentTimerRef = useRef<number>(0);
  const pipWindowRef = useRef<Window | null>(null);

  useEffect(() => {
    stressLoadRef.current = stressLoad;
  }, [stressLoad]);

  useEffect(() => {
    saveSessions(sessions);
  }, [sessions]);

  useEffect(() => {
    saveActiveSessionId(activeSessionId);
  }, [activeSessionId]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null,
    [sessions, activeSessionId]
  );

  const cleanupCaptureLoops = useCallback(() => {
    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = 0;
    }
    if (hudTimerRef.current) {
      window.clearInterval(hudTimerRef.current);
      hudTimerRef.current = 0;
    }
    if (agentTimerRef.current) {
      window.clearInterval(agentTimerRef.current);
      agentTimerRef.current = 0;
    }
    const vid = hiddenVideoRef.current as (HTMLVideoElement & {
      cancelVideoFrameCallback?: (id: number) => void;
    }) | null;
    if (vid && vfcHandleRef.current && vid.cancelVideoFrameCallback) {
      vid.cancelVideoFrameCallback(vfcHandleRef.current);
      vfcHandleRef.current = 0;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setVideoStream(null);
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupCaptureLoops();
    };
  }, [cleanupCaptureLoops]);

  const updatePipWindow = useCallback(
    (stats: SessionStats, currentFps: number, title: string, recording: boolean) => {
      const pip = pipWindowRef.current;
      if (!pip || pip.closed) return;
      const el = pip.document.getElementById('pip-root');
      if (!el) return;
      el.innerHTML = `
        <div style="font-family:'JetBrains Mono',monospace;background:#07090E;color:#F1F5F9;padding:10px 14px;height:100%;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#94A3B8;">
            <span style="font-family:'Plus Jakarta Sans',sans-serif;font-weight:600;color:#E2E8F0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:160px;">${title}</span>
            <span style="color:${recording ? '#34D399' : '#94A3B8'};">${recording ? '● LIVE' : 'PAUSA'}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:6px;">
            <div><div style="font-size:9px;color:#64748B;">FPS</div><div style="font-size:18px;font-weight:700;color:#22D3EE;">${(recording ? currentFps : stats.avgFps).toFixed(0)}</div></div>
            <div><div style="font-size:9px;color:#64748B;">MIN</div><div style="font-size:16px;font-weight:600;color:#FBBF24;">${stats.minFps.toFixed(0)}</div></div>
            <div><div style="font-size:9px;color:#64748B;">MAX</div><div style="font-size:16px;font-weight:600;color:#34D399;">${stats.maxFps.toFixed(0)}</div></div>
            <div><div style="font-size:9px;color:#64748B;">AVG</div><div style="font-size:16px;font-weight:600;color:#F1F5F9;">${stats.avgFps.toFixed(0)}</div></div>
          </div>
        </div>
      `;
    },
    []
  );

  const stopAndSaveCapture = useCallback(() => {
    cleanupCaptureLoops();
    setIsRecording(false);

    const captured = [...samplesRef.current];
    if (captured.length >= 2) {
      const stats = computeSessionStats(captured);
      const newSession: GameSession = {
        id: `session-${Date.now()}`,
        gameTitle: liveGameTitle.trim() || 'Sessione Live',
        presetLabel: livePreset.trim() || 'Cattura Diretta',
        resolution: liveResolution,
        createdAt: new Date().toISOString(),
        source: captureMode,
        samples: captured,
        stats,
      };
      setSessions((prev) => [newSession, ...prev]);
      setActiveSessionId(newSession.id);
      setActiveView('dashboard');
    }
  }, [cleanupCaptureLoops, liveGameTitle, livePreset, liveResolution, captureMode]);

  const startCapture = useCallback(
    async (source: CaptureSource) => {
      setCaptureError(null);
      cleanupCaptureLoops();
      samplesRef.current = [];
      setLiveSamples([]);
      setLiveStats(EMPTY_STATS);
      setLiveFps(0);

      const mode: LiveCaptureMode =
        source === 'screen-capture'
          ? 'screen-capture'
          : source === 'local-agent'
          ? 'local-agent'
          : 'live-raf';
      setCaptureMode(mode);

      if (mode === 'local-agent') {
        const cleanUrl = agentUrl.replace(/\/+$/, '');
        try {
          const res = await fetch(`${cleanUrl}/status`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const initial = await res.json();
          if (Array.isArray(initial.samples)) {
            samplesRef.current = initial.samples;
          }
        } catch {
          setCaptureError(
            `Agente locale non raggiungibile su ${cleanUrl}. Scarica e avvia FramePulse_Setup.bat (o framepulse_agent.py) sul tuo PC prima di connetterti.`
          );
          return;
        }

        setIsRecording(true);
        setActiveView('capture');

        agentTimerRef.current = window.setInterval(async () => {
          try {
            const res = await fetch(`${cleanUrl}/status`);
            if (!res.ok) return;
            const data = await res.json();
            if (Array.isArray(data.samples)) {
              samplesRef.current = data.samples;
              const stats = computeSessionStats(data.samples);
              setLiveSamples(data.samples);
              setLiveStats(stats);
              setLiveFps(Number(data.currentFps) || stats.avgFps);
              updatePipWindow(
                stats,
                Number(data.currentFps) || stats.avgFps,
                data.process || liveGameTitle,
                true
              );
            }
          } catch {
            // Keep last valid samples on transient poll miss
          }
        }, 500);
        return;
      }

      if (mode === 'screen-capture') {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          setCaptureError(
            'Il browser attuale non supporta la cattura finestra (getDisplayMedia). Usa Motore Browser o importa un log CSV.'
          );
          return;
        }
        try {
          const stream = await navigator.mediaDevices.getDisplayMedia({
            video: { frameRate: { ideal: 240, max: 360 } },
            audio: false,
          });
          streamRef.current = stream;
          setVideoStream(stream);

          const videoEl = document.createElement('video') as HTMLVideoElement & {
            requestVideoFrameCallback?: (
              cb: (now: number, metadata: { mediaTime: number; presentedFrames: number }) => void
            ) => number;
          };
          videoEl.muted = true;
          videoEl.playsInline = true;
          videoEl.srcObject = stream;
          hiddenVideoRef.current = videoEl;

          stream.getVideoTracks()[0]?.addEventListener('ended', () => {
            stopAndSaveCapture();
          });

          await videoEl.play();

          const sessionStart = performance.now();
          let prevTime = sessionStart;

          if (videoEl.requestVideoFrameCallback) {
            const onVideoFrame = (now: number) => {
              const dt = now - prevTime;
              prevTime = now;
              if (dt > 1 && dt < 2000) {
                samplesRef.current.push({
                  t: Math.round(((now - sessionStart) / 1000) * 1000) / 1000,
                  ft: Math.round(dt * 100) / 100,
                  fps: Math.round((1000 / dt) * 10) / 10,
                });
              }
              vfcHandleRef.current = videoEl.requestVideoFrameCallback!(onVideoFrame);
            };
            vfcHandleRef.current = videoEl.requestVideoFrameCallback(onVideoFrame);
          } else {
            // Fallback polling if requestVideoFrameCallback is absent
            const onRaf = (now: number) => {
              const dt = now - prevTime;
              prevTime = now;
              if (dt > 1 && dt < 2000) {
                samplesRef.current.push({
                  t: Math.round(((now - sessionStart) / 1000) * 1000) / 1000,
                  ft: Math.round(dt * 100) / 100,
                  fps: Math.round((1000 / dt) * 10) / 10,
                });
              }
              rafIdRef.current = requestAnimationFrame(onRaf);
            };
            rafIdRef.current = requestAnimationFrame(onRaf);
          }
        } catch (err) {
          setCaptureError(
            err instanceof Error
              ? `Cattura annullata o negata: ${err.message}`
              : 'Impossibile avviare la cattura finestra.'
          );
          return;
        }
      } else {
        // Ultra-lightweight requestAnimationFrame frame-time sampler
        const sessionStart = performance.now();
        let prevTime = sessionStart;

        const tick = (now: number) => {
          // Optional controlled workload for stress-testing frame drops
          if (stressLoadRef.current > 25) {
            const busyMs = ((stressLoadRef.current - 25) / 75) * 14;
            const spinUntil = performance.now() + busyMs;
            while (performance.now() < spinUntil) {
              // intentional frame-time load
            }
          }
          if (injectStutterRef.current) {
            injectStutterRef.current = false;
            const hitchUntil = performance.now() + 48;
            while (performance.now() < hitchUntil) {
              // simulated shader-compile hitch
            }
          }

          const dt = now - prevTime;
          prevTime = now;
          if (dt > 1.5 && dt < 2000) {
            samplesRef.current.push({
              t: Math.round(((now - sessionStart) / 1000) * 1000) / 1000,
              ft: Math.round(dt * 100) / 100,
              fps: Math.round((1000 / dt) * 10) / 10,
            });
          }

          rafIdRef.current = requestAnimationFrame(tick);
        };
        rafIdRef.current = requestAnimationFrame(tick);
      }

      setIsRecording(true);
      setActiveView('capture');

      // 4Hz throttled HUD & chart update
      hudTimerRef.current = window.setInterval(() => {
        const buf = samplesRef.current;
        if (buf.length === 0) return;
        const snapshot = buf.slice();
        const stats = computeSessionStats(snapshot);
        const recent = snapshot.slice(-8);
        const avgRecentFt =
          recent.reduce((acc, s) => acc + s.ft, 0) / Math.max(1, recent.length);
        const currentFps = avgRecentFt > 0 ? 1000 / avgRecentFt : 0;

        setLiveSamples(snapshot);
        setLiveStats(stats);
        setLiveFps(Math.round(currentFps * 10) / 10);
        updatePipWindow(stats, currentFps, liveGameTitle, true);
      }, 250);
    },
    [agentUrl, cleanupCaptureLoops, liveGameTitle, stopAndSaveCapture, updatePipWindow]
  );

  const handleToggleRecording = () => {
    if (isRecording) {
      stopAndSaveCapture();
    } else {
      startCapture(captureMode);
    }
  };

  const handleOpenPipOverlay = async () => {
    const pipApi = getPipApi();
    if (!pipApi) return;
    try {
      const pipWin = await pipApi.requestWindow({
        width: 300,
        height: 112,
      });
      pipWindowRef.current = pipWin;
      const root = pipWin.document.createElement('div');
      root.id = 'pip-root';
      root.style.height = '100%';
      pipWin.document.body.style.margin = '0';
      pipWin.document.body.style.background = '#07090E';
      pipWin.document.body.appendChild(root);

      const stats = isRecording ? liveStats : activeSession?.stats ?? EMPTY_STATS;
      const title = isRecording
        ? liveGameTitle
        : activeSession?.gameTitle ?? 'FramePulse';
      updatePipWindow(stats, liveFps, title, isRecording);
    } catch {
      // Fallback to compact mode if PiP blocked
      setCompactMode(true);
    }
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (activeSessionId === id) {
        setActiveSessionId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleExportCsv = (session: GameSession) => {
    const csv = sessionToCsv(session);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${session.gameTitle.toLowerCase().replace(/\s+/g, '_')}_fps.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = (session: GameSession) => {
    const blob = new Blob([JSON.stringify(session, null, 2)], {
      type: 'application/json;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${session.gameTitle.toLowerCase().replace(/\s+/g, '_')}_report.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSession = (session: GameSession) => {
    setSessions((prev) => [session, ...prev]);
    setActiveSessionId(session.id);
    setCompactMode(false);
    setActiveView('dashboard');
  };

  const handleRestoreDemos = () => {
    const demos = createDemoSessions();
    setSessions(demos);
    setActiveSessionId(demos[0]?.id ?? null);
  };

  const handleSaveRename = () => {
    if (!activeSession) return;
    const trimmed = draftTitle.trim();
    if (trimmed) {
      setSessions((prev) =>
        prev.map((s) => (s.id === activeSession.id ? { ...s, gameTitle: trimmed } : s))
      );
    }
    setEditingTitle(false);
  };

  return (
    <div className="min-h-screen bg-[#07090E] text-slate-100 flex flex-col">
      <TopBar
        activeView={activeView}
        onSelectView={(v) => {
          setCompactMode(false);
          setActiveView(v);
        }}
        isRecording={isRecording}
        onToggleRecording={handleToggleRecording}
        compactMode={compactMode}
        onToggleCompactMode={() => setCompactMode((c) => !c)}
        onOpenImport={() => setIsImportOpen(true)}
      />

      {/* Mobile View Navigation Strip (non-sticky so <=15% sticky cap is respected) */}
      <div className="flex md:hidden items-center justify-between gap-1 border-b border-slate-800/80 bg-[#0B0F17] px-3 py-2 text-[11px]">
        <button
          type="button"
          onClick={() => {
            setCompactMode(false);
            setActiveView('dashboard');
          }}
          className={`rounded px-2 py-1.5 font-medium whitespace-nowrap ${
            activeView === 'dashboard' && !compactMode
              ? 'bg-slate-800 text-cyan-300'
              : 'text-slate-400'
          }`}
        >
          Panoramica
        </button>
        <button
          type="button"
          onClick={() => {
            setCompactMode(false);
            setActiveView('capture');
          }}
          className={`rounded px-2 py-1.5 font-medium whitespace-nowrap ${
            activeView === 'capture' && !compactMode
              ? 'bg-slate-800 text-cyan-300'
              : 'text-slate-400'
          }`}
        >
          Live
        </button>
        <button
          type="button"
          onClick={() => {
            setCompactMode(false);
            setActiveView('compare');
          }}
          className={`rounded px-2 py-1.5 font-medium whitespace-nowrap ${
            activeView === 'compare' && !compactMode
              ? 'bg-slate-800 text-cyan-300'
              : 'text-slate-400'
          }`}
        >
          Confronta
        </button>
        <button
          type="button"
          onClick={() => setIsImportOpen(true)}
          className="rounded px-2 py-1.5 font-medium text-slate-400 whitespace-nowrap"
        >
          Importa
        </button>
        <button
          type="button"
          onClick={() => setCompactMode((c) => !c)}
          className={`rounded px-2 py-1.5 font-medium whitespace-nowrap ${
            compactMode ? 'bg-slate-800 text-cyan-300' : 'text-slate-400'
          }`}
        >
          Leggera
        </button>
      </div>

      {compactMode ? (
        <main className="flex-1 px-4 pb-12">
          <CompactOverlay
            gameTitle={
              isRecording
                ? liveGameTitle
                : activeSession?.gameTitle ?? 'Nessuna Sessione'
            }
            stats={isRecording ? liveStats : activeSession?.stats ?? EMPTY_STATS}
            samples={isRecording ? liveSamples : activeSession?.samples ?? []}
            isRecording={isRecording}
            liveFps={liveFps}
            onToggleRecording={handleToggleRecording}
            onExitCompact={() => setCompactMode(false)}
          />
        </main>
      ) : (
        <div className="flex-1 flex flex-col lg:flex-row">
          <SessionSidebar
            sessions={sessions}
            activeSessionId={activeSession?.id ?? null}
            onSelectSession={(id) => {
              setActiveSessionId(id);
              setActiveView('dashboard');
            }}
            onDeleteSession={handleDeleteSession}
            onExportCsv={handleExportCsv}
            onOpenImport={() => setIsImportOpen(true)}
            onStartLive={() => {
              setActiveView('capture');
            }}
            onOpenLocalAgent={() => {
              setCaptureMode('local-agent');
              setActiveView('capture');
            }}
            isRecording={isRecording}
          />

          <main className="flex-1 min-w-0 p-4 sm:p-6 space-y-5">
            {activeView === 'capture' && (
              <LiveCapturePanel
                isRecording={isRecording}
                captureMode={captureMode}
                onChangeCaptureMode={setCaptureMode}
                agentUrl={agentUrl}
                onChangeAgentUrl={setAgentUrl}
                gameTitle={liveGameTitle}
                onChangeGameTitle={setLiveGameTitle}
                presetLabel={livePreset}
                onChangePresetLabel={setLivePreset}
                resolution={liveResolution}
                onChangeResolution={setLiveResolution}
                liveSamples={liveSamples}
                liveStats={liveStats}
                liveFps={liveFps}
                stressLoad={stressLoad}
                onChangeStressLoad={setStressLoad}
                onTriggerStutter={() => {
                  injectStutterRef.current = true;
                }}
                onStartCapture={startCapture}
                onStopCapture={stopAndSaveCapture}
                captureError={captureError}
                videoStream={videoStream}
                onOpenPipOverlay={handleOpenPipOverlay}
                pipSupported={Boolean(getPipApi())}
              />
            )}

            {activeView === 'compare' && <CompareView sessions={sessions} />}

            {activeView === 'dashboard' && (
              <>
                {!activeSession ? (
                  <section className="rounded-lg border border-slate-800 bg-[#0F141E] p-10 text-center max-w-xl mx-auto mt-8">
                    <h1 className="text-lg font-semibold text-slate-100">
                      Nessuna Sessione Selezionata
                    </h1>
                    <p className="mt-2 text-xs text-slate-400">
                      Avvia una cattura FPS in tempo reale, importa un log CSV/JSON da PresentMon o RTSS, oppure ripristina i benchmark dimostrativi.
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => setActiveView('capture')}
                        className="inline-flex items-center gap-2 rounded-md bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                        <span>Vai a Cattura Live</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsImportOpen(true)}
                        className="inline-flex items-center gap-2 rounded-md border border-slate-700 bg-[#07090E] px-4 py-2 text-xs font-medium text-slate-200 hover:border-slate-600"
                      >
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Importa Log CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRestoreDemos}
                        className="inline-flex items-center gap-2 rounded-md border border-slate-800 bg-[#07090E] px-4 py-2 text-xs font-medium text-slate-400 hover:text-slate-200"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Carica Demo</span>
                      </button>
                    </div>
                  </section>
                ) : (
                  <>
                    {/* Session Header Bar */}
                    <section className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
                      <div>
                        <div className="flex items-center gap-2">
                          {editingTitle ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleSaveRename();
                              }}
                              className="flex items-center gap-2"
                            >
                              <input
                                type="text"
                                value={draftTitle}
                                onChange={(e) => setDraftTitle(e.target.value)}
                                aria-label="Nuovo nome sessione"
                                autoFocus
                                className="rounded border border-cyan-500 bg-[#0F141E] px-2.5 py-1 text-lg font-bold text-slate-100 focus:outline-none"
                              />
                              <button
                                type="submit"
                                className="rounded bg-cyan-500 px-2.5 py-1 text-xs font-semibold text-slate-950"
                              >
                                Salva
                              </button>
                            </form>
                          ) : (
                            <>
                              <h1 className="text-2xl font-bold tracking-tight text-slate-100 text-balance">
                                {activeSession.gameTitle}
                              </h1>
                              <button
                                type="button"
                                onClick={() => {
                                  setDraftTitle(activeSession.gameTitle);
                                  setEditingTitle(true);
                                }}
                                aria-label={`Rinomina ${activeSession.gameTitle}`}
                                className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span>{activeSession.presetLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{activeSession.resolution}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            Durata {formatDuration(activeSession.stats.durationSec)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {activeSession.stats.totalFrames.toLocaleString('it-IT')} frame
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleExportCsv(activeSession)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-[#0F141E] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-700 hover:text-white whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Esporta CSV</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportJson(activeSession)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-[#0F141E] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-700 hover:text-white whitespace-nowrap"
                        >
                          <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Report JSON</span>
                        </button>
                      </div>
                    </section>

                    <KpiStrip stats={activeSession.stats} />

                    <TimeSeriesChart
                      key={activeSession.id}
                      samples={activeSession.samples}
                      stats={activeSession.stats}
                    />

                    <DistributionCharts
                      samples={activeSession.samples}
                      stats={activeSession.stats}
                    />
                  </>
                )}
              </>
            )}
          </main>
        </div>
      )}

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImportSession={handleImportSession}
      />
    </div>
  );
}
