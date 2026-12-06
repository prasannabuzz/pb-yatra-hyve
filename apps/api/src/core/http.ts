import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z, ZodError } from 'zod';
import { db, schema } from '../db/client';
import { AppError, isAppError } from './errors';
import { logger } from './logger';
import { st } from './i18n';

export const asyncHandler = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  // `handler` lets the route-coverage test (3.7) read the wrapped function.
  Object.assign(
    (req: Request, res: Response, next: NextFunction) => {
      fn(req, res, next).catch(next);
    },
    { handler: fn },
  );

export function parse<T extends z.ZodTypeAny>(schemaDef: T, data: unknown): z.infer<T> {
  const r = schemaDef.safeParse(data);
  if (!r.success) {
    const issues = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw new AppError('VALIDATION_ERROR', issues[0] ? `${issues[0].path ? issues[0].path + ': ' : ''}${issues[0].message}` : 'Invalid input', { issues });
  }
  return r.data;
}

/**
 * 7.1: an error message in the request's language. A validation message ("field: message") is shown as its
 * translated message when there is one, else as the translated "Invalid input": never English on a translated page.
 */
function localMessage(locale: string, err: AppError): string {
  if (locale === 'en') return err.message;
  const whole = st(locale, err.message);
  if (whole !== err.message) return whole;
  const issue = (err.details as { issues?: { message?: unknown }[] } | undefined)?.issues?.[0];
  if (err.code !== 'VALIDATION_ERROR' || !issue) return whole;
  const m = typeof issue.message === 'string' ? st(locale, issue.message) : null;
  return m && m !== issue.message ? m : st(locale, 'Invalid input');
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (isAppError(err)) {
    if (err.status >= 500) logger.warn({ code: err.code, msg: err.message, path: req.path }, 'Request failed');
    // 7.1: the message in the site's language when it has a translation; the code stays the same for the apps.
    return res.status(err.status).json({ error: { code: err.code, message: localMessage(req.locale, err), details: err.details } });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: st(req.locale, 'Invalid input'), details: err.issues } });
  }
  if ((err as { type?: string })?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: st(req.locale, 'Malformed JSON') } });
  }
  logger.error({ err, path: req.path }, 'Unhandled error');
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: st(req.locale, 'Something went wrong. Please try again.') } });
}

/** CSRF defence: state-changing requests must carry the custom header (cannot be sent cross-site without CORS preflight). */
export function requireAppHeader(exempt: RegExp[] = []): RequestHandler {
  return (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (exempt.some((r) => r.test(req.path))) return next();
    if (req.get('x-requested-with') !== 'yatrahyve') return next(new AppError('FORBIDDEN', 'Missing request header'));
    next();
  };
}

export async function audit(
  req: Request,
  action: string,
  entity?: { type: string; id: string },
  metadata?: Record<string, unknown>,
) {
  try {
    await db()
      .insert(schema.auditLogs)
      .values({
        actorType: req.staff ? 'staff' : req.agencyUser ? 'agency' : req.customer ? 'customer' : 'anonymous',
        actorId: req.staff?.id ?? req.agencyUser?.id ?? req.customer?.sub ?? null,
        action,
        entityType: entity?.type ?? null,
        entityId: entity?.id ?? null,
        metadata: req.staff ? { ...(metadata ?? {}), actorName: req.staff.fullName } : req.apiClient ? { ...(metadata ?? {}), apiClientId: req.apiClient.id } : (metadata ?? null),
        ip: req.ip ?? null,
      });
  } catch (e) {
    logger.error({ err: e }, 'Audit write failed');
  }
}
