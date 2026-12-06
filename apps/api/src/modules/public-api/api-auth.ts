import { createHash } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import type { ApiEnvironment, ApiScope } from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { AppError, isUniqueViolation } from '../../core/errors';
import { logger } from '../../core/logger';
import { setRequestApiClient } from '../../core/locale';
import { agencyActorFor } from '../identity/agency-auth';
import { NEED_PERMISSION, type BookingNeed } from '../../routes/b2b-bookings.routes';
import { ipAllowed, parseKey, secretMatches } from './keys';

/**
 * The public API's front door (7.3), in order: the call log, the API key, the client's IP allowlist and rate
 * limit, then (per route) its scopes, and idempotency for writes. A call acts as the client's agency user, with
 * that user's permissions narrowed to the client's scopes.
 */

export interface ApiClientContext {
  id: string;
  keyId: string;
  agencyId: string;
  name: string;
  environment: ApiEnvironment;
  scopes: ApiScope[];
}

declare module 'express-serve-static-core' {
  interface Request {
    apiClient?: ApiClientContext;
  }
}

const sandboxNote = (env: ApiEnvironment) => (env === 'SANDBOX' ? 'sandbox' : 'live');

// ---------------------------------------------------------------- call log

/** Writes one api_call_logs row per call from a known client, after the answer is sent. No bodies are kept. */
export const apiCallLog: RequestHandler = (req, res, next) => {
  const started = Date.now();
  // Express resets baseUrl and path when an error leaves the router, so take them now.
  const base = req.baseUrl;
  const sub = req.path;
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const b = body as { error?: { code?: string }; booking?: { reference?: string } } | null;
    if (b?.error?.code) res.locals.apiErrorCode = b.error.code;
    if (b?.booking?.reference) res.locals.apiBookingRef = b.booking.reference;
    return json(body);
  };
  res.on('finish', () => {
    const c = req.apiClient;
    if (!c) return;
    const ref = typeof req.params?.ref === 'string' ? req.params.ref : res.locals.apiBookingRef;
    db()
      .insert(schema.apiCallLogs)
      .values({
        clientId: c.id,
        keyId: c.keyId,
        method: req.method,
        path: `${base}${req.route?.path ?? sub}`.slice(0, 200),
        status: res.statusCode,
        durationMs: Date.now() - started,
        ip: req.ip ?? null,
        errorCode: res.locals.apiErrorCode ?? null,
        idempotencyKey: res.locals.apiIdempotencyKey ?? null,
        bookingReference: typeof ref === 'string' ? ref.slice(0, 12).toUpperCase() : null,
      })
      .catch((e) => logger.error({ err: e }, 'API call log write failed'));
  });
  next();
};

// ---------------------------------------------------------------- key, IP, rate limit

const windows = new Map<string, { start: number; count: number }>();

/** A fixed one-minute window per client, in this process. Several API instances each allow the limit. */
function overLimit(res: Response, clientId: string, limit: number): boolean {
  const now = Date.now();
  let w = windows.get(clientId);
  if (!w || now - w.start >= 60_000) {
    w = { start: now, count: 0 };
    windows.set(clientId, w);
  }
  w.count++;
  res.setHeader('RateLimit-Limit', String(limit));
  res.setHeader('RateLimit-Remaining', String(Math.max(0, limit - w.count)));
  res.setHeader('RateLimit-Reset', String(Math.ceil((w.start + 60_000 - now) / 1000)));
  return w.count > limit;
}
/** Tests: forget the counts. */
export const resetApiRateLimits = () => windows.clear();

const touched = new Map<string, number>();
/** Last-used times, written at most once a minute per key. */
function touch(clientId: string, keyId: string) {
  const now = Date.now();
  if (now - (touched.get(keyId) ?? 0) < 60_000) return;
  touched.set(keyId, now);
  const at = new Date(now);
  Promise.all([
    db().update(schema.apiKeys).set({ lastUsedAt: at }).where(eq(schema.apiKeys.id, keyId)),
    db().update(schema.apiClients).set({ lastUsedAt: at }).where(eq(schema.apiClients.id, clientId)),
  ]).catch((e) => logger.warn({ err: e }, 'Could not record API key use'));
}

export async function authenticateApiKey(req: Request, res: Response, next: NextFunction) {
  try {
    const h = req.get('authorization') ?? '';
    const m = /^Bearer\s+(\S+)$/i.exec(h);
    if (!m) throw new AppError('UNAUTHORIZED', 'Send your API key as "Authorization: Bearer <key>"');
    const parsed = parseKey(m[1]);
    if (!parsed) throw new AppError('UNAUTHORIZED', 'This API key is not valid');
    const [row] = await db()
      .select({ k: schema.apiKeys, c: schema.apiClients })
      .from(schema.apiKeys)
      .innerJoin(schema.apiClients, eq(schema.apiClients.id, schema.apiKeys.clientId))
      .where(and(eq(schema.apiKeys.prefix, parsed.prefix), isNull(schema.apiKeys.revokedAt)));
    if (!row || !secretMatches(parsed.secret, row.k.secretHash) || row.c.environment !== parsed.environment) throw new AppError('UNAUTHORIZED', 'This API key is not valid');
    const c = row.c;
    if (c.status === 'REVOKED') throw new AppError('UNAUTHORIZED', 'This API key is not valid');
    // From here the client is known: its calls are logged, refusals included.
    req.apiClient = { id: c.id, keyId: row.k.id, agencyId: c.agencyId, name: c.name, environment: c.environment as ApiEnvironment, scopes: c.scopes as ApiScope[] };
    if (c.status === 'SUSPENDED') throw new AppError('FORBIDDEN', 'YatraHyve has suspended this API client. Contact YatraHyve.');
    if (!ipAllowed(req.ip, c.ipAllowlist)) throw new AppError('FORBIDDEN', `Calls from ${req.ip ?? 'this address'} are not allowed for this API client`);
    if (overLimit(res, c.id, c.rateLimitPerMinute)) throw new AppError('RATE_LIMITED', `This API client may make ${c.rateLimitPerMinute} calls a minute`);
    const actor = await agencyActorFor(c.actingUserId);
    if (actor.agency.id !== c.agencyId) throw new AppError('UNAUTHORIZED', 'This API key is not valid');
    req.agencyUser = actor;
    setRequestApiClient({ id: c.id, agencyId: c.agencyId, sandbox: c.environment === 'SANDBOX' });
    res.setHeader('YatraHyve-Environment', sandboxNote(c.environment as ApiEnvironment));
    touch(c.id, row.k.id);
    next();
  } catch (e) {
    next(e);
  }
}

// ---------------------------------------------------------------- scopes

/** The route's need: the client must hold the scope, and its agency user the permission. */
export function apiNeed(need: BookingNeed): RequestHandler {
  return (req, _res, next) => {
    const c = req.apiClient;
    if (!c || !req.agencyUser) return next(new AppError('UNAUTHORIZED', 'Send your API key as "Authorization: Bearer <key>"'));
    if (need !== 'catalog' && !c.scopes.includes(need)) return next(new AppError('FORBIDDEN', `This API client doesn’t have the "${need}" scope`));
    const perm = NEED_PERMISSION[need];
    if (perm && !req.agencyUser.permissions.has(perm)) return next(new AppError('FORBIDDEN', 'The agency user this API client acts as no longer has permission for this'));
    next();
  };
}

// ---------------------------------------------------------------- idempotency

/** Writes that need an Idempotency-Key: creating a booking, holding again, paying, cancelling. */
export const isApiWrite = (req: Request) => req.method === 'POST' && (/\/bookings$/.test(req.path) || /^\/bookings\/[^/]+\/(reserve|pay|cancel)$/.test(req.path));

/**
 * The first answer to a client's key is stored and replayed for a retry of the same request
 * (`Idempotent-Replayed: true`); the key with a different request is refused, and so is a retry while the first
 * is still running. A 5xx or rate-limited answer isn't kept, so it can be retried. The key handed to the booking
 * services is made unique to the client, so two agencies can't collide.
 */
export async function apiIdempotency(req: Request, res: Response, next: NextFunction) {
  if (!isApiWrite(req) || !req.apiClient) return next();
  try {
    const key = req.get('idempotency-key')?.trim() ?? '';
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw new AppError('VALIDATION_ERROR', 'Send an Idempotency-Key header (8–80 letters, digits, - or _) with every booking, payment and cancellation');
    const clientId = req.apiClient.id;
    res.locals.apiIdempotencyKey = key;
    const requestHash = createHash('sha256').update(`${req.method} ${req.path}\n${JSON.stringify(req.body ?? null)}`).digest('hex');
    let mine = false;
    try {
      const ins = await db().insert(schema.apiIdempotencyKeys).values({ clientId, key, requestHash }).onConflictDoNothing().returning({ id: schema.apiIdempotencyKeys.id });
      mine = ins.length > 0;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
    if (!mine) {
      const [prev] = await db()
        .select()
        .from(schema.apiIdempotencyKeys)
        .where(and(eq(schema.apiIdempotencyKeys.clientId, clientId), eq(schema.apiIdempotencyKeys.key, key)));
      if (!prev) throw new AppError('IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is still being processed. Try again shortly.');
      if (prev.requestHash !== requestHash) throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different request');
      if (prev.status === null) throw new AppError('IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is still being processed. Try again shortly.');
      res.setHeader('Idempotent-Replayed', 'true');
      return res.status(prev.status).json(prev.response);
    }
    // The booking services see a key of this client's own.
    req.headers['idempotency-key'] = `api-${createHash('sha256').update(`${clientId}:${key}`).digest('hex').slice(0, 40)}`;
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
      const status = res.statusCode;
      const where = and(eq(schema.apiIdempotencyKeys.clientId, clientId), eq(schema.apiIdempotencyKeys.key, key));
      const save = status >= 500 || status === 429 ? db().delete(schema.apiIdempotencyKeys).where(where) : db().update(schema.apiIdempotencyKeys).set({ status, response: body as object }).where(where);
      save.then(
        () => json(body),
        (e) => {
          logger.error({ err: e }, 'Idempotency record write failed');
          json(body);
        },
      );
      return res;
    };
    next();
  } catch (e) {
    next(e);
  }
}
