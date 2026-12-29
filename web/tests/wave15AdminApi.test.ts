// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { list, put } from '@vercel/blob';
import { STAGING_HOST, previewHosts } from '../src/mission/previewMissions.ts';
import { mountAdminTuning } from '../src/ui/adminTuning.ts';
import { createLiveTuningController, registerLiveTuningController } from '../src/tuning/liveTuningController.ts';
import {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_TTL_MS,
  buildClearSessionCookie,
  buildSessionCookie,
  signAdminSession,
  verifyAdminPassword,
  verifyAdminSession,
} from '../api/_auth.ts';
import type { ApiRequestLike, ApiResponseLike } from '../api/_http.ts';
import { createTuningAuthHandler } from '../api/tuning-auth.ts';
import {
  createBlobTuningStore,
  createTuningHandler,
  normalizeStoredSnapshot,
  type TuningSnapshot,
  type TuningStore,
} from '../api/tuning.ts';
import { DEFAULT_LIVE_TUNING, sanitizeLiveTuning } from '../src/tuning/tuningSchema.ts';

interface MockRes {
  res: ApiResponseLike;
  status(): number;
  header(name: string): string | string[] | undefined;
  raw(): string;
  json(): Record<string, unknown>;
}

function createMockRes(): MockRes {
  const headers: Record<string, string | string[]> = {};
  let body = '';
  const res: ApiResponseLike = {
    statusCode: 0,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk) {
      body = chunk ?? '';
    },
  };
  return {
    res,
    status: () => res.statusCode,
    header: (name) => headers[name.toLowerCase()],
    raw: () => body,
    json: () => JSON.parse(body) as Record<string, unknown>,
  };
}

function makeReq(
  method: string,
  opts: {
    cookie?: string;
    body?: unknown;
    url?: string;
    headers?: Record<string, string>;
  } = {},
): ApiRequestLike {
  const headers: Record<string, string> = { host: STAGING_HOST, 'x-forwarded-proto': 'https' };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.headers) Object.assign(headers, opts.headers);
  return { method, url: opts.url ?? '/api/tuning', headers, body: opts.body };
}

function createMemoryStore(initial: TuningSnapshot = { tuning: {}, updatedAt: null }) {
  let current: TuningSnapshot = { tuning: { ...initial.tuning }, updatedAt: initial.updatedAt };
  const writes: TuningSnapshot[] = [];
  const store: TuningStore = {
    async read() {
      return { tuning: { ...current.tuning }, updatedAt: current.updatedAt };
    },
    async write(snapshot) {
      current = { tuning: { ...snapshot.tuning }, updatedAt: snapshot.updatedAt };
      writes.push(snapshot);
    },
  };
  return { store, writes, peek: () => current };
}

vi.mock('@vercel/blob', () => ({ list: vi.fn(), put: vi.fn() }));

const staging = {
  VERCEL_ENV: 'preview',
  VERCEL_GIT_COMMIT_REF: 'staging',
  VERCEL_URL: 'senta-a-123456789-jonroosevelts-projects.vercel.app',
  VERCEL_BRANCH_URL: 'senta-a-pua-git-staging-jonroosevelts-projects.vercel.app',
};
beforeEach(() => {
  for (const [key, value] of Object.entries(staging)) vi.stubEnv(key, value);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('Release boundary', () => {
  const secret = 'test-secret';
  const cookie = 'sap_admin=' + signAdminSession(secret, Date.now());
  const auth = createTuningAuthHandler({ getEnv: () => ({ ADMIN_PASSWORD: 'test', SESSION_SECRET: secret }) });

  it('keeps staging writes separate from production reads in the same Blob store', async () => {
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'mock-only');
    const snapshot = { tuning: {}, updatedAt: null };
    await createBlobTuningStore().write(snapshot);
    expect(put).toHaveBeenCalledWith('staging/live-tuning.json', JSON.stringify(snapshot), expect.anything());
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.mocked(list).mockResolvedValue({ blobs: [], hasMore: false });
    await createBlobTuningStore().read();
    expect(list).toHaveBeenCalledWith({ prefix: 'live-tuning.json', limit: 1 });
  });

  it.each(previewHosts(staging))('allows admin only on a trusted staging host %s', async (host) => {
    const { store, writes } = createMemoryStore();
    const handler = createTuningHandler({ store, getSessionSecret: () => secret });
    const options = { cookie, headers: { host } };
    const res = createMockRes();
    await auth(makeReq('GET', options), res.res);
    expect(res.json().authenticated).toBe(true);
    await handler(makeReq('PUT', options), res.res);
    expect(writes).toHaveLength(1);
  });

  it.each([
    ['production', 'staging', STAGING_HOST, 'https'],
    [undefined, 'staging', STAGING_HOST, 'https'],
    ['preview', 'main', STAGING_HOST, 'https'],
    ['preview', 'feature', staging.VERCEL_URL, 'https'],
    ['preview', 'staging', 'senta-a-pua.vercel.app', 'https'],
    ['preview', 'staging', staging.VERCEL_URL + '.example.org', 'https'],
    ['preview', 'staging', STAGING_HOST, 'http'],
  ] as const)('keeps tuning read-only on %s %s %s %s', async (environment, branch, host, protocol) => {
    vi.stubEnv('VERCEL_ENV', environment);
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', branch);
    const headers = { host, 'x-forwarded-proto': protocol };
    const { store, writes } = createMemoryStore({ tuning: { fogNear: 420 }, updatedAt: null });
    const handler = createTuningHandler({ store, getSessionSecret: () => secret });
    for (const method of ['GET', 'POST', 'DELETE']) {
      const mock = createMockRes();
      await auth(makeReq(method, { cookie, headers, body: { password: 'test' } }), mock.res);
      expect(mock.status()).toBe(404);
      expect(mock.header('set-cookie')).toBeUndefined();
    }
    for (const method of ['PUT', 'DELETE']) {
      const mock = createMockRes();
      await handler(makeReq(method, { cookie, headers }), mock.res);
      expect(mock.status()).toBe(405);
      expect(mock.header('allow')).toBe('GET');
    }
    expect(writes).toHaveLength(0);
    const mock = createMockRes();
    await handler(makeReq('GET', { headers }), mock.res);
    expect(mock.json().tuning).toEqual({ fogNear: 420 });
  });
});

describe('Wave 15 admin auth helpers', () => {
  it('verifies admin passwords with constant-time SHA-256 digests', () => {
    expect(verifyAdminPassword('segredo', 'segredo')).toBe(true);
    expect(verifyAdminPassword('segredo', 'outra')).toBe(false);
    expect(verifyAdminPassword('segredo!', 'segredo')).toBe(false);
    expect(verifyAdminPassword('', 'segredo')).toBe(false);
    expect(verifyAdminPassword('segredo', '')).toBe(false);
    expect(verifyAdminPassword('', '')).toBe(false);
  });

  it('signs and verifies the sap_admin session cookie with a 7-day TTL, rejecting tampering and expiry', () => {
    const t0 = 1_700_000_000_000;
    const secret = 'session-secret';
    const token = signAdminSession(secret, t0);
    expect(token.startsWith('v1.')).toBe(true);
    expect(ADMIN_SESSION_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(verifyAdminSession(`${ADMIN_COOKIE_NAME}=${token}`, secret, t0)).toBe(true);
    expect(verifyAdminSession(`foo=1; ${ADMIN_COOKIE_NAME}=${token}; bar=2`, secret, t0 + 1000)).toBe(true);
    expect(verifyAdminSession(`${ADMIN_COOKIE_NAME}=${token}`, secret, t0 + ADMIN_SESSION_TTL_MS - 1)).toBe(true);
    expect(verifyAdminSession(`${ADMIN_COOKIE_NAME}=${token}`, secret, t0 + ADMIN_SESSION_TTL_MS)).toBe(false);
    expect(verifyAdminSession(`${ADMIN_COOKIE_NAME}=${token}`, 'wrong-secret', t0)).toBe(false);
    expect(verifyAdminSession(`${ADMIN_COOKIE_NAME}=${token}`, '', t0)).toBe(false);
    expect(verifyAdminSession(undefined, secret, t0)).toBe(false);
    expect(verifyAdminSession('', secret, t0)).toBe(false);
    expect(verifyAdminSession('other=1', secret, t0)).toBe(false);
    expect(verifyAdminSession(`${ADMIN_COOKIE_NAME}=garbage`, secret, t0)).toBe(false);

    const tampered = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
    expect(verifyAdminSession(`${ADMIN_COOKIE_NAME}=${tampered}`, secret, t0)).toBe(false);
    const parts = token.split('.');
    const forged = `v1.${Number(parts[1]) + 9999}.${parts[2]}`;
    expect(verifyAdminSession(`${ADMIN_COOKIE_NAME}=${forged}`, secret, t0)).toBe(false);
    expect(signAdminSession('')).toBe('');
  });

  it('builds HttpOnly SameSite=Strict session and clear cookies with optional Secure', () => {
    const cookie = buildSessionCookie('abc.123.def', false);
    expect(cookie).toBe('sap_admin=abc.123.def; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800');
    expect(cookie).not.toContain('Secure');
    const secure = buildSessionCookie('abc.123.def', true);
    expect(secure.endsWith('; Secure')).toBe(true);

    const cleared = buildClearSessionCookie(false);
    expect(cleared).toBe('sap_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    expect(cleared).not.toContain('Secure');
    expect(buildClearSessionCookie(true).endsWith('; Secure')).toBe(true);
  });
});

describe('Wave 15 tuning-auth handler', () => {
  const env = { ADMIN_PASSWORD: 'piave-1944', SESSION_SECRET: 'hmac-secret' };

  it('GET reports configured/authenticated state and POST returns 503 when env is unset', async () => {
    const handler = createTuningAuthHandler({
      getEnv: () => ({ ADMIN_PASSWORD: 'only-password' }),
      delayMs: 0,
    });
    let mock = createMockRes();
    await handler(makeReq('GET', { url: '/api/tuning-auth' }), mock.res);
    expect(mock.status()).toBe(200);
    expect(mock.json()).toEqual({ authenticated: false, configured: false });
    expect(mock.header('cache-control')).toBe('no-store');

    mock = createMockRes();
    await handler(makeReq('POST', { body: { password: 'only-password' } }), mock.res);
    expect(mock.status()).toBe(503);
    expect(mock.json().configured).toBe(false);
    expect(mock.header('set-cookie')).toBeUndefined();
  });

  it('POST delays and rejects wrong passwords, then issues a signed HttpOnly cookie for the right one', async () => {
    const waits: number[] = [];
    const now = 1_700_000_000_000;
    const handler = createTuningAuthHandler({
      getEnv: () => env,
      nowMs: () => now,
      delayMs: 250,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });

    let mock = createMockRes();
    await handler(makeReq('POST', { body: { password: 'errada' } }), mock.res);
    expect(mock.status()).toBe(401);
    expect(waits).toEqual([250]);
    expect(mock.header('set-cookie')).toBeUndefined();
    expect(mock.json().authenticated).toBe(false);

    mock = createMockRes();
    await handler(
      makeReq('POST', {
        body: '{"password":"piave-1944"}',
        headers: { 'x-forwarded-proto': 'https' },
      }),
      mock.res,
    );
    expect(mock.status()).toBe(200);
    expect(mock.json()).toEqual({ authenticated: true });
    const setCookie = mock.header('set-cookie') as string;
    expect(setCookie).toContain('sap_admin=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Max-Age=604800');
    expect(setCookie).toContain('; Secure');

    const token = setCookie.split(';')[0]!.slice('sap_admin='.length);
    expect(verifyAdminSession(`sap_admin=${token}`, env.SESSION_SECRET, now)).toBe(true);
    mock = createMockRes();
    await handler(makeReq('GET', { cookie: `sap_admin=${token}` }), mock.res);
    expect(mock.status()).toBe(200);
    expect(mock.json()).toEqual({ authenticated: true, configured: true });

    mock = createMockRes();
    await handler(
      makeReq('GET', { cookie: `sap_admin=${signAdminSession(env.SESSION_SECRET, now)}` }),
      mock.res,
    );
    expect(mock.json()).toEqual({ authenticated: true, configured: true });

    mock = createMockRes();
    await handler(makeReq('POST', { body: { password: 'piave-1944' } }), mock.res);
    expect(mock.status()).toBe(200);
    expect(mock.header('set-cookie')).toContain('Secure');
  });

  it('DELETE clears the cookie and returns unauthenticated', async () => {
    const handler = createTuningAuthHandler({ getEnv: () => env, delayMs: 0 });
    const mock = createMockRes();
    await handler(
      makeReq('DELETE', { headers: { 'x-forwarded-proto': 'https' } }),
      mock.res,
    );
    expect(mock.status()).toBe(200);
    expect(mock.json()).toEqual({ authenticated: false });
    const setCookie = mock.header('set-cookie') as string;
    expect(setCookie).toContain('sap_admin=;');
    expect(setCookie).toContain('Max-Age=0');
    expect(setCookie).toContain('; Secure');
  });
});

describe('Wave 15 tuning API handler', () => {
  const SECRET = 'hmac-secret';
  const FIXED_NOW = new Date('2026-12-20T12:00:00.000Z');
  const cookieFor = (nowMs = FIXED_NOW.getTime()) => `sap_admin=${signAdminSession(SECRET, nowMs)}`;

  function setup() {
    const mem = createMemoryStore();
    const handler = createTuningHandler({
      store: mem.store,
      getSessionSecret: () => SECRET,
      now: () => FIXED_NOW,
    });
    return { ...mem, handler };
  }

  it('GET returns the empty snapshot publicly and sets no-store only for ?fresh=1', async () => {
    const { handler } = setup();
    let mock = createMockRes();
    await handler(makeReq('GET', { url: '/api/tuning' }), mock.res);
    expect(mock.status()).toBe(200);
    expect(mock.json()).toEqual({ tuning: {}, updatedAt: null });
    expect(mock.header('cache-control')).toBe('public, s-maxage=5, stale-while-revalidate=30');
    expect(mock.header('content-type')).toBe('application/json; charset=utf-8');

    mock = createMockRes();
    await handler(makeReq('GET', { url: '/api/tuning?fresh=1' }), mock.res);
    expect(mock.status()).toBe(200);
    expect(mock.header('cache-control')).toBe('no-store');
  });

  it('rejects unauthenticated or tampered PUT/DELETE with 401 and never writes', async () => {
    const { handler, writes, store } = setup();
    let mock = createMockRes();
    await handler(makeReq('PUT', { body: { tuning: { fogNear: 420 } } }), mock.res);
    expect(mock.status()).toBe(401);
    expect(mock.header('cache-control')).toBe('no-store');

    mock = createMockRes();
    await handler(makeReq('DELETE'), mock.res);
    expect(mock.status()).toBe(401);

    mock = createMockRes();
    await handler(
      makeReq('PUT', {
        cookie: 'sap_admin=v1.9999999999999.deadbeef',
        body: { tuning: { fogNear: 420 } },
      }),
      mock.res,
    );
    expect(mock.status()).toBe(401);

    const expired = cookieFor(FIXED_NOW.getTime() - ADMIN_SESSION_TTL_MS - 1000);
    mock = createMockRes();
    await handler(makeReq('DELETE', { cookie: expired }), mock.res);
    expect(mock.status()).toBe(401);

    expect(writes).toHaveLength(0);
    expect(await store.read()).toEqual({ tuning: {}, updatedAt: null });
  });

  it('authenticated PUT sanitizes and clamps the body, persists it, and GET returns the saved values', async () => {
    const { handler, writes } = setup();
    let mock = createMockRes();
    await handler(
      makeReq('PUT', {
        cookie: cookieFor(),
        body: {
          tuning: {
            fogNear: 420,
            fogFar: 99999,
            mistStrength: -3,
            sunIntensity: 'nope',
            unknownKey: 7,
            exposure: 1.2,
          },
        },
      }),
      mock.res,
    );
    expect(mock.status()).toBe(200);
    expect(mock.json()).toEqual({
      tuning: { fogNear: 420, fogFar: 8000, mistStrength: 0, exposure: 1.2 },
      updatedAt: FIXED_NOW.toISOString(),
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual({
      tuning: { fogNear: 420, fogFar: 8000, mistStrength: 0, exposure: 1.2 },
      updatedAt: FIXED_NOW.toISOString(),
    });

    mock = createMockRes();
    await handler(makeReq('GET', { url: '/api/tuning?fresh=1' }), mock.res);
    expect(mock.status()).toBe(200);
    expect(mock.json()).toEqual({
      tuning: { fogNear: 420, fogFar: 8000, mistStrength: 0, exposure: 1.2 },
      updatedAt: FIXED_NOW.toISOString(),
    });
  });

  it('accepts bare tuning payloads, clamps to spec bounds, and rejects invalid JSON with 400', async () => {
    const { handler, writes } = setup();
    let mock = createMockRes();
    await handler(
      makeReq('PUT', { cookie: cookieFor(), body: { cameraFov: 10, propBlurOpacity: 5 } }),
      mock.res,
    );
    expect(mock.status()).toBe(200);
    expect(mock.json().tuning).toEqual({ cameraFov: 45, propBlurOpacity: 0.9 });

    mock = createMockRes();
    await handler(makeReq('PUT', { cookie: cookieFor(), body: '{not-json' }), mock.res);
    expect(mock.status()).toBe(400);
    expect(mock.json().error).toBeDefined();
    expect(writes).toHaveLength(1);
  });

  it('authenticated DELETE resets stored tuning to {} and returns updatedAt', async () => {
    const { handler, writes } = setup();
    let mock = createMockRes();
    await handler(
      makeReq('PUT', { cookie: cookieFor(), body: { tuning: { fogNear: 420 } } }),
      mock.res,
    );
    mock = createMockRes();
    await handler(makeReq('DELETE', { cookie: cookieFor() }), mock.res);
    expect(mock.status()).toBe(200);
    expect(mock.json()).toEqual({ tuning: {}, updatedAt: FIXED_NOW.toISOString() });
    expect(writes).toHaveLength(2);

    mock = createMockRes();
    await handler(makeReq('GET'), mock.res);
    expect(mock.json()).toEqual({ tuning: {}, updatedAt: FIXED_NOW.toISOString() });
  });

  it('keeps GET empty and returns 503 on authenticated writes when Blob storage is not configured', async () => {
    const handler = createTuningHandler({
      getSessionSecret: () => SECRET,
      blobConfigured: () => false,
      now: () => FIXED_NOW,
    });
    let mock = createMockRes();
    await handler(makeReq('GET'), mock.res);
    expect(mock.status()).toBe(200);
    expect(mock.json()).toEqual({ tuning: {}, updatedAt: null });

    mock = createMockRes();
    await handler(
      makeReq('PUT', { cookie: cookieFor(), body: { tuning: { fogNear: 400 } } }),
      mock.res,
    );
    expect(mock.status()).toBe(503);

    mock = createMockRes();
    await handler(makeReq('DELETE', { cookie: cookieFor() }), mock.res);
    expect(mock.status()).toBe(503);
  });

  it('normalizes stored snapshots and preserves live tuning defaults', () => {
    expect(normalizeStoredSnapshot(null)).toEqual({ tuning: {}, updatedAt: null });
    expect(
      normalizeStoredSnapshot({
        tuning: { fogNear: 99999, bogus: 1 },
        updatedAt: '2026-12-20T00:00:00.000Z',
      }),
    ).toEqual({ tuning: { fogNear: 1200 }, updatedAt: '2026-12-20T00:00:00.000Z' });
    expect(sanitizeLiveTuning({ mistStrength: 2.5 })).toEqual({ mistStrength: 2 });
    expect(DEFAULT_LIVE_TUNING.fogNear).toBe(280);
  });
});

describe('Wave 15 admin live tuning UI (DOM)', () => {
  async function waitFor(condition: () => boolean, timeoutMs = 1500): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('waitFor timed out');
  }

  it('logs in from the login card, enables all drawer buttons, and saves via PUT /api/tuning', async () => {
    document.body.innerHTML = '';
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 0),
    );
    const applied: number[] = [];
    const controller = createLiveTuningController((tuning) => {
      applied.push(tuning.fogNear);
    });
    registerLiveTuningController(controller);

    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const makeResponse = (status: number, payload: unknown): Response =>
      ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => payload,
      }) as unknown as Response;

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      let parsedBody: unknown = undefined;
      if (typeof init?.body === 'string') {
        try {
          parsedBody = JSON.parse(init.body);
        } catch {
          parsedBody = init.body;
        }
      }
      calls.push({ url, method, body: parsedBody });
      if (url === '/api/tuning-auth' && method === 'GET') {
        return makeResponse(200, { authenticated: false, configured: true });
      }
      if (url === '/api/tuning-auth' && method === 'POST') {
        return makeResponse(200, { authenticated: true });
      }
      if (url.startsWith('/api/tuning?fresh=1') && method === 'GET') {
        return makeResponse(200, { tuning: { fogNear: 300 }, updatedAt: '2026-12-20T10:00:00.000Z' });
      }
      if (url === '/api/tuning' && method === 'PUT') {
        const tuning = (parsedBody as { tuning?: unknown } | undefined)?.tuning ?? {};
        return makeResponse(200, { tuning, updatedAt: '2026-12-20T12:00:00.000Z' });
      }
      return makeResponse(200, { tuning: {}, updatedAt: null });
    });

    function openGym(container: string) {
      const link = document.querySelector<HTMLAnchorElement>(container + ' a')!;
      expect(link.textContent).toContain('Gameplay Gym');
      expect(link.getAttribute('href')).toBe('/?gym=lab');
      expect(link.target).toBe('_blank');
      expect(link.rel).toBe('noopener noreferrer');
      link.addEventListener('click', (event) => event.preventDefault(), { once: true });
      link.click();
    }

    const windowKeydown = vi.fn();
    window.addEventListener('keydown', windowKeydown);
    try {
      history.replaceState(null, '', '/admin?admin=1&token=private#settings');
      mountAdminTuning();
      await waitFor(() => document.querySelector('.sap-admin-card') !== null);
      expect(document.querySelector('#sap-admin-password')).not.toBeNull();

      openGym('.sap-admin-card');
      expect(document.querySelector('.sap-admin-drawer')).toBeNull();
      expect(calls.map((call) => call.method)).toEqual(['GET']);

      const input = document.querySelector('#sap-admin-password') as HTMLInputElement;
      input.value = 'piave-1944';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      expect(windowKeydown).not.toHaveBeenCalled();

      const form = document.querySelector('.sap-admin-form') as HTMLFormElement;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

      await waitFor(() => document.querySelector('.sap-admin-drawer') !== null);
      const refreshed = document.querySelector('#sap-admin-fogNear') as HTMLInputElement | null;
      expect(refreshed).not.toBeNull();
      expect(refreshed?.value).toBe('300');
      expect(applied).toContain(300);

      const drawerButtons = Array.from(
        document.querySelectorAll('.sap-admin-footer button'),
      ) as HTMLButtonElement[];
      expect(drawerButtons.map((b) => b.textContent)).toEqual([
        'Salvar ao Vivo',
        'Restaurar Padrão',
        'Sair',
      ]);
      expect(drawerButtons.every((b) => !b.disabled)).toBe(true);

      const slider = document.querySelector('#sap-admin-fogNear') as HTMLInputElement;
      slider.value = '420';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      expect(controller.getCurrent().fogNear).toBe(420);
      expect(document.querySelector('.sap-admin-dirty')?.classList.contains('is-visible')).toBe(true);

      openGym('.sap-admin-drawer');
      expect(controller.getCurrent().fogNear).toBe(420);
      expect(calls.some((call) => call.method === 'PUT')).toBe(false);
      drawerButtons[0]!.click();
      await waitFor(() =>
        document.querySelector('.sap-admin-banner')?.textContent === 'Ajustes salvos na prévia.',
      );
      const putCall = calls.find((c) => c.url === '/api/tuning' && c.method === 'PUT');
      expect(putCall).toBeDefined();
      expect((putCall?.body as { tuning?: { fogNear?: number } })?.tuning?.fogNear).toBe(420);
      expect(drawerButtons.every((b) => !b.disabled)).toBe(true);
    } finally {
      history.replaceState(null, '', '/');
      window.removeEventListener('keydown', windowKeydown);
      vi.unstubAllGlobals();
    }
  });
});
