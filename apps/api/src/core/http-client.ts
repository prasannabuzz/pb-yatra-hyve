import { db, schema } from '../db/client';
import { AppError } from './errors';
import { logger } from './logger';
import { maskDeep } from './mask';
import { getGuard } from './supplier-guard';

export interface HttpRequest {
  provider: string;
  operation: string;
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  /** Pre-serialised body (needed when the body is signed). */
  rawBody?: string;
  form?: Record<string, string>;
  timeoutMs: number;
  bookingId?: string | null;
  /** Retries only for idempotent requests. */
  retries?: number;
  /** Accept non-JSON (e.g. PDF) responses. */
  binary?: boolean;
  /** Accept a text/XML response (read it from `text`). */
  textResponse?: boolean;
}

export interface HttpResponse<T = unknown> {
  status: number;
  headers: Headers;
  json: T | null;
  text: string | null;
  buffer: Buffer | null;
  contentType: string;
}

type Outcome = 'SUCCESS' | 'HTTP_ERROR' | 'TIMEOUT' | 'NETWORK_ERROR' | 'INVALID_RESPONSE' | 'AUTH_FAILED' | 'CIRCUIT_OPEN' | 'RATE_LIMITED';

async function record(
  req: HttpRequest,
  outcome: Outcome,
  durationMs: number,
  status: number | null,
  responseBody: unknown,
  errorMessage: string | null,
) {
  try {
    let requestBody: unknown = req.body ?? req.form ?? null;
    if (requestBody === null && req.rawBody) {
      try {
        requestBody = JSON.parse(req.rawBody);
      } catch {
        requestBody = { raw: '[unparseable]' };
      }
    }
    await db()
      .insert(schema.apiTransactions)
      .values({
        provider: req.provider,
        operation: req.operation,
        bookingId: req.bookingId ?? null,
        method: req.method,
        url: req.url.replace(/([?&](secret|key|token)=)[^&]+/gi, '$1[REDACTED]'),
        requestBody: maskDeep(requestBody) as object,
        responseStatus: status,
        responseBody: maskDeep(truncate(responseBody)) as object,
        durationMs,
        outcome,
        errorMessage,
      });
  } catch (e) {
    logger.error({ err: e }, 'Failed to record api transaction');
  }
}

function truncate(v: unknown): unknown {
  if (typeof v === 'string' && v.length > 20000) return v.slice(0, 20000) + '…[truncated]';
  return v;
}

export async function httpRequest<T = unknown>(req: HttpRequest): Promise<HttpResponse<T>> {
  const attempts = 1 + (req.retries ?? 0);
  let lastErr: unknown;
  const guard = getGuard(req.provider);
  for (let i = 0; i < attempts; i++) {
    if (guard) {
      // Refused here = nothing was sent, so this is safe even for non-idempotent calls.
      const permit = guard.acquire();
      if (!permit.ok) {
        const open = permit.reason === 'CIRCUIT_OPEN';
        await record(req, permit.reason, 0, null, null, open ? 'Circuit open — request not sent' : 'Rate limit reached — request not sent');
        throw new AppError(
          'PROVIDER_UNAVAILABLE',
          open ? `${req.provider} is temporarily paused after repeated failures` : `${req.provider} is busy; please try again shortly`,
          { guard: permit.reason, retryAfterMs: permit.retryAfterMs },
        );
      }
    }
    try {
      const res = await once<T>(req);
      guard?.recordSuccess();
      return res;
    } catch (e) {
      lastErr = e;
      const unavailable = e instanceof AppError && (e.code === 'PROVIDER_TIMEOUT' || e.code === 'PROVIDER_UNAVAILABLE');
      // Any answer from the supplier (even a rejection) means it is up.
      if (unavailable) guard?.recordFailure(e.message);
      else guard?.recordSuccess();
      const retriable = unavailable;
      if (!retriable || i === attempts - 1) throw e;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw lastErr;
}

async function once<T>(req: HttpRequest): Promise<HttpResponse<T>> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  const headers: Record<string, string> = { Accept: req.binary ? '*/*' : req.textResponse ? 'application/xml, text/xml, application/json, */*' : 'application/json', ...req.headers };
  let body: string | undefined;
  if (req.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(req.form).toString();
  } else if (req.rawBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = req.rawBody;
  } else if (req.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(req.body);
  }

  let res: Response;
  try {
    res = await fetch(req.url, { method: req.method, headers, body, signal: controller.signal });
  } catch (e) {
    clearTimeout(timer);
    const duration = Date.now() - started;
    const aborted = (e as Error).name === 'AbortError';
    await record(req, aborted ? 'TIMEOUT' : 'NETWORK_ERROR', duration, null, null, (e as Error).message);
    throw new AppError(
      aborted ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE',
      aborted ? `${req.provider} did not respond in time` : `${req.provider} is unreachable`,
    );
  }

  const contentType = res.headers.get('content-type') ?? '';
  let json: T | null = null;
  let text: string | null = null;
  let buffer: Buffer | null = null;
  try {
    if (req.binary && !contentType.includes('json')) {
      buffer = Buffer.from(await res.arrayBuffer());
    } else {
      text = await res.text();
      if (text) {
        try {
          json = JSON.parse(text) as T;
        } catch {
          json = null;
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }
  const duration = Date.now() - started;
  const logged = json ?? (buffer ? { binary: true, bytes: buffer.length, contentType } : text);

  if (res.status === 401 || res.status === 403) {
    await record(req, 'AUTH_FAILED', duration, res.status, logged, 'Authentication failed');
    throw new AppError('PROVIDER_REJECTED', `${req.provider} rejected our credentials`, { status: res.status });
  }
  if (res.status >= 500) {
    await record(req, 'HTTP_ERROR', duration, res.status, logged, `HTTP ${res.status}`);
    throw new AppError('PROVIDER_UNAVAILABLE', `${req.provider} returned an error (${res.status})`);
  }
  if (!req.binary && !req.textResponse && text && json === null) {
    await record(req, 'INVALID_RESPONSE', duration, res.status, text, 'Non-JSON response');
    throw new AppError('PROVIDER_INVALID_RESPONSE', `${req.provider} returned an unreadable response`);
  }
  await record(req, res.status >= 400 ? 'HTTP_ERROR' : 'SUCCESS', duration, res.status, logged, res.status >= 400 ? `HTTP ${res.status}` : null);
  return { status: res.status, headers: res.headers, json, text, buffer, contentType };
}

/**
 * Record a call to an in-process supplier (the test operators), so their booking calls show in
 * Operations like any HTTP supplier's. The URL is `mock://…`, so it can't be mistaken for a real call.
 */
export async function recordInProcessCall(e: { provider: string; operation: string; bookingId?: string | null; request: unknown; response: unknown; durationMs: number; error?: AppError | Error | null }) {
  const code = e.error instanceof AppError ? e.error.code : e.error ? 'INTERNAL_ERROR' : null;
  const outcome: Outcome = !e.error ? 'SUCCESS' : code === 'PROVIDER_TIMEOUT' ? 'TIMEOUT' : code === 'PROVIDER_UNAVAILABLE' ? 'NETWORK_ERROR' : 'HTTP_ERROR';
  try {
    await db()
      .insert(schema.apiTransactions)
      .values({
        provider: e.provider,
        operation: e.operation,
        bookingId: e.bookingId ?? null,
        method: 'POST',
        url: `mock://${e.provider}/${e.operation}`,
        requestBody: maskDeep(e.request) as object,
        responseStatus: e.error ? null : 200,
        responseBody: maskDeep(truncate(e.response ?? null)) as object,
        durationMs: e.durationMs,
        outcome,
        errorMessage: e.error ? `${code}: ${e.error.message}` : null,
      });
  } catch (err) {
    logger.error({ err }, 'Failed to record in-process supplier call');
  }
}

/** Mark a recorded call as semantically invalid (e.g. JSON that cannot be mapped). */
export async function recordInvalidResponse(provider: string, operation: string, message: string, bookingId?: string | null) {
  try {
    await db().insert(schema.apiTransactions).values({
      provider,
      operation,
      bookingId: bookingId ?? null,
      method: '-',
      url: '-',
      outcome: 'INVALID_RESPONSE',
      errorMessage: message,
    });
  } catch (e) {
    logger.error({ err: e }, 'Failed to record invalid response');
  }
}
