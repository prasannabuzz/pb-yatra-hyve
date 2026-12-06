import { methodOfferedIn } from '../markets/markets.service';
import { and, eq } from 'drizzle-orm';
import { PAYMENT_METHOD_INFO, TOPUP_GATEWAYS, type PaymentChannel, type PaymentMethodConfigView, type PaymentMethodKind, type PaymentMethodOption } from '@yatrahyve/shared';
import type { AppContext } from '../../context';
import { db, schema, type Db, type Tx } from '../../db/client';
import { AppError } from '../../core/errors';
import { walletPosition } from '../ledger/wallet-position';

/**
 * Payment method settings per channel (1.7). A method is offered when:
 *   - its row for the booking's channel is enabled, and
 *   - this server has it registered with working credentials, and
 *   - the booking fits its limits (amount range, time left on the hold, wallet balance).
 */

type ConfigRow = typeof schema.paymentGatewayConfigs.$inferSelect;
type BookingRow = typeof schema.bookings.$inferSelect;

/** Defaults for a new database. Gateways start on, so credentials alone switch them on as before 1.7. */
const DEFAULTS: Record<string, { sortOrder: number; enabled: boolean; minHoldMinutes?: number }> = {
  esewa: { sortOrder: 10, enabled: true },
  khalti: { sortOrder: 20, enabled: true },
  fonepay: { sortOrder: 30, enabled: false }, // not certified yet: switch on after sandbox testing
  connectips: { sortOrder: 40, enabled: false },
  bank_transfer: { sortOrder: 80, enabled: false, minHoldMinutes: 240 }, // needs account details first
  dev: { sortOrder: 90, enabled: true },
  wallet: { sortOrder: 10, enabled: true },
};

/** Create a settings row for every method × channel that has none. Never changes existing rows. */
export async function syncPaymentMethods(d: Db = db()) {
  let created = 0;
  for (const [method, info] of Object.entries(PAYMENT_METHOD_INFO)) {
    const def = DEFAULTS[method] ?? { sortOrder: 100, enabled: false };
    for (const channel of info.channels) {
      // Gateways for agencies (5.2) start off: Finance switches each on for B2B when it wants agencies to use it.
      const enabled = channel === 'B2B' && method !== 'wallet' ? false : def.enabled;
      const r = await d
        .insert(schema.paymentGatewayConfigs)
        .values({ gateway: method, channel, enabled, sortOrder: def.sortOrder, minHoldMinutes: def.minHoldMinutes ?? null })
        .onConflictDoNothing()
        .returning({ id: schema.paymentGatewayConfigs.id });
      created += r.length;
    }
  }
  return created;
}

const kindOf = (method: string): PaymentMethodKind => PAYMENT_METHOD_INFO[method]?.kind ?? 'gateway';
const nameOf = (c: ConfigRow, fallback: string) => c.label?.trim() || PAYMENT_METHOD_INFO[c.gateway]?.name || fallback;

function serverStatus(ctx: AppContext, method: string) {
  const g = ctx.payments.all().find((x) => x.code === method);
  return { registered: !!g, configured: !!g?.isConfigured(), environment: g?.environment() ?? null, gateway: g ?? null };
}

/** Is the row usable at all on this server (ignoring the booking)? */
function live(ctx: AppContext, c: ConfigRow) {
  if (!c.enabled) return false;
  if (!serverStatus(ctx, c.gateway).configured) return false;
  if (kindOf(c.gateway) === 'bank_transfer' && !c.instructions?.trim()) return false;
  return true;
}

export async function configRows(channel?: PaymentChannel, d: Tx | Db = db()) {
  const rows = await d
    .select()
    .from(schema.paymentGatewayConfigs)
    .where(channel ? eq(schema.paymentGatewayConfigs.channel, channel) : undefined);
  return rows.sort((a, b) => a.channel.localeCompare(b.channel) || a.sortOrder - b.sortOrder || a.gateway.localeCompare(b.gateway));
}

export async function configViews(ctx: AppContext): Promise<PaymentMethodConfigView[]> {
  const rows = await db()
    .select({ c: schema.paymentGatewayConfigs, by: schema.staffUsers.fullName })
    .from(schema.paymentGatewayConfigs)
    .leftJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.paymentGatewayConfigs.updatedBy));
  return rows
    .filter(({ c }) => PAYMENT_METHOD_INFO[c.gateway]) // methods removed from the code are hidden
    .filter(({ c }) => c.gateway !== 'dev' || serverStatus(ctx, 'dev').registered)
    .sort((a, b) => a.c.channel.localeCompare(b.c.channel) || a.c.sortOrder - b.c.sortOrder)
    .map(({ c, by }) => {
      const s = serverStatus(ctx, c.gateway);
      return {
        id: c.id,
        method: c.gateway,
        name: PAYMENT_METHOD_INFO[c.gateway].name,
        kind: kindOf(c.gateway),
        channel: c.channel as PaymentChannel,
        enabled: c.enabled,
        sortOrder: c.sortOrder,
        label: c.label,
        minAmount: c.minAmount,
        maxAmount: c.maxAmount,
        minHoldMinutes: c.minHoldMinutes,
        instructions: c.instructions,
        version: c.version,
        updatedAt: c.updatedAt.toISOString(),
        updatedByName: by ?? null,
        configured: s.configured,
        environment: s.environment,
        live: live(ctx, c),
        about: PAYMENT_METHOD_INFO[c.gateway].about,
      };
    });
}

export interface ConfigUpdate {
  enabled: boolean;
  sortOrder: number;
  label: string | null;
  minAmount: number | null;
  maxAmount: number | null;
  minHoldMinutes: number | null;
  instructions: string | null;
  version: number;
}

export async function updateConfig(ctx: AppContext, id: string, u: ConfigUpdate, staffId: string) {
  const [c] = await db().select().from(schema.paymentGatewayConfigs).where(eq(schema.paymentGatewayConfigs.id, id));
  if (!c) throw new AppError('NOT_FOUND', 'Payment method not found');
  const kind = kindOf(c.gateway);
  if (u.minAmount != null && u.maxAmount != null && u.maxAmount < u.minAmount) throw new AppError('VALIDATION_ERROR', 'The maximum must be at least the minimum');
  if (u.enabled && kind === 'bank_transfer' && !u.instructions?.trim()) throw new AppError('VALIDATION_ERROR', 'Add the bank account details customers should pay into before turning bank transfer on');
  if (u.enabled && c.gateway === 'dev' && ctx.env.NODE_ENV === 'production') throw new AppError('VALIDATION_ERROR', 'The test gateway can’t be used in production');
  const [saved] = await db()
    .update(schema.paymentGatewayConfigs)
    .set({
      enabled: u.enabled,
      sortOrder: u.sortOrder,
      label: u.label?.trim() || null,
      minAmount: u.minAmount,
      maxAmount: u.maxAmount,
      minHoldMinutes: u.minHoldMinutes,
      instructions: kind === 'bank_transfer' ? u.instructions?.trim() || null : null,
      version: c.version + 1,
      updatedBy: staffId,
      updatedAt: new Date(),
    })
    .where(and(eq(schema.paymentGatewayConfigs.id, id), eq(schema.paymentGatewayConfigs.version, u.version)))
    .returning();
  if (!saved) throw new AppError('CONFLICT', 'Someone else changed this payment method while you were editing. Reload to see their version.');
  return { before: c, after: saved };
}

/** Methods offered on a channel, ignoring any particular booking (site footer, /meta). */
export async function liveMethods(ctx: AppContext, channel: PaymentChannel) {
  return (await configRows(channel))
    .filter((c) => live(ctx, c))
    .map((c) => ({ code: c.gateway, name: nameOf(c, c.gateway), kind: kindOf(c.gateway), environment: serverStatus(ctx, c.gateway).environment ?? 'unknown' }));
}

const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const hours = (m: number) => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`);

/** Why `c` can't pay for `b` right now, or null when it can. */
async function blocker(c: ConfigRow, b: BookingRow, now: Date, d: Tx | Db): Promise<string | null> {
  if (c.minAmount != null && b.totalAmount < c.minAmount) return `Only for payments of at least ${npr(c.minAmount)}`;
  if (c.maxAmount != null && b.totalAmount > c.maxAmount) return `Only for payments up to ${npr(c.maxAmount)}`;
  if (c.minHoldMinutes && b.holdExpiresAt && b.holdExpiresAt.getTime() - now.getTime() < c.minHoldMinutes * 60_000) {
    return `Needs at least ${hours(c.minHoldMinutes)} before the seat hold ends, so we can confirm the transfer in time`;
  }
  if (kindOf(c.gateway) === 'wallet') {
    if (!b.agencyId) return 'Only for agency bookings';
    const available = await walletAvailable(b.agencyId, d);
    if (available < b.totalAmount) return `Wallet has ${npr(available)} available; ${npr(b.totalAmount)} is needed`;
  }
  return null;
}

/** What a wallet payment may spend: balance plus credit, within the agency hierarchy's limits (5.6). */
export async function walletAvailable(agencyId: string, d: Tx | Db = db()) {
  return (await walletPosition(agencyId, d)).available;
}

/** Whose payment methods a booking uses: an agency's (B2B), or the consumer site's, storefronts included (7.6). */
export const paymentChannelOf = (b: Pick<BookingRow, 'channel'>): PaymentChannel => (b.channel === 'B2B' ? 'B2B' : 'B2C');

/** What the payer of this booking can choose from. */
export async function methodsForBooking(ctx: AppContext, b: BookingRow, now = new Date()): Promise<PaymentMethodOption[]> {
  const out: PaymentMethodOption[] = [];
  for (const c of await configRows(paymentChannelOf(b))) {
    if (!live(ctx, c)) continue;
    // 7.2: a customer sees the methods offered in the market they booked in.
    if (paymentChannelOf(b) === 'B2C' && !(await methodOfferedIn(b.market, c.gateway))) continue;
    const reason = await blocker(c, b, now, db());
    out.push({ code: c.gateway, name: nameOf(c, c.gateway), kind: kindOf(c.gateway), environment: serverStatus(ctx, c.gateway).environment ?? 'unknown', available: !reason, reason });
  }
  return out;
}

/** Throws unless `method` may pay for `b`; returns its settings. */
export async function assertMethodAllowed(ctx: AppContext, b: BookingRow, method: string, d: Tx | Db = db()) {
  const [c] = await d
    .select()
    .from(schema.paymentGatewayConfigs)
    .where(and(eq(schema.paymentGatewayConfigs.gateway, method), eq(schema.paymentGatewayConfigs.channel, paymentChannelOf(b))));
  if (!c || !live(ctx, c) || (paymentChannelOf(b) === 'B2C' && !(await methodOfferedIn(b.market, method, d)))) throw new AppError('PAYMENT_GATEWAY_NOT_CONFIGURED', `Payment method "${PAYMENT_METHOD_INFO[method]?.name ?? method}" is not available for this booking`);
  const reason = await blocker(c, b, new Date(), d);
  if (reason) throw new AppError('VALIDATION_ERROR', reason);
  return c;
}

/**
 * Online wallet top-ups (5.5): the gateways Finance has live on the B2B configuration, among those that take a
 * top-up (eSewa, Khalti; the development gateway outside production). Their amount limits apply.
 */
export async function topupGatewayRows(ctx: AppContext, d: Tx | Db = db()) {
  return (await configRows('B2B', d))
    .filter((c) => (TOPUP_GATEWAYS as readonly string[]).includes(c.gateway) && live(ctx, c))
    .map((c) => ({ code: c.gateway, name: nameOf(c, c.gateway), minAmount: c.minAmount, maxAmount: c.maxAmount }));
}

/** YatraHyve's bank details for agency deposits: the bank-transfer method's instructions (B2B, else the site's). */
export async function bankInstructionsForAgencies(d: Tx | Db = db()) {
  const rows = (await configRows(undefined, d)).filter((c) => c.gateway === 'bank_transfer' && c.instructions?.trim());
  return (rows.find((c) => c.channel === 'B2B') ?? rows[0])?.instructions?.trim() ?? null;
}
