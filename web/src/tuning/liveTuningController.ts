import {
  DEFAULT_LIVE_TUNING,
  mergeLiveTuning,
  sanitizeLiveTuning,
  type LiveTuning,
} from './tuningSchema.ts';

export interface TuningController {
  getCurrent(): LiveTuning;
  getDefaults(): LiveTuning;
  apply(partial: Partial<LiveTuning>): LiveTuning;
  reset(): LiveTuning;
  subscribe(listener: (tuning: LiveTuning) => void): () => void;
}

let activeController: TuningController | null = null;

export function registerLiveTuningController(controller: TuningController): void {
  activeController = controller;
}

export function getLiveTuningController(): TuningController | null {
  return activeController;
}

export function createLiveTuningController(
  onApply: (tuning: LiveTuning) => void,
  initial?: Partial<LiveTuning>,
): TuningController {
  let current: LiveTuning = mergeLiveTuning(initial);
  const listeners = new Set<(tuning: LiveTuning) => void>();

  const commit = (next: LiveTuning): LiveTuning => {
    current = next;
    onApply(current);
    const snapshot = { ...current };
    for (const listener of listeners) {
      listener(snapshot);
    }
    return snapshot;
  };

  return {
    getCurrent(): LiveTuning {
      return { ...current };
    },
    getDefaults(): LiveTuning {
      return { ...DEFAULT_LIVE_TUNING };
    },
    apply(partial: Partial<LiveTuning>): LiveTuning {
      const clean = sanitizeLiveTuning(partial);
      return commit({ ...current, ...clean });
    },
    reset(): LiveTuning {
      return commit({ ...DEFAULT_LIVE_TUNING });
    },
    subscribe(listener: (tuning: LiveTuning) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export async function fetchRemoteLiveTuning(
  endpoint = '/api/tuning',
  timeoutMs = 1800,
): Promise<Partial<LiveTuning> | null> {
  if (typeof fetch !== 'function') return null;
  const abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    abort && timeoutMs > 0
      ? setTimeout(() => {
          abort.abort();
        }, timeoutMs)
      : null;

  try {
    const res = await fetch(endpoint, {
      cache: 'no-store',
      ...(abort ? { signal: abort.signal } : {}),
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return null;
    const raw: unknown = await res.json();
    const payload =
      raw && typeof raw === 'object' && !Array.isArray(raw) && 'tuning' in raw
        ? (raw as { tuning?: unknown }).tuning
        : raw;
    const sanitized = sanitizeLiveTuning(payload);
    return Object.keys(sanitized).length > 0 ? sanitized : null;
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
