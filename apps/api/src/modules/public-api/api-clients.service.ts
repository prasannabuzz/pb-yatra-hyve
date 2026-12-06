import { and, count, desc, eq, gte, ilike, inArray, isNull, or, type SQL } from 'drizzle-orm';
import {
  API_MAX_KEYS_PER_CLIENT,
  API_MAX_WEBHOOKS_PER_CLIENT,
  type ApiCallView,
  type ApiClientStatus,
  type ApiClientView,
  type ApiEnvironment,
  type ApiKeySecret,
  type ApiKeyView,
  type ApiScope,
  type WebhookDeliveryView,
  type WebhookEndpointView,
  type WebhookEvent,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { AppError } from '../../core/errors';
import { newKey } from './keys';
import { checkWebhookUrl, newWebhookSecret, queueTestEvent, redeliver, sealWebhookSecret } from './webhooks.service';

/**
 * API clients, keys and webhooks (7.3): what an agency manages in the Business portal (Developers), and what
 * Operations sees and can suspend. Every change is audited by the route that calls it.
 */

const MAX_CLIENTS_PER_AGENCY = 10;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

type ClientRow = typeof schema.apiClients.$inferSelect;
type KeyRow = typeof schema.apiKeys.$inferSelect;

const keyView = (k: KeyRow): ApiKeyView => ({ id: k.id, prefix: k.prefix, last4: k.last4, createdAt: k.createdAt.toISOString(), lastUsedAt: iso(k.lastUsedAt), revokedAt: iso(k.revokedAt) });

async function views(rows: ClientRow[]): Promise<ApiClientView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const keys = await db().select().from(schema.apiKeys).where(inArray(schema.apiKeys.clientId, ids)).orderBy(desc(schema.apiKeys.createdAt));
  const users = await db()
    .select({ id: schema.agencyUsers.id, name: schema.agencyUsers.fullName })
    .from(schema.agencyUsers)
    .where(inArray(schema.agencyUsers.id, [...new Set(rows.map((r) => r.actingUserId))]));
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    environment: c.environment as ApiEnvironment,
    status: c.status as ApiClientStatus,
    scopes: c.scopes as ApiScope[],
    ipAllowlist: c.ipAllowlist,
    rateLimitPerMinute: c.rateLimitPerMinute,
    actingUser: { id: c.actingUserId, name: users.find((u) => u.id === c.actingUserId)?.name ?? '' },
    suspendedReason: c.suspendedReason,
    suspendedAt: iso(c.suspendedAt),
    lastUsedAt: iso(c.lastUsedAt),
    createdAt: c.createdAt.toISOString(),
    keys: keys.filter((k) => k.clientId === c.id).map(keyView),
  }));
}

export async function listClients(agencyId: string): Promise<ApiClientView[]> {
  return views(await db().select().from(schema.apiClients).where(eq(schema.apiClients.agencyId, agencyId)).orderBy(desc(schema.apiClients.createdAt)));
}

/** The agency's client (any status), or 404. */
export async function agencyClient(agencyId: string, id: string): Promise<ClientRow> {
  const [c] = await db().select().from(schema.apiClients).where(and(eq(schema.apiClients.id, id), eq(schema.apiClients.agencyId, agencyId)));
  if (!c) throw new AppError('NOT_FOUND', 'API client not found');
  return c;
}
const notRevoked = (c: ClientRow) => {
  if (c.status === 'REVOKED') throw new AppError('CONFLICT', 'This API client has been revoked');
};

export const clientView = async (c: ClientRow) => (await views([c]))[0];

export interface ClientInput {
  name: string;
  scopes: ApiScope[];
  ipAllowlist: string[];
  rateLimitPerMinute: number;
}

async function issueKey(clientId: string, env: ApiEnvironment, userId: string): Promise<ApiKeySecret> {
  const k = newKey(env);
  const [row] = await db().insert(schema.apiKeys).values({ clientId, prefix: k.prefix, secretHash: k.secretHash, last4: k.last4, createdBy: userId }).returning();
  return { key: keyView(row), secret: k.full };
}

export async function createClient(agencyId: string, userId: string, input: ClientInput & { environment: ApiEnvironment }) {
  const [{ n }] = await db()
    .select({ n: count() })
    .from(schema.apiClients)
    .where(and(eq(schema.apiClients.agencyId, agencyId), inArray(schema.apiClients.status, ['ACTIVE', 'SUSPENDED'])));
  if (n >= MAX_CLIENTS_PER_AGENCY) throw new AppError('CONFLICT', `An agency can have up to ${MAX_CLIENTS_PER_AGENCY} API clients. Revoke one first.`);
  const [c] = await db()
    .insert(schema.apiClients)
    .values({ agencyId, name: input.name, environment: input.environment, actingUserId: userId, createdBy: userId, scopes: input.scopes, ipAllowlist: input.ipAllowlist, rateLimitPerMinute: input.rateLimitPerMinute })
    .returning();
  const secret = await issueKey(c.id, input.environment, userId);
  return { client: await clientView(c), secret };
}

export async function updateClient(agencyId: string, id: string, input: ClientInput) {
  const c = await agencyClient(agencyId, id);
  notRevoked(c);
  const changes = (['name', 'scopes', 'ipAllowlist', 'rateLimitPerMinute'] as const).filter((f) => JSON.stringify(c[f]) !== JSON.stringify(input[f]));
  const [u] = await db().update(schema.apiClients).set({ ...input, updatedAt: new Date() }).where(eq(schema.apiClients.id, id)).returning();
  return { client: await clientView(u), changes };
}

/** Final: every key stops working and every webhook is switched off. */
export async function revokeClient(agencyId: string, id: string) {
  const c = await agencyClient(agencyId, id);
  notRevoked(c);
  const now = new Date();
  await db().transaction(async (tx) => {
    await tx.update(schema.apiClients).set({ status: 'REVOKED', revokedAt: now, updatedAt: now }).where(eq(schema.apiClients.id, id));
    await tx.update(schema.apiKeys).set({ revokedAt: now }).where(and(eq(schema.apiKeys.clientId, id), isNull(schema.apiKeys.revokedAt)));
    await tx.update(schema.webhookEndpoints).set({ active: false, updatedAt: now }).where(eq(schema.webhookEndpoints.clientId, id));
  });
  return clientView(await agencyClient(agencyId, id));
}

/** A new key alongside the current one, so a program can switch over before the old key is revoked. */
export async function rotateKey(agencyId: string, id: string, userId: string) {
  const c = await agencyClient(agencyId, id);
  notRevoked(c);
  const [{ n }] = await db().select({ n: count() }).from(schema.apiKeys).where(and(eq(schema.apiKeys.clientId, id), isNull(schema.apiKeys.revokedAt)));
  if (n >= API_MAX_KEYS_PER_CLIENT) throw new AppError('CONFLICT', `A client can have ${API_MAX_KEYS_PER_CLIENT} keys at a time. Revoke the old key first.`);
  return issueKey(id, c.environment as ApiEnvironment, userId);
}

export async function revokeKey(agencyId: string, clientId: string, keyId: string) {
  await agencyClient(agencyId, clientId);
  const [k] = await db()
    .update(schema.apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(schema.apiKeys.id, keyId), eq(schema.apiKeys.clientId, clientId), isNull(schema.apiKeys.revokedAt)))
    .returning();
  if (!k) throw new AppError('NOT_FOUND', 'Key not found');
  return keyView(k);
}

// ---------------------------------------------------------------- webhooks

const endpointView = (e: typeof schema.webhookEndpoints.$inferSelect): WebhookEndpointView => ({
  id: e.id,
  url: e.url,
  events: e.events as WebhookEvent[],
  active: e.active,
  createdAt: e.createdAt.toISOString(),
});

export async function listWebhooks(agencyId: string, clientId: string) {
  await agencyClient(agencyId, clientId);
  const rows = await db()
    .select()
    .from(schema.webhookEndpoints)
    .where(and(eq(schema.webhookEndpoints.clientId, clientId), isNull(schema.webhookEndpoints.deletedAt)))
    .orderBy(desc(schema.webhookEndpoints.createdAt));
  return rows.map(endpointView);
}

async function agencyEndpoint(agencyId: string, clientId: string, endpointId: string) {
  await agencyClient(agencyId, clientId);
  const [e] = await db()
    .select()
    .from(schema.webhookEndpoints)
    .where(and(eq(schema.webhookEndpoints.id, endpointId), eq(schema.webhookEndpoints.clientId, clientId), isNull(schema.webhookEndpoints.deletedAt)));
  if (!e) throw new AppError('NOT_FOUND', 'Webhook not found');
  return e;
}

/** The signing secret is returned once. */
export async function createWebhook(agencyId: string, clientId: string, userId: string, input: { url: string; events: WebhookEvent[] }) {
  const c = await agencyClient(agencyId, clientId);
  notRevoked(c);
  const url = checkWebhookUrl(input.url);
  const [{ n }] = await db()
    .select({ n: count() })
    .from(schema.webhookEndpoints)
    .where(and(eq(schema.webhookEndpoints.clientId, clientId), isNull(schema.webhookEndpoints.deletedAt)));
  if (n >= API_MAX_WEBHOOKS_PER_CLIENT) throw new AppError('CONFLICT', `A client can have up to ${API_MAX_WEBHOOKS_PER_CLIENT} webhooks`);
  const secret = newWebhookSecret();
  const e = await db().transaction(async (tx) => {
    const [row] = await tx.insert(schema.webhookEndpoints).values({ clientId, url, events: input.events, secretEncrypted: 'pending', createdBy: userId }).returning();
    const [sealed] = await tx.update(schema.webhookEndpoints).set({ secretEncrypted: sealWebhookSecret(row.id, secret) }).where(eq(schema.webhookEndpoints.id, row.id)).returning();
    return sealed;
  });
  return { webhook: endpointView(e), secret };
}

export async function updateWebhook(agencyId: string, clientId: string, endpointId: string, input: { url: string; events: WebhookEvent[]; active: boolean }) {
  const e = await agencyEndpoint(agencyId, clientId, endpointId);
  const c = await agencyClient(agencyId, clientId);
  if (input.active) notRevoked(c);
  const url = checkWebhookUrl(input.url);
  const [u] = await db().update(schema.webhookEndpoints).set({ url, events: input.events, active: input.active, updatedAt: new Date() }).where(eq(schema.webhookEndpoints.id, e.id)).returning();
  return endpointView(u);
}

export async function rotateWebhookSecret(agencyId: string, clientId: string, endpointId: string) {
  const e = await agencyEndpoint(agencyId, clientId, endpointId);
  const secret = newWebhookSecret();
  await db().update(schema.webhookEndpoints).set({ secretEncrypted: sealWebhookSecret(e.id, secret), updatedAt: new Date() }).where(eq(schema.webhookEndpoints.id, e.id));
  return { secret };
}

export async function deleteWebhook(agencyId: string, clientId: string, endpointId: string) {
  const e = await agencyEndpoint(agencyId, clientId, endpointId);
  await db().update(schema.webhookEndpoints).set({ deletedAt: new Date(), active: false, updatedAt: new Date() }).where(eq(schema.webhookEndpoints.id, e.id));
}

export async function testWebhook(agencyId: string, clientId: string, endpointId: string) {
  const e = await agencyEndpoint(agencyId, clientId, endpointId);
  if (!e.active) throw new AppError('CONFLICT', 'Switch the webhook on first');
  return { deliveryId: await queueTestEvent(e.id) };
}

export async function listDeliveries(agencyId: string, clientId: string, page: number, pageSize = 25) {
  await agencyClient(agencyId, clientId);
  const where = eq(schema.webhookEndpoints.clientId, clientId);
  const [{ total }] = await db()
    .select({ total: count() })
    .from(schema.webhookDeliveries)
    .innerJoin(schema.webhookEndpoints, eq(schema.webhookEndpoints.id, schema.webhookDeliveries.endpointId))
    .where(where);
  const rows = await db()
    .select({ d: schema.webhookDeliveries, url: schema.webhookEndpoints.url, ref: schema.bookings.reference })
    .from(schema.webhookDeliveries)
    .innerJoin(schema.webhookEndpoints, eq(schema.webhookEndpoints.id, schema.webhookDeliveries.endpointId))
    .leftJoin(schema.bookings, eq(schema.bookings.id, schema.webhookDeliveries.bookingId))
    .where(where)
    .orderBy(desc(schema.webhookDeliveries.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const items: (WebhookDeliveryView & { url: string })[] = rows.map(({ d, url, ref }) => ({
    id: d.id,
    eventId: d.eventId,
    eventType: d.eventType,
    bookingReference: ref,
    status: d.status as WebhookDeliveryView['status'],
    attempts: d.attempts,
    lastStatusCode: d.lastStatusCode,
    lastError: d.lastError,
    lastAttemptAt: iso(d.lastAttemptAt),
    deliveredAt: iso(d.deliveredAt),
    createdAt: d.createdAt.toISOString(),
    url,
  }));
  return { items, total, page, pageSize };
}

export async function redeliverForAgency(agencyId: string, clientId: string, deliveryId: string) {
  const c = await agencyClient(agencyId, clientId);
  notRevoked(c);
  const [d] = await db()
    .select({ id: schema.webhookDeliveries.id, status: schema.webhookDeliveries.status })
    .from(schema.webhookDeliveries)
    .innerJoin(schema.webhookEndpoints, eq(schema.webhookEndpoints.id, schema.webhookDeliveries.endpointId))
    .where(and(eq(schema.webhookDeliveries.id, deliveryId), eq(schema.webhookEndpoints.clientId, clientId)));
  if (!d) throw new AppError('NOT_FOUND', 'Delivery not found');
  if (d.status === 'PENDING') throw new AppError('CONFLICT', 'This delivery is still being tried');
  await redeliver(d.id);
}

// ---------------------------------------------------------------- call log

export async function listCalls(agencyId: string | null, clientId: string, f: { page: number; failed?: boolean }, pageSize = 50) {
  if (agencyId) await agencyClient(agencyId, clientId);
  const where: SQL[] = [eq(schema.apiCallLogs.clientId, clientId)];
  if (f.failed) where.push(gte(schema.apiCallLogs.status, 400));
  const cond = and(...where);
  const [{ total }] = await db().select({ total: count() }).from(schema.apiCallLogs).where(cond);
  const rows = await db()
    .select()
    .from(schema.apiCallLogs)
    .where(cond)
    .orderBy(desc(schema.apiCallLogs.createdAt))
    .limit(pageSize)
    .offset((f.page - 1) * pageSize);
  const items: ApiCallView[] = rows.map((r) => ({
    id: r.id,
    method: r.method,
    path: r.path,
    status: r.status,
    durationMs: r.durationMs,
    ip: r.ip,
    errorCode: r.errorCode,
    bookingReference: r.bookingReference,
    createdAt: r.createdAt.toISOString(),
  }));
  return { items, total, page: f.page, pageSize };
}

// ---------------------------------------------------------------- Operations

export async function opsListClients(f: { q?: string; status?: ApiClientStatus }) {
  const where: SQL[] = [];
  if (f.status) where.push(eq(schema.apiClients.status, f.status));
  if (f.q) {
    const like = `%${f.q.replace(/[%_\\]/g, '')}%`;
    where.push(or(ilike(schema.apiClients.name, like), ilike(schema.agencies.legalName, like), ilike(schema.agencies.code, like))!);
  }
  const rows = await db()
    .select({ c: schema.apiClients, agency: { id: schema.agencies.id, code: schema.agencies.code, name: schema.agencies.legalName } })
    .from(schema.apiClients)
    .innerJoin(schema.agencies, eq(schema.agencies.id, schema.apiClients.agencyId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.apiClients.createdAt))
    .limit(200);
  const v = await views(rows.map((r) => r.c));
  const since = new Date(Date.now() - 86_400_000);
  const counts = rows.length
    ? await db()
        .select({ clientId: schema.apiCallLogs.clientId, n: count() })
        .from(schema.apiCallLogs)
        .where(and(inArray(schema.apiCallLogs.clientId, rows.map((r) => r.c.id)), gte(schema.apiCallLogs.createdAt, since)))
        .groupBy(schema.apiCallLogs.clientId)
    : [];
  return v.map((c, i) => ({ ...c, agency: rows[i].agency, callsLast24h: counts.find((x) => x.clientId === c.id)?.n ?? 0 }));
}

async function opsClient(id: string) {
  const [c] = await db().select().from(schema.apiClients).where(eq(schema.apiClients.id, id));
  if (!c) throw new AppError('NOT_FOUND', 'API client not found');
  return c;
}

export async function suspendClient(id: string, staffId: string, reason: string) {
  const c = await opsClient(id);
  if (c.status !== 'ACTIVE') throw new AppError('CONFLICT', `This API client is ${c.status.toLowerCase()}`);
  const [u] = await db().update(schema.apiClients).set({ status: 'SUSPENDED', suspendedReason: reason, suspendedBy: staffId, suspendedAt: new Date(), updatedAt: new Date() }).where(eq(schema.apiClients.id, id)).returning();
  return { client: await clientView(u), agencyId: u.agencyId };
}

export async function reinstateClient(id: string) {
  const c = await opsClient(id);
  if (c.status !== 'SUSPENDED') throw new AppError('CONFLICT', 'Only a suspended API client can be reinstated');
  const [u] = await db().update(schema.apiClients).set({ status: 'ACTIVE', suspendedReason: null, suspendedBy: null, suspendedAt: null, updatedAt: new Date() }).where(eq(schema.apiClients.id, id)).returning();
  return { client: await clientView(u), agencyId: u.agencyId };
}
