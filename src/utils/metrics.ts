import type {
  FrameSample,
  GameSession,
  HistogramBucket,
  SessionStats,
} from '../types/telemetry';

export const EMPTY_STATS: SessionStats = {
  totalFrames: 0,
  durationSec: 0,
  avgFps: 0,
  minFps: 0,
  maxFps: 0,
  medianFps: 0,
  onePercentLow: 0,
  zeroOnePercentLow: 0,
  avgFrameTimeMs: 0,
  minFrameTimeMs: 0,
  maxFrameTimeMs: 0,
  p50FrameTimeMs: 0,
  p95FrameTimeMs: 0,
  p99FrameTimeMs: 0,
  p999FrameTimeMs: 0,
  stdDevMs: 0,
  stutterCount: 0,
  stutterPercent: 0,
};

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function percentileSortedAsc(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (p / 100) * (sortedAsc.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  const frac = idx - lo;
  return sortedAsc[lo] * (1 - frac) + sortedAsc[hi] * frac;
}

/**
 * Computes time-weighted low percentile FPS (1% Low / 0.1% Low) matching
 * CapFrameX / PresentMon methodology: accumulates slowest frames until
 * cumulative frame time reaches fraction * totalTimeMs.
 */
function computeLowPercentileFps(
  sortedFtDesc: number[],
  totalTimeMs: number,
  fraction: number
): number {
  if (sortedFtDesc.length === 0 || totalTimeMs <= 0) return 0;
  const targetMs = totalTimeMs * fraction;
  let accMs = 0;
  let count = 0;
  for (let i = 0; i < sortedFtDesc.length; i++) {
    accMs += sortedFtDesc[i];
    count++;
    if (accMs >= targetMs) break;
  }
  const meanSlowFt = accMs / Math.max(1, count);
  return meanSlowFt > 0 ? 1000 / meanSlowFt : 0;
}

export function computeSessionStats(samples: FrameSample[]): SessionStats {
  if (samples.length === 0) return { ...EMPTY_STATS };

  const valid = samples.filter(
    (s) => Number.isFinite(s.ft) && s.ft > 0 && Number.isFinite(s.fps) && s.fps > 0
  );
  if (valid.length === 0) return { ...EMPTY_STATS };

  let totalFtMs = 0;
  let minFt = Infinity;
  let maxFt = -Infinity;

  const ftValues = new Array<number>(valid.length);
  for (let i = 0; i < valid.length; i++) {
    const ft = valid[i].ft;
    ftValues[i] = ft;
    totalFtMs += ft;
    if (ft < minFt) minFt = ft;
    if (ft > maxFt) maxFt = ft;
  }

  const avgFt = totalFtMs / valid.length;
  const avgFps = 1000 / avgFt;
  const minFps = 1000 / maxFt;
  const maxFps = 1000 / minFt;

  const sortedAsc = [...ftValues].sort((a, b) => a - b);
  const sortedDesc = [...sortedAsc].reverse();

  const p50Ft = percentileSortedAsc(sortedAsc, 50);
  const p95Ft = percentileSortedAsc(sortedAsc, 95);
  const p99Ft = percentileSortedAsc(sortedAsc, 99);
  const p999Ft = percentileSortedAsc(sortedAsc, 99.9);

  const onePercentLow = computeLowPercentileFps(sortedDesc, totalFtMs, 0.01);
  const zeroOnePercentLow = computeLowPercentileFps(sortedDesc, totalFtMs, 0.001);

  let varianceSum = 0;
  let stutterCount = 0;
  const stutterThreshold = Math.max(avgFt * 2.1, 28);

  for (let i = 0; i < ftValues.length; i++) {
    const diff = ftValues[i] - avgFt;
    varianceSum += diff * diff;
    if (ftValues[i] > stutterThreshold) {
      stutterCount++;
    }
  }

  const stdDevMs = Math.sqrt(varianceSum / ftValues.length);
  const durationSec =
    valid.length > 1
      ? Math.max(totalFtMs / 1000, valid[valid.length - 1].t - valid[0].t)
      : totalFtMs / 1000;

  return {
    totalFrames: valid.length,
    durationSec: round1(durationSec),
    avgFps: round1(avgFps),
    minFps: round1(minFps),
    maxFps: round1(maxFps),
    medianFps: round1(p50Ft > 0 ? 1000 / p50Ft : 0),
    onePercentLow: round1(onePercentLow),
    zeroOnePercentLow: round1(zeroOnePercentLow),
    avgFrameTimeMs: round2(avgFt),
    minFrameTimeMs: round2(minFt),
    maxFrameTimeMs: round2(maxFt),
    p50FrameTimeMs: round2(p50Ft),
    p95FrameTimeMs: round2(p95Ft),
    p99FrameTimeMs: round2(p99Ft),
    p999FrameTimeMs: round2(p999Ft),
    stdDevMs: round2(stdDevMs),
    stutterCount,
    stutterPercent: round2((stutterCount / valid.length) * 100),
  };
}

export function buildHistogram(samples: FrameSample[]): HistogramBucket[] {
  const definitions: Array<{
    id: string;
    label: string;
    minFps: number;
    maxFps: number | null;
    tier: HistogramBucket['tier'];
  }> = [
    { id: 'lt30', label: '< 30 FPS', minFps: 0, maxFps: 30, tier: 'critical' },
    { id: '30-59', label: '30–59 FPS', minFps: 30, maxFps: 60, tier: 'low' },
    { id: '60-89', label: '60–89 FPS', minFps: 60, maxFps: 90, tier: 'playable' },
    { id: '90-119', label: '90–119 FPS', minFps: 90, maxFps: 120, tier: 'smooth' },
    { id: '120-143', label: '120–143 FPS', minFps: 120, maxFps: 144, tier: 'high' },
    { id: '144plus', label: '144+ FPS', minFps: 144, maxFps: null, tier: 'competitive' },
  ];

  const counts = new Array<number>(definitions.length).fill(0);
  const timeSums = new Array<number>(definitions.length).fill(0);
  let totalTimeMs = 0;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!Number.isFinite(s.fps) || s.fps <= 0 || !Number.isFinite(s.ft) || s.ft <= 0) {
      continue;
    }
    totalTimeMs += s.ft;
    for (let b = 0; b < definitions.length; b++) {
      const def = definitions[b];
      if (s.fps >= def.minFps && (def.maxFps === null || s.fps < def.maxFps)) {
        counts[b]++;
        timeSums[b] += s.ft;
        break;
      }
    }
  }

  return definitions.map((def, idx) => ({
    ...def,
    frameCount: counts[idx],
    timePercent: totalTimeMs > 0 ? round1((timeSums[idx] / totalTimeMs) * 100) : 0,
  }));
}

/**
 * Min-Max bucket downsampler for high-frequency frame series.
 * Guarantees that both FPS drops (highest ft) and FPS peaks (lowest ft)
 * within every bucket are preserved without smoothing spikes out.
 */
export function downsampleTimeSeries(
  samples: FrameSample[],
  maxPoints: number
): FrameSample[] {
  if (samples.length <= maxPoints || maxPoints < 4) {
    return samples;
  }

  const bucketCount = Math.floor(maxPoints / 2);
  const bucketSize = samples.length / bucketCount;
  const result: FrameSample[] = [];

  for (let b = 0; b < bucketCount; b++) {
    const start = Math.floor(b * bucketSize);
    const end = Math.min(samples.length, Math.floor((b + 1) * bucketSize));
    if (start >= end) continue;

    let minFpsSample = samples[start];
    let maxFpsSample = samples[start];

    for (let i = start + 1; i < end; i++) {
      const cur = samples[i];
      if (cur.fps < minFpsSample.fps) minFpsSample = cur;
      if (cur.fps > maxFpsSample.fps) maxFpsSample = cur;
    }

    if (minFpsSample === maxFpsSample) {
      result.push(minFpsSample);
    } else if (minFpsSample.t <= maxFpsSample.t) {
      result.push(minFpsSample, maxFpsSample);
    } else {
      result.push(maxFpsSample, minFpsSample);
    }
  }

  return result;
}

export interface ParsedTelemetryResult {
  samples: FrameSample[];
  detectedFormat: string;
  suggestedTitle: string;
}

/**
 * Parses CSV or JSON logs from PresentMon, MSI Afterburner / RTSS,
 * CapFrameX, MangoHud, or generic FPS/FrameTime CSV exports.
 */
export function parseTelemetryLog(
  rawText: string,
  fileName = 'session.csv'
): ParsedTelemetryResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Il file o il testo inserito è vuoto.');
  }

  const baseTitle = fileName
    .replace(/\.(csv|json|hml|txt|log)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();

  // Attempt JSON parsing first (CapFrameX or FramePulse export)
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      // FramePulse native JSON
      if (Array.isArray(parsed?.samples)) {
        const samples = normalizeSamples(parsed.samples);
        if (samples.length > 0) {
          return {
            samples,
            detectedFormat: 'FramePulse JSON',
            suggestedTitle: parsed.gameTitle || baseTitle || 'Sessione Importata',
          };
        }
      }
      // CapFrameX format
      const cfxRun = parsed?.Runs?.[0]?.CaptureData;
      if (Array.isArray(cfxRun?.MsBetweenPresents)) {
        const ftArr: number[] = cfxRun.MsBetweenPresents;
        const timeArr: number[] | undefined = cfxRun.TimeInSeconds;
        let tAcc = 0;
        const samples: FrameSample[] = [];
        for (let i = 0; i < ftArr.length; i++) {
          const ft = Number(ftArr[i]);
          if (!Number.isFinite(ft) || ft <= 0) continue;
          const t = timeArr && Number.isFinite(timeArr[i]) ? Number(timeArr[i]) : tAcc;
          tAcc += ft / 1000;
          samples.push({ t: round2(t), ft: round2(ft), fps: round1(1000 / ft) });
        }
        if (samples.length > 0) {
          return {
            samples,
            detectedFormat: 'CapFrameX JSON',
            suggestedTitle:
              parsed?.Info?.GameName || parsed?.Info?.ProcessName || baseTitle || 'CapFrameX Capture',
          };
        }
      }
      // Generic array of numbers or objects
      if (Array.isArray(parsed)) {
        const samples = normalizeSamples(parsed);
        if (samples.length > 0) {
          return {
            samples,
            detectedFormat: 'JSON Array',
            suggestedTitle: baseTitle || 'Sessione JSON',
          };
        }
      }
    } catch {
      // Fall through to CSV parser if invalid JSON
    }
  }

  // CSV / Delimited parser
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (lines.length === 0) {
    throw new Error('Nessuna riga valida trovata nel file.');
  }

  const delimiter = detectDelimiter(lines[0]);
  const firstCols = splitCsvLine(lines[0], delimiter);
  const hasHeader = firstCols.some((c) => Number.isNaN(Number(c)));

  let timeIdx = -1;
  let ftIdx = -1;
  let fpsIdx = -1;
  let detectedFormat = 'CSV Generico';
  let startRow = 0;

  if (hasHeader) {
    startRow = 1;
    const lowerCols = firstCols.map((c) => c.toLowerCase().replace(/["'\s]/g, ''));

    lowerCols.forEach((col, i) => {
      if (
        timeIdx === -1 &&
        (col === 't' ||
          col === 'time' ||
          col === 'timeinseconds' ||
          col === 'timestamp' ||
          col === 'elapsed')
      ) {
        timeIdx = i;
      }
      if (
        ftIdx === -1 &&
        (col === 'msbetweenpresents' ||
          col === 'frametime' ||
          col === 'frametime_ms' ||
          col === 'frametimems' ||
          col === 'ft' ||
          col === 'ms')
      ) {
        ftIdx = i;
      }
      if (
        fpsIdx === -1 &&
        (col === 'fps' ||
          col === 'framerate' ||
          col === 'avgfps' ||
          col === 'instantfps')
      ) {
        fpsIdx = i;
      }
    });

    if (lowerCols.includes('msbetweenpresents')) {
      detectedFormat = 'PresentMon CSV';
    } else if (lowerCols.includes('frametime') && lowerCols.includes('framerate')) {
      detectedFormat = 'MSI Afterburner / RTSS';
    } else if (lowerCols.includes('frametime_ms')) {
      detectedFormat = 'MangoHud CSV';
    }
  } else {
    // Headerless numeric CSV: 1 column = FPS or FrameTime? Guess >120 or <= 2 cols
    if (firstCols.length >= 2) {
      timeIdx = 0;
      fpsIdx = 1;
    } else {
      fpsIdx = 0;
    }
  }

  if (ftIdx === -1 && fpsIdx === -1) {
    throw new Error(
      'Colonne FPS o Frame Time non riconosciute. Assicurati che il CSV contenga intestazioni come "fps", "frametime" o "MsBetweenPresents".'
    );
  }

  const samples: FrameSample[] = [];
  let tAcc = 0;
  let baseTime: number | null = null;

  for (let r = startRow; r < lines.length; r++) {
    const cols = splitCsvLine(lines[r], delimiter);
    if (cols.length === 0) continue;

    let ft = ftIdx >= 0 ? parseFloat(cols[ftIdx]) : NaN;
    let fps = fpsIdx >= 0 ? parseFloat(cols[fpsIdx]) : NaN;

    if (Number.isFinite(ft) && ft > 0 && (!Number.isFinite(fps) || fps <= 0)) {
      fps = 1000 / ft;
    } else if (Number.isFinite(fps) && fps > 0 && (!Number.isFinite(ft) || ft <= 0)) {
      ft = 1000 / fps;
    }

    if (!Number.isFinite(ft) || ft <= 0 || !Number.isFinite(fps) || fps <= 0) {
      continue;
    }

    let t = tAcc;
    if (timeIdx >= 0) {
      const parsedT = parseFloat(cols[timeIdx]);
      if (Number.isFinite(parsedT)) {
        if (baseTime === null) baseTime = parsedT;
        t = parsedT - baseTime;
      }
    }
    tAcc += ft / 1000;

    samples.push({
      t: round2(t),
      ft: round2(ft),
      fps: round1(fps),
    });
  }

  if (samples.length < 2) {
    throw new Error('Dati insufficienti: servono almeno 2 campioni validi.');
  }

  return {
    samples,
    detectedFormat,
    suggestedTitle: baseTitle || 'Sessione Importata',
  };
}

function detectDelimiter(line: string): string {
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = 0;
  for (const sep of candidates) {
    const count = line.split(sep).length;
    if (count > bestCount) {
      bestCount = count;
      best = sep;
    }
  }
  return best;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  return line.split(delimiter).map((part) => part.replace(/^["']|["']$/g, '').trim());
}

function normalizeSamples(raw: unknown[]): FrameSample[] {
  const out: FrameSample[] = [];
  let tAcc = 0;
  for (const item of raw) {
    if (typeof item === 'number' && Number.isFinite(item) && item > 0) {
      const fps = item;
      const ft = 1000 / fps;
      out.push({ t: round2(tAcc), ft: round2(ft), fps: round1(fps) });
      tAcc += ft / 1000;
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const rawFt = Number(rec.ft ?? rec.frametime ?? rec.frameTime ?? rec.ms);
      const rawFps = Number(rec.fps ?? rec.framerate);
      const rawT = Number(rec.t ?? rec.time ?? rec.timestamp);
      let ft = Number.isFinite(rawFt) && rawFt > 0 ? rawFt : NaN;
      let fps = Number.isFinite(rawFps) && rawFps > 0 ? rawFps : NaN;
      if (Number.isFinite(ft) && !Number.isFinite(fps)) fps = 1000 / ft;
      if (Number.isFinite(fps) && !Number.isFinite(ft)) ft = 1000 / fps;
      if (!Number.isFinite(ft) || !Number.isFinite(fps) || ft <= 0 || fps <= 0) continue;
      const t = Number.isFinite(rawT) && rawT >= 0 ? rawT : tAcc;
      tAcc += ft / 1000;
      out.push({ t: round2(t), ft: round2(ft), fps: round1(fps) });
    }
  }
  return out;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${seconds.toFixed(1)}s`;
}

export function sessionToCsv(session: GameSession): string {
  const header = 'time_sec,frametime_ms,fps\n';
  const rows = session.samples
    .map((s) => `${s.t.toFixed(3)},${s.ft.toFixed(2)},${s.fps.toFixed(1)}`)
    .join('\n');
  return header + rows;
}
