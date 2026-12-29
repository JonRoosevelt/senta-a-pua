import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const ADMIN_COOKIE_NAME = 'sap_admin';
export const ADMIN_COOKIE_MAX_AGE_SEC = 7 * 24 * 60 * 60;
export const ADMIN_SESSION_TTL_MS = ADMIN_COOKIE_MAX_AGE_SEC * 1000;
const FAILURE_DELAY_MS = 250;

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

export interface TuningAuthEnv {
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
}

export interface TuningAuthOptions {
  getEnv?: () => TuningAuthEnv;
  nowMs?: () => number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function hmacSignature(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

function verifyPassword(input: string, expected: string): boolean {
  if (typeof input !== 'string' || typeof expected !== 'string' || expected.length === 0) return false;
  const a = sha256(input);
  const b = sha256(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function signSession(secret: string, nowMs: number): string {
  if (!secret) return '';
  const payload = `v1.${nowMs + ADMIN_SESSION_TTL_MS}`;
  return `${payload}.${hmacSignature(secret, payload)}`;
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
  const expected = hmacSignature(secret, `v1.${expiresRaw}`);
  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function buildSessionCookie(token: string, isSecure: boolean): string {
  const parts = [
    `${ADMIN_COOKIE_NAME}=${token}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${ADMIN_COOKIE_MAX_AGE_SEC}`,
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

function buildClearSessionCookie(isSecure: boolean): string {
  const parts = [
    `${ADMIN_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    'Max-Age=0',
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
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

function isSecureRequest(req: ApiRequestLike): boolean {
  const proto = headerValue(req, 'x-forwarded-proto');
  if (proto && proto.split(',')[0]?.trim().toLowerCase() === 'https') return true;
  return Boolean(req.socket?.encrypted);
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

function defaultEnv(): TuningAuthEnv {
  return {
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    SESSION_SECRET: process.env.SESSION_SECRET,
  };
}

function isConfigured(env: TuningAuthEnv): boolean {
  return Boolean(env.ADMIN_PASSWORD && env.SESSION_SECRET);
}

export function createTuningAuthHandler(
  options: TuningAuthOptions = {},
): (req: ApiRequestLike, res: ApiResponseLike) => Promise<void> {
  const getEnv = options.getEnv ?? defaultEnv;
  const nowMs = options.nowMs ?? Date.now;
  const delayMs = options.delayMs ?? FAILURE_DELAY_MS;
  const sleep =
    options.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));

  return async (req: ApiRequestLike, res: ApiResponseLike): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase();
    if (!isStaging(req)) {
      sendJson(res, 404, { error: 'Não encontrado.' }, { 'Cache-Control': 'no-store' });
      return;
    }
    const env = getEnv();
    const configured = isConfigured(env);
    const secret = env.SESSION_SECRET ?? '';
    const cookieHeader = headerValue(req, 'cookie');

    if (method === 'GET') {
      const authenticated = configured && verifySession(cookieHeader, secret, nowMs());
      sendJson(res, 200, { authenticated, configured }, { 'Cache-Control': 'no-store' });
      return;
    }

    if (method === 'POST') {
      if (!configured) {
        sendJson(
          res,
          503,
          { authenticated: false, configured: false, error: 'Admin não configurado no servidor.' },
          { 'Cache-Control': 'no-store' },
        );
        return;
      }
      const parsed = parseBody(req.body);
      const password =
        parsed.ok && parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)
          ? (parsed.value as Record<string, unknown>).password
          : undefined;
      if (
        !parsed.ok ||
        typeof password !== 'string' ||
        !verifyPassword(password, env.ADMIN_PASSWORD ?? '')
      ) {
        if (delayMs > 0) await sleep(delayMs);
        sendJson(
          res,
          401,
          { authenticated: false, error: 'Senha inválida.' },
          { 'Cache-Control': 'no-store' },
        );
        return;
      }
      const token = signSession(secret, nowMs());
      const cookie = buildSessionCookie(token, isSecureRequest(req));
      sendJson(
        res,
        200,
        { authenticated: true },
        { 'Set-Cookie': cookie, 'Cache-Control': 'no-store' },
      );
      return;
    }

    if (method === 'DELETE') {
      const cookie = buildClearSessionCookie(isSecureRequest(req));
      sendJson(
        res,
        200,
        { authenticated: false },
        { 'Set-Cookie': cookie, 'Cache-Control': 'no-store' },
      );
      return;
    }

    res.setHeader('Allow', 'GET, POST, DELETE');
    sendJson(res, 405, { error: 'Método não permitido.' });
  };
}

export default createTuningAuthHandler();
