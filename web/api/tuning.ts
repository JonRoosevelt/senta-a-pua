import { createHmac, timingSafeEqual } from 'node:crypto';
import { list, put } from '@vercel/blob';

export const TUNING_BLOB_PATHNAME = 'live-tuning.json';
const ADMIN_COOKIE_NAME = 'sap_admin';

type LiveTuning = {
  fogNear: number;
  fogFar: number;
  mistStrength: number;
  mistCloseBase: number;
  mistHeightFalloff: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  hemiIntensity: number;
  exposure: number;
  propBlurOpacity: number;
  cameraFov: number;
};

type TuningKey = keyof LiveTuning;

const TUNING_BOUNDS: ReadonlyArray<{ key: TuningKey; min: number; max: number }> = [
  { key: 'fogNear', min: 50, max: 1200 },
  { key: 'fogFar', min: 1000, max: 8000 },
  { key: 'mistStrength', min: 0, max: 2.0 },
  { key: 'mistCloseBase', min: 0, max: 0.35 },
  { key: 'mistHeightFalloff', min: 0.004, max: 0.03 },
  { key: 'sunElevationDeg', min: 5, max: 45 },
  { key: 'sunAzimuthDeg', min: 60, max: 270 },
  { key: 'sunIntensity', min: 1.0, max: 4.5 },
  { key: 'hemiIntensity', min: 0.2, max: 1.8 },
  { key: 'exposure', min: 0.6, max: 1.6 },
  { key: 'propBlurOpacity', min: 0, max: 0.9 },
  { key: 'cameraFov', min: 45, max: 80 },
];

interface ApiRequestLike {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { encrypted?: boolean };
}

interface ApiResponseLike {
  statusCode: number;
  setHeader(name: string, value: string | string[]): void;
  end(body?: string): void;
}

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

function sanitizeTuning(input: unknown): Partial<LiveTuning> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const src = input as Record<string, unknown>;
  const out: Partial<LiveTuning> = {};
  for (const field of TUNING_BOUNDS) {
    if (!Object.prototype.hasOwnProperty.call(src, field.key)) continue;
    const raw = src[field.key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    out[field.key] = Math.min(field.max, Math.max(field.min, raw));
  }
  return out;
}

function isStaging(req: ApiRequestLike): boolean {
  const { VERCEL_ENV, VERCEL_GIT_COMMIT_REF, VERCEL_URL, VERCEL_BRANCH_URL } = process.env;
  const host = req.headers.host;
  return VERCEL_ENV === 'preview' && VERCEL_GIT_COMMIT_REF === 'staging' &&
    req.headers['x-forwarded-proto'] === 'https' && typeof host === 'string' &&
    (host === 'senta-a-pua-preview-jonroosevelts-projects.vercel.app' ||
      (host === VERCEL_URL && /^senta-a-[a-z0-9]{9}-jonroosevelts-projects\.vercel\.app$/.test(host)) ||
      (host === VERCEL_BRANCH_URL && host === 'senta-a-pua-git-staging-jonroosevelts-projects.vercel.app'));
}

function headerValue(req: ApiRequestLike, name: string): string | undefined {
  const lower = name.toLowerCase();
  const raw = req.headers[lower] ?? req.headers[name];
  if (Array.isArray(raw)) return raw.join('; ');
  return raw;
}

function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== name) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

function verifySession(cookieHeader: string | undefined, secret: string, nowMs: number): boolean {
  if (!secret) return false;
  const token = readCookie(cookieHeader, ADMIN_COOKIE_NAME);
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [version, expiresRaw, signature] = parts;
  if (version !== 'v1' || !expiresRaw || !signature) return false;
  if (!/^\d+$/.test(expiresRaw)) return false;
  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) return false;
  const expected = createHmac('sha256', secret).update(`v1.${expiresRaw}`, 'utf8').digest('hex');
  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function readQueryParam(req: ApiRequestLike, name: string): string | undefined {
  const fromQuery = req.query?.[name];
  if (Array.isArray(fromQuery)) return fromQuery[0];
  if (typeof fromQuery === 'string') return fromQuery;
  if (!req.url) return undefined;
  try {
    return new URL(req.url, 'http://localhost').searchParams.get(name) ?? undefined;
  } catch {
    return undefined;
  }
}

function parseBody(body: unknown): { ok: true; value: unknown } | { ok: false } {
  if (body === undefined || body === null || body === '') return { ok: true, value: undefined };
  if (typeof body === 'string') {
    try {
      return { ok: true, value: JSON.parse(body) };
    } catch {
      return { ok: false };
    }
  }
  if (Buffer.isBuffer(body)) {
    try {
      return { ok: true, value: JSON.parse(body.toString('utf8')) };
    } catch {
      return { ok: false };
    }
  }
  if (typeof body === 'object') return { ok: true, value: body };
  return { ok: true, value: body };
}

function sendJson(
  res: ApiResponseLike,
  status: number,
  payload: unknown,
  headers?: Record<string, string>,
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (headers) {
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  }
  res.end(JSON.stringify(payload));
}

export function isBlobConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

export function normalizeStoredSnapshot(raw: unknown): TuningSnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { tuning: {}, updatedAt: null };
  }
  const obj = raw as Record<string, unknown>;
  const tuning = sanitizeTuning(obj.tuning);
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.length > 0 ? obj.updatedAt : null;
  return { tuning, updatedAt };
}

export function createBlobTuningStore(): TuningStore {
  const pathname = process.env.VERCEL_ENV === 'preview' ? 'staging/live-tuning.json' : TUNING_BLOB_PATHNAME;
  return {
    async read(): Promise<TuningSnapshot> {
      if (!isBlobConfigured()) return { tuning: {}, updatedAt: null };
      try {
        const result = await list({ prefix: pathname, limit: 1 });
        const blob = result.blobs.find((entry) => entry.pathname === pathname) ?? result.blobs[0];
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
      await put(pathname, JSON.stringify(snapshot), {
        addRandomSuffix: false,
        allowOverwrite: true,
        access: 'public',
        contentType: 'application/json',
      });
    },
  };
}

export function createTuningHandler(
  options: TuningHandlerOptions = {},
): (req: ApiRequestLike, res: ApiResponseLike) => Promise<void> {
  const store = options.store ?? createBlobTuningStore();
  const getSessionSecret = options.getSessionSecret ?? (() => process.env.ADMIN_PASSWORD ? process.env.SESSION_SECRET : undefined);
  const blobConfigured = options.blobConfigured ?? isBlobConfigured;
  const now = options.now ?? (() => new Date());
  const hasInjectedStore = Boolean(options.store);

  const isAuthed = (req: ApiRequestLike): boolean => {
    const secret = getSessionSecret();
    if (!secret) return false;
    return verifySession(headerValue(req, 'cookie'), secret, now().getTime());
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

    if (!isStaging(req)) {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, { error: 'Método não permitido.' }, { 'Cache-Control': 'no-store' });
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

      const parsed = parseBody(req.body);
      if (!parsed.ok) {
        sendJson(res, 400, { error: 'JSON inválido.' }, { 'Cache-Control': 'no-store' });
        return;
      }
      const payload = parsed.value;
      const rawTuning =
        payload && typeof payload === 'object' && !Array.isArray(payload) && 'tuning' in payload
          ? (payload as Record<string, unknown>).tuning
          : payload;
      const tuning = sanitizeTuning(rawTuning);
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
