import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { WEBHOOK_MAX_ATTEMPTS, type BookingStatus, type WebhookEvent } from '@yatrahyve/shared';
import { db, schema, type Db, type Tx } from '../../db/client';
import { env } from '../../config/env';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { personalDataBox } from '../../core/personal-data';
import { enqueueJob, registerJobHandler } from '../jobs/jobs.service';
import { registerSchedule } from '../jobs/scheduler';

/**
 * Webhooks (7.3): booking events sent to the URLs an API client registered, for the bookings that client made.
 *
 * - Queued in the same transaction as the status change (`webhookOnTransition`), one delivery per endpoint, and
 *   sent by the job queue, which retries with backoff (WEBHOOK_MAX_ATTEMPTS attempts, about two hours in all).
 * - Signed: `YatraHyve-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" with the endpoint's
 *   secret>`. Receivers check the signature and the time, and use the event id to ignore repeats.
 * - The secret is encrypted at rest (AGENCY_DATA_KEY), bound to the endpoint.
 * - In production a URL must be https and must not resolve to a private, loopback or link-local address.
 */

export const WEBHOOK_JOB = 'webhook.deliver';
const TIMEOUT_MS = 10_000;

/** The event a status change raises, if any. */
export function eventFor(to: BookingStatus): WebhookEvent | null {
  if (to === 'TICKETED') return 'booking.confirmed';
  if (to === 'FAILED' || to === 'TICKETING_FAILED' || to === 'EXPIRED') return 'booking.failed';
  if (to === 'CANCELLED') return 'booking.cancelled';
  if (to === 'REFUNDED') return 'booking.refunded';
  return null;
}

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;
const secretContext = (endpointId: string) => `webhook:${endpointId}`;
export const sealWebhookSecret = (endpointId: string, secret: string) => personalDataBox().seal(secret, secretContext(endpointId)).encrypted;
const openWebhookSecret = (endpointId: string, sealed: string) => personalDataBox().open(sealed, secretContext(endpointId));

export function signPayload(secret: string, body: string, timestamp: number): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

// ---------------------------------------------------------------- URL checks

const PRIVATE = new BlockList();
for (const [a, b] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
] as const)
  PRIVATE.addSubnet(a, b, 'ipv4');
for (const [a, b] of [
  ['::', 127],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  PRIVATE.addSubnet(a, b, 'ipv6');

const isPrivate = (ip: string) => {
  const plain = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  return PRIVATE.check(plain, isIP(plain) === 6 ? 'ipv6' : 'ipv4');
};

/** A URL the agency may register. Production: https, a public host. Elsewhere http and local hosts are allowed. */
export function checkWebhookUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Enter a full web address, like https://example.com/yatrahyve/webhooks');
  }
  const prod = env().NODE_ENV === 'production';
  if (u.protocol !== 'https:' && (prod || u.protocol !== 'http:')) throw new AppError('VALIDATION_ERROR', 'The webhook address must start with https://');
  if (u.username || u.password) throw new AppError('VALIDATION_ERROR', 'The webhook address can’t contain a user name or password');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (prod && (host === 'localhost' || host.endsWith('.localhost') || (isIP(host) && isPrivate(host)))) {
    throw new AppError('VALIDATION_ERROR', 'The webhook address must be reachable on the internet');
  }
  u.hash = '';
  return u.toString();
}

/** At delivery: the host must still resolve to public addresses (a DNS change can't point us inside). */
async function assertDeliverable(url: string) {
  if (env().NODE_ENV !== 'production') return;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivate(a.address))) throw new Error('The address resolves to a private network');
}

// ---------------------------------------------------------------- queueing

/** Queue the event for a booking's status change, if an API client made it and listens for it. */
export async function webhookOnTransition(tx: Tx, bookingId: string, from: BookingStatus, to: BookingStatus) {
  const type = eventFor(to);
  if (!type) return;
  const [b] = await tx
    .select({
      apiClientId: schema.bookings.apiClientId,
      reference: schema.bookings.reference,
      productType: schema.bookings.productType,
      totalAmount: schema.bookings.totalAmount,
      currency: schema.bookings.currency,
      pnr: schema.bookings.pnr,
    })
    .from(schema.bookings)
    .where(eq(schema.bookings.id, bookingId));
  if (!b?.apiClientId) return;
  const [client] = await tx.select({ status: schema.apiClients.status, environment: schema.apiClients.environment }).from(schema.apiClients).where(eq(schema.apiClients.id, b.apiClientId));
  if (!client || client.status !== 'ACTIVE') return;
  const endpoints = await tx
    .select()
    .from(schema.webhookEndpoints)
    .where(and(eq(schema.webhookEndpoints.clientId, b.apiClientId), eq(schema.webhookEndpoints.active, true), isNull(schema.webhookEndpoints.deletedAt)));
  const targets = endpoints.filter((e) => e.events.includes(type));
  if (!targets.length) return;
  const eventId = randomUUID();
  const payload = {
    id: eventId,
    type,
    created: new Date().toISOString(),
    sandbox: client.environment === 'SANDBOX',
    data: { booking: { reference: b.reference, product: b.productType, status: to, previousStatus: from, totalAmount: b.totalAmount, currency: b.currency, pnr: b.pnr } },
  };
  for (const e of targets) await queueDelivery(tx, { endpointId: e.id, eventId, eventType: type, bookingId, payload });
}

async function queueDelivery(tx: Tx | Db, d: { endpointId: string; eventId: string; eventType: string; bookingId: string | null; payload: unknown }) {
  const [row] = await tx.insert(schema.webhookDeliveries).values(d).returning({ id: schema.webhookDeliveries.id });
  await enqueueJob(tx, WEBHOOK_JOB, { deliveryId: row.id }, { maxAttempts: WEBHOOK_MAX_ATTEMPTS });
  return row.id;
}

/** A `ping` event to check an endpoint receives and verifies our calls. */
export async function queueTestEvent(endpointId: string) {
  const eventId = randomUUID();
  const payload = { id: eventId, type: 'ping', created: new Date().toISOString(), data: {} };
  return queueDelivery(db(), { endpointId, eventId, eventType: 'ping', bookingId: null, payload });
}

/** Send a delivery again from the start (after the receiver is fixed). */
export async function redeliver(deliveryId: string) {
  await db().update(schema.webhookDeliveries).set({ status: 'PENDING', lastError: null }).where(eq(schema.webhookDeliveries.id, deliveryId));
  await enqueueJob(db(), WEBHOOK_JOB, { deliveryId }, { maxAttempts: WEBHOOK_MAX_ATTEMPTS });
}

// ---------------------------------------------------------------- delivery

/** One attempt. Throws to have the job queue try again later. */
export async function deliver(deliveryId: string, fetchImpl: typeof fetch = fetch) {
  const [row] = await db()
    .select({ d: schema.webhookDeliveries, e: schema.webhookEndpoints, clientStatus: schema.apiClients.status })
    .from(schema.webhookDeliveries)
    .innerJoin(schema.webhookEndpoints, eq(schema.webhookEndpoints.id, schema.webhookDeliveries.endpointId))
    .innerJoin(schema.apiClients, eq(schema.apiClients.id, schema.webhookEndpoints.clientId))
    .where(eq(schema.webhookDeliveries.id, deliveryId));
  if (!row || row.d.status === 'DELIVERED') return;
  const stop = async (why: string) => {
    await db().update(schema.webhookDeliveries).set({ status: 'FAILED', lastError: why }).where(eq(schema.webhookDeliveries.id, deliveryId));
  };
  if (row.e.deletedAt || !row.e.active) return stop('The endpoint was switched off or removed');
  if (row.clientStatus !== 'ACTIVE') return stop('The API client is suspended or revoked');

  const body = JSON.stringify(row.d.payload);
  const ts = Math.floor(Date.now() / 1000);
  const now = new Date();
  let status: number | null = null;
  let error: string | null = null;
  try {
    await assertDeliverable(row.e.url);
    const res = await fetchImpl(row.e.url, {
      method: 'POST',
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'YatraHyve-Webhooks/1',
        'YatraHyve-Event': row.d.eventType,
        'YatraHyve-Event-Id': row.d.eventId,
        'YatraHyve-Signature': signPayload(openWebhookSecret(row.e.id, row.e.secretEncrypted), body, ts),
      },
    });
    status = res.status;
    await res.body?.cancel().catch(() => undefined);
    if (res.status < 200 || res.status >= 300) error = `The endpoint answered ${res.status}`;
  } catch (e) {
    error = ((e as Error).name === 'TimeoutError' ? `No answer within ${TIMEOUT_MS / 1000} seconds` : (e as Error).message).slice(0, 500);
  }
  await db()
    .update(schema.webhookDeliveries)
    .set({
      attempts: row.d.attempts + 1,
      lastAttemptAt: now,
      lastStatusCode: status,
      lastError: error,
      ...(error ? {} : { status: 'DELIVERED', deliveredAt: now }),
    })
    .where(eq(schema.webhookDeliveries.id, deliveryId));
  if (error) throw new Error(error);
}

registerJobHandler<{ deliveryId: string }>(WEBHOOK_JOB, (p) => deliver(p.deliveryId), {
  label: (p) => `Webhook ${p.deliveryId.slice(0, 8)}`,
  onDead: async (p) => {
    await db().update(schema.webhookDeliveries).set({ status: 'FAILED' }).where(and(eq(schema.webhookDeliveries.id, p.deliveryId), eq(schema.webhookDeliveries.status, 'PENDING')));
  },
});

// ---------------------------------------------------------------- housekeeping

/** Call logs and deliveries are kept 90 days, idempotency records 7 days. */
export async function apiHousekeeping(now = new Date()) {
  const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
  const calls = await db().delete(schema.apiCallLogs).where(lt(schema.apiCallLogs.createdAt, days(90))).returning({ id: schema.apiCallLogs.id });
  const keys = await db().delete(schema.apiIdempotencyKeys).where(lt(schema.apiIdempotencyKeys.createdAt, days(7))).returning({ id: schema.apiIdempotencyKeys.id });
  const sent = await db()
    .delete(schema.webhookDeliveries)
    .where(and(lt(schema.webhookDeliveries.createdAt, days(90)), eq(schema.webhookDeliveries.status, 'DELIVERED')))
    .returning({ id: schema.webhookDeliveries.id })
    .catch((e) => {
      logger.warn({ err: e }, 'Could not prune webhook deliveries');
      return [];
    });
  return { calls: calls.length, idempotencyKeys: keys.length, deliveries: sent.length };
}

registerSchedule({
  name: 'api.housekeeping',
  label: 'Public API housekeeping',
  description: 'Removes API call logs and delivered webhooks older than 90 days, and idempotency records older than 7 days.',
  intervalSeconds: () => 6 * 3600,
  run: () => apiHousekeeping(),
});
