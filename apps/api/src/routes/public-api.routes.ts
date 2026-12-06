import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { API_CLIENT_STATUSES, API_ENVIRONMENTS, API_RATE_LIMIT_MAX, API_SCOPES, WEBHOOK_EVENTS } from '@yatrahyve/shared';
import { AppError } from '../core/errors';
import { asyncHandler, audit, parse } from '../core/http';
import { requireAgency } from '../modules/identity/agency-auth';
import { requirePermission } from '../modules/identity/staff-auth';
import { apiCallLog, apiIdempotency, apiNeed, authenticateApiKey } from '../modules/public-api/api-auth';
import { normaliseIpEntry } from '../modules/public-api/keys';
import { openApiDocument } from '../modules/public-api/openapi';
import {
  createClient,
  createWebhook,
  deleteWebhook,
  listCalls,
  listClients,
  listDeliveries,
  listWebhooks,
  opsListClients,
  redeliverForAgency,
  reinstateClient,
  revokeClient,
  revokeKey,
  rotateKey,
  rotateWebhookSecret,
  suspendClient,
  testWebhook,
  updateClient,
  updateWebhook,
} from '../modules/public-api/api-clients.service';
import { b2bBookingRoutes } from './b2b-bookings.routes';

/**
 * The public booking API (7.3).
 * - `/api/v1`: the Business portal's booking routes behind an API key, so both share one contract.
 * - `/api/b2b/developers/…`: the agency's API clients, keys, webhooks and call log (`b2b.api.manage`).
 * - `/api/admin/api-clients`: Operations sees every client and can suspend one.
 */

const pass: RequestHandler = (_req, _res, next) => next();

export function apiV1Routes(): Router {
  const r = Router();
  r.get('/openapi.json', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(openApiDocument(`${req.ctx.env.PUBLIC_API_URL.replace(/\/$/, '')}/api/v1`));
  });
  r.use(apiCallLog, authenticateApiKey, apiIdempotency);
  // The client's own rate limit applies (authenticateApiKey); the portal's per-address limits don't.
  r.use(b2bBookingRoutes({ guard: apiNeed, searchLimiter: pass, bookingLimiter: pass }));
  r.use((_req, _res, next) => next(new AppError('NOT_FOUND', 'Not found')));
  return r;
}

// ---------------------------------------------------------------- the agency's developer settings

const ipList = z
  .array(z.string().trim().max(50))
  .max(20, 'Up to 20 addresses or ranges')
  .transform((list, ctx) => {
    const out: string[] = [];
    for (const raw of list.filter(Boolean)) {
      const n = normaliseIpEntry(raw);
      if (!n) ctx.addIssue({ code: 'custom', message: `"${raw}" is not an IP address or range` });
      else if (!out.includes(n)) out.push(n);
    }
    return out;
  });
const clientBody = z
  .object({
    name: z.string().trim().min(2, 'Name the client, like "Booking website"').max(80),
    scopes: z
      .array(z.enum(API_SCOPES))
      .min(1, 'Choose at least one scope')
      .transform((s) => [...new Set(s)]),
    ipAllowlist: ipList.default([]),
    rateLimitPerMinute: z.number().int().min(1).max(API_RATE_LIMIT_MAX).default(60),
  })
  .strict();
const webhookBody = z
  .object({
    url: z.string().trim().min(8).max(500),
    events: z
      .array(z.enum(WEBHOOK_EVENTS))
      .min(1, 'Choose at least one event')
      .transform((e) => [...new Set(e)]),
  })
  .strict();
const pageQuery = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1), failed: z.enum(['true', 'false']).optional() });

export function developerRoutes(): Router {
  const r = Router();
  const manage = requireAgency('b2b.api.manage');
  const agencyId = (req: Parameters<RequestHandler>[0]) => req.agencyUser!.agency.id;
  const cid = (req: Parameters<RequestHandler>[0]) => parse(z.string().uuid(), req.params.id);

  r.get(
    '/developers/clients',
    manage,
    asyncHandler(async (req, res) => res.json({ clients: await listClients(agencyId(req)), docsUrl: `${req.ctx.env.PUBLIC_API_URL.replace(/\/$/, '')}/api/v1/openapi.json` })),
  );
  r.post(
    '/developers/clients',
    manage,
    asyncHandler(async (req, res) => {
      const body = parse(clientBody.extend({ environment: z.enum(API_ENVIRONMENTS) }).strict(), req.body);
      const out = await createClient(agencyId(req), req.agencyUser!.id, body);
      await audit(req, 'b2b.api.client.create', { type: 'api_client', id: out.client.id }, { name: body.name, environment: body.environment, scopes: body.scopes, key: out.secret.key.prefix });
      res.status(201).json(out);
    }),
  );
  r.put(
    '/developers/clients/:id',
    manage,
    asyncHandler(async (req, res) => {
      const body = parse(clientBody, req.body);
      const out = await updateClient(agencyId(req), cid(req), body);
      await audit(req, 'b2b.api.client.update', { type: 'api_client', id: out.client.id }, { changes: out.changes });
      res.json({ client: out.client });
    }),
  );
  r.post(
    '/developers/clients/:id/revoke',
    manage,
    asyncHandler(async (req, res) => {
      const client = await revokeClient(agencyId(req), cid(req));
      await audit(req, 'b2b.api.client.revoke', { type: 'api_client', id: client.id });
      res.json({ client });
    }),
  );
  r.post(
    '/developers/clients/:id/keys',
    manage,
    asyncHandler(async (req, res) => {
      const out = await rotateKey(agencyId(req), cid(req), req.agencyUser!.id);
      await audit(req, 'b2b.api.key.create', { type: 'api_client', id: cid(req) }, { key: out.key.prefix });
      res.status(201).json(out);
    }),
  );
  r.post(
    '/developers/clients/:id/keys/:keyId/revoke',
    manage,
    asyncHandler(async (req, res) => {
      const key = await revokeKey(agencyId(req), cid(req), parse(z.string().uuid(), req.params.keyId));
      await audit(req, 'b2b.api.key.revoke', { type: 'api_client', id: cid(req) }, { key: key.prefix });
      res.json({ key });
    }),
  );
  r.get(
    '/developers/clients/:id/calls',
    manage,
    asyncHandler(async (req, res) => {
      const q = parse(pageQuery, req.query);
      res.json(await listCalls(agencyId(req), cid(req), { page: q.page, failed: q.failed === 'true' }));
    }),
  );

  // webhooks
  r.get(
    '/developers/clients/:id/webhooks',
    manage,
    asyncHandler(async (req, res) => res.json({ webhooks: await listWebhooks(agencyId(req), cid(req)) })),
  );
  r.post(
    '/developers/clients/:id/webhooks',
    manage,
    asyncHandler(async (req, res) => {
      const out = await createWebhook(agencyId(req), cid(req), req.agencyUser!.id, parse(webhookBody, req.body));
      await audit(req, 'b2b.api.webhook.create', { type: 'webhook', id: out.webhook.id }, { url: out.webhook.url, events: out.webhook.events });
      res.status(201).json(out);
    }),
  );
  r.put(
    '/developers/clients/:id/webhooks/:webhookId',
    manage,
    asyncHandler(async (req, res) => {
      const body = parse(webhookBody.extend({ active: z.boolean() }).strict(), req.body);
      const webhook = await updateWebhook(agencyId(req), cid(req), parse(z.string().uuid(), req.params.webhookId), body);
      await audit(req, 'b2b.api.webhook.update', { type: 'webhook', id: webhook.id }, { url: webhook.url, events: webhook.events, active: webhook.active });
      res.json({ webhook });
    }),
  );
  r.post(
    '/developers/clients/:id/webhooks/:webhookId/secret',
    manage,
    asyncHandler(async (req, res) => {
      const id = parse(z.string().uuid(), req.params.webhookId);
      const out = await rotateWebhookSecret(agencyId(req), cid(req), id);
      await audit(req, 'b2b.api.webhook.secret', { type: 'webhook', id });
      res.json(out);
    }),
  );
  r.post(
    '/developers/clients/:id/webhooks/:webhookId/delete',
    manage,
    asyncHandler(async (req, res) => {
      const id = parse(z.string().uuid(), req.params.webhookId);
      await deleteWebhook(agencyId(req), cid(req), id);
      await audit(req, 'b2b.api.webhook.delete', { type: 'webhook', id });
      res.json({ ok: true });
    }),
  );
  r.post(
    '/developers/clients/:id/webhooks/:webhookId/test',
    manage,
    asyncHandler(async (req, res) => res.status(202).json(await testWebhook(agencyId(req), cid(req), parse(z.string().uuid(), req.params.webhookId)))),
  );
  r.get(
    '/developers/clients/:id/deliveries',
    manage,
    asyncHandler(async (req, res) => res.json(await listDeliveries(agencyId(req), cid(req), parse(pageQuery, req.query).page))),
  );
  r.post(
    '/developers/clients/:id/deliveries/:deliveryId/retry',
    manage,
    asyncHandler(async (req, res) => {
      await redeliverForAgency(agencyId(req), cid(req), parse(z.string().uuid(), req.params.deliveryId));
      res.status(202).json({ ok: true });
    }),
  );
  return r;
}

// ---------------------------------------------------------------- Operations

export function adminApiClientRoutes(): Router {
  const r = Router();
  r.get(
    '/api-clients',
    requirePermission('agency.view'),
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ q: z.string().trim().max(80).optional(), status: z.enum(API_CLIENT_STATUSES).optional() }), req.query);
      res.json({ clients: await opsListClients({ q: q.q || undefined, status: q.status }) });
    }),
  );
  r.get(
    '/api-clients/:id/calls',
    requirePermission('agency.view'),
    asyncHandler(async (req, res) => {
      const q = parse(pageQuery, req.query);
      res.json(await listCalls(null, parse(z.string().uuid(), req.params.id), { page: q.page, failed: q.failed === 'true' }));
    }),
  );
  r.post(
    '/api-clients/:id/suspend',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Give a reason the agency will see').max(500) }).strict(), req.body);
      const out = await suspendClient(parse(z.string().uuid(), req.params.id), req.staff!.id, reason);
      await audit(req, 'api_client.suspend', { type: 'api_client', id: out.client.id }, { agencyId: out.agencyId, reason });
      res.json({ client: out.client });
    }),
  );
  r.post(
    '/api-clients/:id/reinstate',
    requirePermission('agency.manage'),
    asyncHandler(async (req, res) => {
      const out = await reinstateClient(parse(z.string().uuid(), req.params.id));
      await audit(req, 'api_client.reinstate', { type: 'api_client', id: out.client.id }, { agencyId: out.agencyId });
      res.json({ client: out.client });
    }),
  );
  return r;
}
