import type {
  FrameSample,
  GameSession,
  ResourceSample,
  ResourceUsageSummary,
} from '../types/telemetry';
import { computeSessionStats } from './metrics';

/**
 * Deterministic pseudo-random generator so initial demo sessions are identical
 * across reloads and tests.
 */
function createSeededRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function generateRealisticSessionSamples(params: {
  seed: number;
  durationSec: number;
  baseFps: number;
  varianceFps: number;
  dipWindows: Array<{ atSec: number; spanSec: number; dropFps: number }>;
  stutterTimestamps: number[];
}): FrameSample[] {
  const rng = createSeededRng(params.seed);
  const samples: FrameSample[] = [];
  let t = 0;

  while (t < params.durationSec) {
    const wave = Math.sin(t * 0.28) * (params.varianceFps * 0.55) + Math.cos(t * 0.11) * (params.varianceFps * 0.35);
    let targetFps = params.baseFps + wave + (rng() - 0.5) * params.varianceFps * 0.6;

    for (const dip of params.dipWindows) {
      const dist = Math.abs(t - dip.atSec);
      if (dist < dip.spanSec) {
        const factor = 1 - dist / dip.spanSec;
        targetFps -= dip.dropFps * factor;
      }
    }

    targetFps = Math.max(18, targetFps);
    let ft = 1000 / targetFps;

    // Micro shader / asset streaming spikes
    for (const st of params.stutterTimestamps) {
      if (Math.abs(t - st) < 0.04) {
        ft += 18 + rng() * 24;
      }
    }

    const fps = 1000 / ft;
    samples.push({
      t: Math.round(t * 1000) / 1000,
      ft: Math.round(ft * 100) / 100,
      fps: Math.round(fps * 10) / 10,
    });

    t += ft / 1000;
  }

  return samples;
}

function generateRealisticResources(params: {
  seed: number;
  processName: string;
  durationSec: number;
  baseGameCpu: number;
  baseBgCpu: number;
  baseGameRamMb: number;
  baseBgRamMb: number;
  totalRamMb: number;
  baseGameGpu: number;
  baseBgGpu: number;
  baseGameVramMb: number;
  totalVramMb: number;
}): ResourceUsageSummary {
  const rng = createSeededRng(params.seed + 911);
  const history: ResourceSample[] = [];
  const step = 2;

  for (let t = 0; t <= params.durationSec; t += step) {
    const wave = Math.sin(t * 0.22) * 5.2 + Math.cos(t * 0.09) * 3.1;
    const gameCpu = Math.max(4, Math.min(92, params.baseGameCpu + wave + (rng() - 0.5) * 4.5));
    const bgCpu = Math.max(3, Math.min(26, params.baseBgCpu + (rng() - 0.5) * 2.8));
    const totalCpu = Math.min(100, gameCpu + bgCpu);

    const ramDrift = (t / params.durationSec) * 420 + Math.sin(t * 0.14) * 140;
    const gameRam = Math.max(512, Math.round(params.baseGameRamMb + ramDrift));
    const bgRam = Math.round(params.baseBgRamMb + (rng() - 0.5) * 180);
    const totalRamUsed = Math.min(params.totalRamMb - 512, gameRam + bgRam);

    const gameGpu = Math.max(8, Math.min(96, params.baseGameGpu + wave * 0.8 + (rng() - 0.5) * 3.5));
    const bgGpu = Math.max(1, Math.min(10, params.baseBgGpu + (rng() - 0.5) * 1.5));
    const totalGpu = Math.min(100, gameGpu + bgGpu);
    const gameVram = Math.min(params.totalVramMb - 400, Math.round(params.baseGameVramMb + ramDrift * 0.35));

    history.push({
      t,
      processCpuPct: Math.round(gameCpu * 10) / 10,
      totalCpuPct: Math.round(totalCpu * 10) / 10,
      processRamMb: gameRam,
      totalRamUsedMb: totalRamUsed,
      totalRamMb: params.totalRamMb,
      processGpuPct: Math.round(gameGpu * 10) / 10,
      totalGpuPct: Math.round(totalGpu * 10) / 10,
      processVramMb: gameVram,
      totalVramMb: params.totalVramMb,
    });
  }

  const last = history[history.length - 1];
  const avgProcCpu = history.reduce((acc, s) => acc + s.processCpuPct, 0) / history.length;
  const avgTotCpu = history.reduce((acc, s) => acc + s.totalCpuPct, 0) / history.length;
  const peakProcCpu = Math.max(...history.map((s) => s.processCpuPct));
  const peakProcRam = Math.max(...history.map((s) => s.processRamMb));

  return {
    enabled: true,
    processName: params.processName,
    processPidCount: 1,
    processCpuPct: last.processCpuPct,
    avgProcessCpuPct: Math.round(avgProcCpu * 10) / 10,
    peakProcessCpuPct: Math.round(peakProcCpu * 10) / 10,
    totalCpuPct: last.totalCpuPct,
    avgTotalCpuPct: Math.round(avgTotCpu * 10) / 10,
    processRamMb: last.processRamMb,
    peakProcessRamMb: peakProcRam,
    totalRamUsedMb: last.totalRamUsedMb,
    totalRamMb: params.totalRamMb,
    totalRamPct: Math.round((last.totalRamUsedMb / params.totalRamMb) * 1000) / 10,
    processGpuPct: last.processGpuPct,
    totalGpuPct: last.totalGpuPct,
    processVramMb: last.processVramMb,
    totalVramUsedMb: last.processVramMb ? last.processVramMb + 860 : null,
    totalVramMb: params.totalVramMb,
    collectorSource: 'Preset Telemetria Sistema',
    history,
  };
}

export function createDemoSessions(): GameSession[] {
  const cpSamples = generateRealisticSessionSamples({
    seed: 2077,
    durationSec: 120,
    baseFps: 94,
    varianceFps: 18,
    dipWindows: [
      { atSec: 28, spanSec: 9, dropFps: 26 },
      { atSec: 64, spanSec: 12, dropFps: 31 },
      { atSec: 98, spanSec: 7, dropFps: 22 },
    ],
    stutterTimestamps: [14.2, 29.5, 63.8, 66.1, 89.4],
  });

  const csSamples = generateRealisticSessionSamples({
    seed: 7355,
    durationSec: 90,
    baseFps: 215,
    varianceFps: 32,
    dipWindows: [
      { atSec: 22, spanSec: 5, dropFps: 52 },
      { atSec: 54, spanSec: 6, dropFps: 45 },
    ],
    stutterTimestamps: [22.4, 55.1],
  });

  const erSamples = generateRealisticSessionSamples({
    seed: 4410,
    durationSec: 90,
    baseFps: 59.5,
    varianceFps: 3.2,
    dipWindows: [
      { atSec: 36, spanSec: 8, dropFps: 14 },
      { atSec: 71, spanSec: 5, dropFps: 16 },
    ],
    stutterTimestamps: [12.1, 36.4, 37.9, 71.2],
  });

  return [
    {
      id: 'demo-cyberpunk-2077',
      gameTitle: 'Cyberpunk 2077',
      presetLabel: 'Ultra · DLSS Bilanciato',
      resolution: '2560×1440',
      createdAt: '2026-12-17T21:40:00.000Z',
      source: 'demo-preset',
      samples: cpSamples,
      stats: computeSessionStats(cpSamples),
      resources: generateRealisticResources({
        seed: 2077,
        processName: 'Cyberpunk2077.exe',
        durationSec: 120,
        baseGameCpu: 46.5,
        baseBgCpu: 14.2,
        baseGameRamMb: 9840,
        baseBgRamMb: 8650,
        totalRamMb: 32768,
        baseGameGpu: 89.0,
        baseBgGpu: 5.5,
        baseGameVramMb: 8960,
        totalVramMb: 12288,
      }),
    },
    {
      id: 'demo-cs2',
      gameTitle: 'Counter-Strike 2',
      presetLabel: 'Competitivo · Basso/Medio',
      resolution: '1920×1080',
      createdAt: '2026-12-17T19:15:00.000Z',
      source: 'demo-preset',
      samples: csSamples,
      stats: computeSessionStats(csSamples),
      resources: generateRealisticResources({
        seed: 7355,
        processName: 'cs2.exe',
        durationSec: 90,
        baseGameCpu: 54.0,
        baseBgCpu: 11.5,
        baseGameRamMb: 5280,
        baseBgRamMb: 7940,
        totalRamMb: 32768,
        baseGameGpu: 72.0,
        baseBgGpu: 4.5,
        baseGameVramMb: 4480,
        totalVramMb: 12288,
      }),
    },
    {
      id: 'demo-elden-ring',
      gameTitle: 'Elden Ring',
      presetLabel: 'Massimo · Cap 60 FPS',
      resolution: '2560×1440',
      createdAt: '2026-12-16T22:05:00.000Z',
      source: 'demo-preset',
      samples: erSamples,
      stats: computeSessionStats(erSamples),
      resources: generateRealisticResources({
        seed: 4410,
        processName: 'eldenring.exe',
        durationSec: 90,
        baseGameCpu: 31.5,
        baseBgCpu: 12.8,
        baseGameRamMb: 7620,
        baseBgRamMb: 8220,
        totalRamMb: 32768,
        baseGameGpu: 68.5,
        baseBgGpu: 5.0,
        baseGameVramMb: 6320,
        totalVramMb: 12288,
      }),
    },
  ];
}
