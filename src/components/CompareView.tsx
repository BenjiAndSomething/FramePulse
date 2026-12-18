import React, { useMemo, useState } from 'react';
import type { GameSession } from '../types/telemetry';
import { formatDuration } from '../utils/metrics';

interface CompareViewProps {
  sessions: GameSession[];
}

export const CompareView: React.FC<CompareViewProps> = ({ sessions }) => {
  const [sessionAId, setSessionAId] = useState<string>(sessions[0]?.id ?? '');
  const [sessionBId, setSessionBId] = useState<string>(
    sessions[1]?.id ?? sessions[0]?.id ?? ''
  );

  const sessionA = useMemo(
    () => sessions.find((s) => s.id === sessionAId) ?? sessions[0] ?? null,
    [sessions, sessionAId]
  );
  const sessionB = useMemo(
    () => sessions.find((s) => s.id === sessionBId) ?? sessions[1] ?? sessions[0] ?? null,
    [sessions, sessionBId]
  );

  if (!sessionA || !sessionB) {
    return (
      <section className="rounded-lg border border-slate-800 bg-[#0F141E] p-8 text-center">
        <h2 className="text-base font-semibold text-slate-100">
          Confronto Sessioni Non Disponibile
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Servono almeno due sessioni registrate o importate per effettuare un confronto diretto.
        </p>
      </section>
    );
  }

  const rows: Array<{
    label: string;
    a: number;
    b: number;
    unit: string;
    higherIsBetter: boolean;
    decimals?: number;
  }> = [
    { label: 'FPS Medi (AVG)', a: sessionA.stats.avgFps, b: sessionB.stats.avgFps, unit: 'FPS', higherIsBetter: true },
    { label: 'FPS Minimi (MIN)', a: sessionA.stats.minFps, b: sessionB.stats.minFps, unit: 'FPS', higherIsBetter: true },
    { label: 'FPS Massimi (MAX)', a: sessionA.stats.maxFps, b: sessionB.stats.maxFps, unit: 'FPS', higherIsBetter: true },
    { label: '1% Low', a: sessionA.stats.onePercentLow, b: sessionB.stats.onePercentLow, unit: 'FPS', higherIsBetter: true },
    { label: '0.1% Low', a: sessionA.stats.zeroOnePercentLow, b: sessionB.stats.zeroOnePercentLow, unit: 'FPS', higherIsBetter: true },
    { label: 'Frame Time Medio', a: sessionA.stats.avgFrameTimeMs, b: sessionB.stats.avgFrameTimeMs, unit: 'ms', higherIsBetter: false, decimals: 2 },
    { label: 'Frame Time P99', a: sessionA.stats.p99FrameTimeMs, b: sessionB.stats.p99FrameTimeMs, unit: 'ms', higherIsBetter: false, decimals: 2 },
    { label: 'Stutter Rilevati', a: sessionA.stats.stutterPercent, b: sessionB.stats.stutterPercent, unit: '%', higherIsBetter: false, decimals: 2 },
  ];

  const barMetrics = [
    { label: 'AVG FPS', a: sessionA.stats.avgFps, b: sessionB.stats.avgFps },
    { label: 'MIN FPS', a: sessionA.stats.minFps, b: sessionB.stats.minFps },
    { label: 'MAX FPS', a: sessionA.stats.maxFps, b: sessionB.stats.maxFps },
    { label: '1% LOW', a: sessionA.stats.onePercentLow, b: sessionB.stats.onePercentLow },
  ];
  const barCeiling = Math.max(
    60,
    ...barMetrics.flatMap((m) => [m.a, m.b])
  );

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-slate-800/90 bg-[#0F141E] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h1 className="text-lg font-semibold text-slate-100">
              Confronto Prestazioni Tra Sessioni
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Valuta l&apos;impatto di driver, impostazioni grafiche o patch tra due acquisizioni.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label
              htmlFor="compare-session-a"
              className="block text-xs font-medium text-cyan-300 mb-1.5"
            >
              Sessione A (Riferimento)
            </label>
            <select
              id="compare-session-a"
              value={sessionA.id}
              onChange={(e) => setSessionAId(e.target.value)}
              className="w-full rounded-md border border-slate-800 bg-[#07090E] px-3 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.gameTitle} — {s.presetLabel} ({s.stats.avgFps.toFixed(0)} FPS)
                </option>
              ))}
            </select>
            <div className="mt-1.5 font-mono text-[11px] text-slate-400">
              {sessionA.resolution} · {formatDuration(sessionA.stats.durationSec)} · {sessionA.stats.totalFrames.toLocaleString('it-IT')} frame
            </div>
          </div>

          <div>
            <label
              htmlFor="compare-session-b"
              className="block text-xs font-medium text-amber-300 mb-1.5"
            >
              Sessione B (Confronto)
            </label>
            <select
              id="compare-session-b"
              value={sessionB.id}
              onChange={(e) => setSessionBId(e.target.value)}
              className="w-full rounded-md border border-slate-800 bg-[#07090E] px-3 py-2 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.gameTitle} — {s.presetLabel} ({s.stats.avgFps.toFixed(0)} FPS)
                </option>
              ))}
            </select>
            <div className="mt-1.5 font-mono text-[11px] text-slate-400">
              {sessionB.resolution} · {formatDuration(sessionB.stats.durationSec)} · {sessionB.stats.totalFrames.toLocaleString('it-IT')} frame
            </div>
          </div>
        </div>
      </section>

      {/* Visual Bar Comparison */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F141E] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4">
          <h2 className="text-base font-semibold text-slate-100">
            Grafico Comparativo Metriche Chiave
          </h2>
          <div className="flex items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 text-cyan-300">
              <span className="h-2.5 w-2.5 rounded-xs bg-cyan-400 inline-block" aria-hidden="true" />
              {sessionA.gameTitle}
            </span>
            <span className="inline-flex items-center gap-1.5 text-amber-300">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-400 inline-block" aria-hidden="true" />
              {sessionB.gameTitle}
            </span>
          </div>
        </div>

        <div className="space-y-4">
          {barMetrics.map((m) => (
            <div key={m.label} className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300">{m.label}</span>
                <span className="font-mono text-slate-400 tabular-nums">
                  A: <strong className="text-cyan-300">{m.a.toFixed(1)}</strong>
                  <span className="mx-2 text-slate-600">|</span>
                  B: <strong className="text-amber-300">{m.b.toFixed(1)}</strong>
                </span>
              </div>
              <div className="space-y-1">
                <div className="h-2.5 w-full rounded-sm bg-[#07090E] overflow-hidden">
                  <div
                    className="h-full bg-cyan-400"
                    style={{ width: `${(m.a / barCeiling) * 100}%` }}
                  />
                </div>
                <div className="h-2.5 w-full rounded-sm bg-[#07090E] overflow-hidden">
                  <div
                    className="h-full bg-amber-400"
                    style={{ width: `${(m.b / barCeiling) * 100}%` }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Detailed Delta Table */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F141E] p-5">
        <h2 className="text-base font-semibold text-slate-100 pb-3">
          Tabella Differenze (B rispetto ad A)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 font-medium">Metrica</th>
                <th className="py-2.5 font-medium text-right">Sessione A</th>
                <th className="py-2.5 font-medium text-right">Sessione B</th>
                <th className="py-2.5 font-medium text-right">Delta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {rows.map((r) => {
                const dec = r.decimals ?? 1;
                const diffPct = r.a > 0 ? ((r.b - r.a) / r.a) * 100 : 0;
                const improved = r.higherIsBetter ? r.b > r.a : r.b < r.a;
                const neutral = Math.abs(diffPct) < 0.5;
                const sign = diffPct > 0 ? '+' : '';
                return (
                  <tr key={r.label} className="hover:bg-slate-800/25">
                    <td className="py-2.5 font-sans text-slate-200">{r.label}</td>
                    <td className="py-2.5 text-right text-cyan-300">
                      {r.a.toFixed(dec)} {r.unit}
                    </td>
                    <td className="py-2.5 text-right text-amber-300">
                      {r.b.toFixed(dec)} {r.unit}
                    </td>
                    <td
                      className={`py-2.5 text-right font-semibold ${
                        neutral
                          ? 'text-slate-400'
                          : improved
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {sign}
                      {diffPct.toFixed(1)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
