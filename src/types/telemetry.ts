export type CaptureSource =
  | 'live-raf'
  | 'screen-capture'
  | 'local-agent'
  | 'imported-csv'
  | 'demo-preset';

export interface FrameSample {
  /** Elapsed seconds from start of session */
  t: number;
  /** Frame time in milliseconds */
  ft: number;
  /** Instantaneous FPS (1000 / ft) */
  fps: number;
}

export interface SessionStats {
  totalFrames: number;
  durationSec: number;
  avgFps: number;
  minFps: number;
  maxFps: number;
  medianFps: number;
  onePercentLow: number;
  zeroOnePercentLow: number;
  avgFrameTimeMs: number;
  minFrameTimeMs: number;
  maxFrameTimeMs: number;
  p50FrameTimeMs: number;
  p95FrameTimeMs: number;
  p99FrameTimeMs: number;
  p999FrameTimeMs: number;
  stdDevMs: number;
  stutterCount: number;
  stutterPercent: number;
}

export interface HistogramBucket {
  id: string;
  label: string;
  minFps: number;
  maxFps: number | null;
  frameCount: number;
  timePercent: number;
  tier: 'critical' | 'low' | 'playable' | 'smooth' | 'high' | 'competitive';
}

export interface GameSession {
  id: string;
  gameTitle: string;
  presetLabel: string;
  resolution: string;
  createdAt: string;
  source: CaptureSource;
  samples: FrameSample[];
  stats: SessionStats;
}

export interface ChartTimeWindow {
  startSec: number;
  endSec: number;
}
