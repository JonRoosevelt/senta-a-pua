import {
  buildClearSessionCookie,
  buildSessionCookie,
  signAdminSession,
  verifyAdminPassword,
  verifyAdminSession,
} from './_auth.ts';
import {
  headerValue,
  isSecureRequest,
  parseJsonBody,
  sendJson,
  type ApiHandler,
  type ApiRequestLike,
  type ApiResponseLike,
} from './_http.ts';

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

const FAILURE_DELAY_MS = 250;

function defaultEnv(): TuningAuthEnv {
  return {
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    SESSION_SECRET: process.env.SESSION_SECRET,
  };
}

function isConfigured(env: TuningAuthEnv): boolean {
  return Boolean(env.ADMIN_PASSWORD && env.SESSION_SECRET);
}

export function createTuningAuthHandler(options: TuningAuthOptions = {}): ApiHandler {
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
    const env = getEnv();
    const configured = isConfigured(env);
    const secret = env.SESSION_SECRET ?? '';
    const cookieHeader = headerValue(req, 'cookie');

    if (method === 'GET') {
      const authenticated = configured && verifyAdminSession(cookieHeader, secret, nowMs());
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
      const parsed = parseJsonBody(req.body);
      const password =
        parsed.ok && parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)
          ? (parsed.value as Record<string, unknown>).password
          : undefined;
      if (
        !parsed.ok ||
        typeof password !== 'string' ||
        !verifyAdminPassword(password, env.ADMIN_PASSWORD ?? '')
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
      const token = signAdminSession(secret, nowMs());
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
