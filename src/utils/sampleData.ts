import type { FrameSample, GameSession } from '../types/telemetry';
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
    },
  ];
}
