import type { GameSession } from '../types/telemetry';
import { createDemoSessions } from './sampleData';
import { computeSessionStats, downsampleTimeSeries } from './metrics';

const STORAGE_KEY = 'framepulse_sessions_v1';
const ACTIVE_ID_KEY = 'framepulse_active_session_v1';
const MONITOR_RESOURCES_KEY = 'framepulse_monitor_resources_v1';
const MAX_STORED_SAMPLES_PER_SESSION = 12000;
const MAX_STORED_RESOURCE_SAMPLES = 600;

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
    const demos = createDemoSessions();
    const demoMap = new Map(demos.map((d) => [d.id, d]));
    return parsed.map((s: GameSession) => ({
      ...s,
      stats: s.stats?.totalFrames ? s.stats : computeSessionStats(s.samples || []),
      resources: s.resources ?? demoMap.get(s.id)?.resources,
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
      resources: s.resources
        ? {
            ...s.resources,
            history:
              s.resources.history.length > MAX_STORED_RESOURCE_SAMPLES
                ? s.resources.history.filter(
                    (_, idx) =>
                      idx === s.resources!.history.length - 1 ||
                      idx % Math.ceil(s.resources!.history.length / MAX_STORED_RESOURCE_SAMPLES) === 0
                  )
                : s.resources.history,
          }
        : undefined,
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

export function loadMonitorResourcesSetting(): boolean {
  try {
    const raw = localStorage.getItem(MONITOR_RESOURCES_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function saveMonitorResourcesSetting(enabled: boolean): void {
  try {
    localStorage.setItem(MONITOR_RESOURCES_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}
