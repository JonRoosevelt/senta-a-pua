import { list, put } from '@vercel/blob';
import { sanitizeLiveTuning, type LiveTuning } from '../src/tuning/tuningSchema.ts';
import { verifyAdminSession } from './_auth.ts';
import {
  headerValue,
  parseJsonBody,
  readQueryParam,
  sendJson,
  type ApiHandler,
  type ApiRequestLike,
  type ApiResponseLike,
} from './_http.ts';

export const TUNING_BLOB_PATHNAME = 'live-tuning.json';

export interface TuningSnapshot {
  tuning: Partial<LiveTuning>;
  updatedAt: string | null;
}

export interface TuningStore {
  read(): Promise<TuningSnapshot>;
  write(snapshot: TuningSnapshot): Promise<void>;
}

export interface TuningHandlerOptions {
  store?: TuningStore;
  getSessionSecret?: () => string | undefined;
  blobConfigured?: () => boolean;
  now?: () => Date;
}

export const EMPTY_TUNING: TuningSnapshot = { tuning: {}, updatedAt: null };

export function isBlobConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

export function normalizeStoredSnapshot(raw: unknown): TuningSnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { tuning: {}, updatedAt: null };
  }
  const obj = raw as Record<string, unknown>;
  const tuning = sanitizeLiveTuning(obj.tuning);
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.length > 0 ? obj.updatedAt : null;
  return { tuning, updatedAt };
}

export function createBlobTuningStore(): TuningStore {
  return {
    async read(): Promise<TuningSnapshot> {
      if (!isBlobConfigured()) return { tuning: {}, updatedAt: null };
      try {
        const result = await list({ prefix: TUNING_BLOB_PATHNAME, limit: 1 });
        const blob =
          result.blobs.find((entry) => entry.pathname === TUNING_BLOB_PATHNAME) ?? result.blobs[0];
        if (!blob) return { tuning: {}, updatedAt: null };
        const response = await fetch(blob.url, { cache: 'no-store' });
        if (!response.ok) return { tuning: {}, updatedAt: null };
        const raw: unknown = await response.json();
        return normalizeStoredSnapshot(raw);
      } catch {
        return { tuning: {}, updatedAt: null };
      }
    },
    async write(snapshot: TuningSnapshot): Promise<void> {
      await put(TUNING_BLOB_PATHNAME, JSON.stringify(snapshot), {
        addRandomSuffix: false,
        allowOverwrite: true,
        access: 'public',
        contentType: 'application/json',
      });
    },
  };
}

export function createTuningHandler(options: TuningHandlerOptions = {}): ApiHandler {
  const store = options.store ?? createBlobTuningStore();
  const getSessionSecret = options.getSessionSecret ?? (() => process.env.SESSION_SECRET);
  const blobConfigured = options.blobConfigured ?? isBlobConfigured;
  const now = options.now ?? (() => new Date());
  const hasInjectedStore = Boolean(options.store);

  const isAuthed = (req: ApiRequestLike): boolean => {
    const secret = getSessionSecret();
    if (!secret) return false;
    return verifyAdminSession(headerValue(req, 'cookie'), secret, now().getTime());
  };

  const persistenceAvailable = (): boolean => hasInjectedStore || blobConfigured();

  return async (req: ApiRequestLike, res: ApiResponseLike): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET') {
      const fresh = readQueryParam(req, 'fresh') === '1';
      let snapshot: TuningSnapshot = { tuning: {}, updatedAt: null };
      if (persistenceAvailable()) {
        try {
          snapshot = normalizeStoredSnapshot(await store.read());
        } catch {
          snapshot = { tuning: {}, updatedAt: null };
        }
      }
      sendJson(res, 200, snapshot, {
        'Cache-Control': fresh ? 'no-store' : 'public, s-maxage=5, stale-while-revalidate=30',
      });
      return;
    }

    if (method === 'PUT' || method === 'DELETE') {
      if (!isAuthed(req)) {
        sendJson(res, 401, { error: 'Não autorizado.' }, { 'Cache-Control': 'no-store' });
        return;
      }
      if (!persistenceAvailable()) {
        sendJson(
          res,
          503,
          { error: 'Armazenamento não configurado no servidor.' },
          { 'Cache-Control': 'no-store' },
        );
        return;
      }
      const updatedAt = now().toISOString();

      if (method === 'DELETE') {
        const snapshot: TuningSnapshot = { tuning: {}, updatedAt };
        try {
          await store.write(snapshot);
        } catch {
          sendJson(
            res,
            502,
            { error: 'Falha ao gravar no armazenamento.' },
            { 'Cache-Control': 'no-store' },
          );
          return;
        }
        sendJson(res, 200, snapshot, { 'Cache-Control': 'no-store' });
        return;
      }

      const parsed = parseJsonBody(req.body);
      if (!parsed.ok) {
        sendJson(res, 400, { error: 'JSON inválido.' }, { 'Cache-Control': 'no-store' });
        return;
      }
      const payload = parsed.value;
      const rawTuning =
        payload && typeof payload === 'object' && !Array.isArray(payload) && 'tuning' in payload
          ? (payload as Record<string, unknown>).tuning
          : payload;
      const tuning = sanitizeLiveTuning(rawTuning);
      const snapshot: TuningSnapshot = { tuning, updatedAt };
      try {
        await store.write(snapshot);
      } catch {
        sendJson(
          res,
          502,
          { error: 'Falha ao gravar no armazenamento.' },
          { 'Cache-Control': 'no-store' },
        );
        return;
      }
      sendJson(res, 200, snapshot, { 'Cache-Control': 'no-store' });
      return;
    }

    res.setHeader('Allow', 'GET, PUT, DELETE');
    sendJson(res, 405, { error: 'Método não permitido.' });
  };
}

export default createTuningHandler();
