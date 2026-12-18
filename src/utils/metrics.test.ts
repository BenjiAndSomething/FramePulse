import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHistogram,
  computeSessionStats,
  downsampleTimeSeries,
  formatDuration,
  parseTelemetryLog,
  sessionToCsv,
} from './metrics';
import { createDemoSessions } from './sampleData';
import type { FrameSample } from '../types/telemetry';

test('computeSessionStats calculates exact min, max, avg and 1% low', () => {
  // 98 frames at 10ms (100 FPS) + 2 frames at 50ms (20 FPS)
  const samples: FrameSample[] = [];
  let t = 0;
  for (let i = 0; i < 98; i++) {
    samples.push({ t, ft: 10, fps: 100 });
    t += 0.01;
  }
  samples.push({ t, ft: 50, fps: 20 });
  t += 0.05;
  samples.push({ t, ft: 50, fps: 20 });

  const stats = computeSessionStats(samples);
  assert.equal(stats.totalFrames, 100);
  assert.equal(stats.minFps, 20);
  assert.equal(stats.maxFps, 100);
  // Total ft = 980 + 100 = 1080ms => avgFt = 10.8ms => avgFps = 1000 / 10.8 = 92.6
  assert.equal(stats.avgFrameTimeMs, 10.8);
  assert.equal(stats.avgFps, 92.6);
  // 1% of 1080ms = 10.8ms => slowest frame is 50ms => 1% low = 20 FPS
  assert.equal(stats.onePercentLow, 20);
  assert.equal(stats.stutterCount, 2);
});

test('computeSessionStats handles empty input safely', () => {
  const stats = computeSessionStats([]);
  assert.equal(stats.totalFrames, 0);
  assert.equal(stats.avgFps, 0);
  assert.equal(stats.minFps, 0);
  assert.equal(stats.maxFps, 0);
});

test('buildHistogram distributes frames across tiers and sums to ~100% time', () => {
  const samples: FrameSample[] = [
    { t: 0, ft: 40, fps: 25 },
    { t: 0.04, ft: 20, fps: 50 },
    { t: 0.06, ft: 12.5, fps: 80 },
    { t: 0.0725, ft: 10, fps: 100 },
    { t: 0.0825, ft: 7.5, fps: 133.3 },
    { t: 0.09, ft: 5, fps: 200 },
  ];
  const buckets = buildHistogram(samples);
  assert.equal(buckets.length, 6);
  assert.equal(buckets[0].frameCount, 1); // < 30
  assert.equal(buckets[1].frameCount, 1); // 30-59
  assert.equal(buckets[2].frameCount, 1); // 60-89
  assert.equal(buckets[3].frameCount, 1); // 90-119
  assert.equal(buckets[4].frameCount, 1); // 120-143
  assert.equal(buckets[5].frameCount, 1); // 144+
  const totalPct = buckets.reduce((acc, b) => acc + b.timePercent, 0);
  assert.ok(totalPct >= 99.5 && totalPct <= 100.5);
});

test('downsampleTimeSeries preserves min and max FPS extremes', () => {
  const samples: FrameSample[] = [];
  for (let i = 0; i < 500; i++) {
    let fps = 120;
    if (i === 123) fps = 18;
    if (i === 345) fps = 240;
    samples.push({ t: i * 0.01, ft: 1000 / fps, fps });
  }
  const downsampled = downsampleTimeSeries(samples, 60);
  assert.ok(downsampled.length <= 60);
  const minAfter = Math.min(...downsampled.map((s) => s.fps));
  const maxAfter = Math.max(...downsampled.map((s) => s.fps));
  assert.equal(minAfter, 18);
  assert.equal(maxAfter, 240);
});

test('parseTelemetryLog parses PresentMon CSV format', () => {
  const csv = [
    'Application,TimeInSeconds,MsBetweenPresents',
    'game.exe,0.000,8.33',
    'game.exe,0.008,16.67',
    'game.exe,0.025,10.00',
  ].join('\n');

  const res = parseTelemetryLog(csv, 'presentmon_run.csv');
  assert.equal(res.detectedFormat, 'PresentMon CSV');
  assert.equal(res.samples.length, 3);
  assert.equal(res.samples[0].ft, 8.33);
  assert.equal(res.samples[1].fps, 60);
});

test('parseTelemetryLog parses MSI Afterburner / RTSS CSV format', () => {
  const csv = [
    'Time;Framerate;Frametime',
    '0.0;144.0;6.94',
    '0.1;120.0;8.33',
    '0.2;60.0;16.67',
  ].join('\n');

  const res = parseTelemetryLog(csv, 'rtss_bench.csv');
  assert.equal(res.detectedFormat, 'MSI Afterburner / RTSS');
  assert.equal(res.samples.length, 3);
  assert.equal(res.samples[2].fps, 60);
});

test('parseTelemetryLog parses CapFrameX JSON format', () => {
  const json = JSON.stringify({
    Info: { GameName: 'Alan Wake 2' },
    Runs: [
      {
        CaptureData: {
          TimeInSeconds: [0.0, 0.016, 0.033],
          MsBetweenPresents: [16.0, 17.0, 20.0],
        },
      },
    ],
  });

  const res = parseTelemetryLog(json, 'aw2.json');
  assert.equal(res.detectedFormat, 'CapFrameX JSON');
  assert.equal(res.suggestedTitle, 'Alan Wake 2');
  assert.equal(res.samples.length, 3);
  assert.equal(res.samples[2].fps, 50);
});

test('createDemoSessions generates valid deterministic sessions and CSV export round-trips', () => {
  const demos = createDemoSessions();
  assert.equal(demos.length, 3);
  for (const d of demos) {
    assert.ok(d.stats.totalFrames > 100);
    assert.ok(d.stats.minFps <= d.stats.avgFps);
    assert.ok(d.stats.avgFps <= d.stats.maxFps);
  }
  const csvOut = sessionToCsv(demos[0]);
  const reimported = parseTelemetryLog(csvOut, 'roundtrip.csv');
  assert.equal(reimported.samples.length, demos[0].samples.length);
});

test('formatDuration formats seconds, minutes, and hours cleanly', () => {
  assert.equal(formatDuration(45.2), '45.2s');
  assert.equal(formatDuration(125), '2m 05s');
  assert.equal(formatDuration(3665), '1h 01m');
});
