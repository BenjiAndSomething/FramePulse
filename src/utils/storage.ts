import type { GameSession } from '../types/telemetry';
import { createDemoSessions } from './sampleData';
import { computeSessionStats, downsampleTimeSeries } from './metrics';

const STORAGE_KEY = 'framepulse_sessions_v1';
const ACTIVE_ID_KEY = 'framepulse_active_session_v1';
const MAX_STORED_SAMPLES_PER_SESSION = 12000;

export function loadSessions(): GameSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const demos = createDemoSessions();
      saveSessions(demos);
      return demos;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return createDemoSessions();
    }
    return parsed.map((s: GameSession) => ({
      ...s,
      stats: s.stats?.totalFrames ? s.stats : computeSessionStats(s.samples || []),
    }));
  } catch {
    return createDemoSessions();
  }
}

export function saveSessions(sessions: GameSession[]): void {
  try {
    // Keep serialized footprint lightweight by bounding stored sample density per session
    const compact = sessions.map((s) => ({
      ...s,
      samples:
        s.samples.length > MAX_STORED_SAMPLES_PER_SESSION
          ? downsampleTimeSeries(s.samples, MAX_STORED_SAMPLES_PER_SESSION)
          : s.samples,
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadActiveSessionId(sessions: GameSession[]): string | null {
  try {
    const saved = localStorage.getItem(ACTIVE_ID_KEY);
    if (saved && sessions.some((s) => s.id === saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  return sessions[0]?.id ?? null;
}

export function saveActiveSessionId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_ID_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_ID_KEY);
    }
  } catch {
    // ignore
  }
}
