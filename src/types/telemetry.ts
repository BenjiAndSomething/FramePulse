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

export interface ResourceSample {
  /** Elapsed seconds from start of session */
  t: number;
  processCpuPct: number;
  totalCpuPct: number;
  processRamMb: number;
  totalRamUsedMb: number;
  totalRamMb: number;
  processGpuPct?: number | null;
  totalGpuPct?: number | null;
  processVramMb?: number | null;
  totalVramMb?: number | null;
}

export interface ResourceUsageSummary {
  enabled: boolean;
  processName: string;
  processPidCount: number;
  processCpuPct: number;
  avgProcessCpuPct: number;
  peakProcessCpuPct: number;
  totalCpuPct: number;
  avgTotalCpuPct: number;
  processRamMb: number;
  peakProcessRamMb: number;
  totalRamUsedMb: number;
  totalRamMb: number;
  totalRamPct: number;
  processGpuPct?: number | null;
  totalGpuPct?: number | null;
  processVramMb?: number | null;
  totalVramUsedMb?: number | null;
  totalVramMb?: number | null;
  collectorSource?: string;
  history: ResourceSample[];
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
  resources?: ResourceUsageSummary;
}

export interface ChartTimeWindow {
  startSec: number;
  endSec: number;
}
