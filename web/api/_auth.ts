import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const ADMIN_COOKIE_NAME = 'sap_admin';
export const ADMIN_COOKIE_MAX_AGE_SEC = 7 * 24 * 60 * 60;
export const ADMIN_SESSION_TTL_MS = ADMIN_COOKIE_MAX_AGE_SEC * 1000;

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function hmacSignature(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

export function verifyAdminPassword(input: string, expected: string): boolean {
  if (typeof input !== 'string' || typeof expected !== 'string' || expected.length === 0) return false;
  const a = sha256(input);
  const b = sha256(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signAdminSession(secret: string, nowMs: number = Date.now()): string {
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

export function verifyAdminSession(
  cookieHeader: string | undefined,
  secret: string,
  nowMs: number = Date.now(),
): boolean {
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

export function buildSessionCookie(token: string, isSecure: boolean): string {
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

export function buildClearSessionCookie(isSecure: boolean): string {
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
