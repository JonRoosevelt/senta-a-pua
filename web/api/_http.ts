export interface ApiRequestLike {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { encrypted?: boolean };
}

export interface ApiResponseLike {
  statusCode: number;
  setHeader(name: string, value: string | string[]): void;
  end(body?: string): void;
}

export type ApiHandler = (req: ApiRequestLike, res: ApiResponseLike) => Promise<void> | void;

export function headerValue(req: ApiRequestLike, name: string): string | undefined {
  const lower = name.toLowerCase();
  const raw = req.headers[lower] ?? req.headers[name];
  if (Array.isArray(raw)) return raw.join('; ');
  return raw;
}

export function sendJson(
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

export function readQueryParam(req: ApiRequestLike, name: string): string | undefined {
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

export function isSecureRequest(req: ApiRequestLike): boolean {
  const proto = headerValue(req, 'x-forwarded-proto');
  if (proto && proto.split(',')[0]?.trim().toLowerCase() === 'https') return true;
  return Boolean(req.socket?.encrypted);
}

export function parseJsonBody(body: unknown): { ok: true; value: unknown } | { ok: false } {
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
