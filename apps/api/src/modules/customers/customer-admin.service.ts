/**
 * Customer management for Operations (3.3): the customer list and profile, and deactivating or
 * reactivating an account.
 *
 * A customer is everyone who has booked (grouped by contact email, case-insensitive) plus registered
 * accounts that haven't booked yet. Guests have no account, so only registered customers can be deactivated.
 * Deactivating blocks sign-in and ends every session (the token version is bumped); it doesn't touch
 * bookings, which Operations still manages as usual.
 */
import { and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type {
  AdminCustomerPayment,
  AdminCustomerRefund,
  AdminCustomerRow,
  AdminCustomerSupportTicket,
  CustomerAccountInfo,
  CustomerActivity,
  CustomerSegment,
} from '@yatrahyve/shared';
import { db, schema } from '../../db/client';
import { outboundRouteSql } from '../bookings/route-label';
import { AppError } from '../../core/errors';
import { bookingRows, customerIdFor } from '../admin/admin-queries';

type Rows<T> = { rows: T[] };
const rowsOf = <T>(r: unknown) => ((r as Rows<T>).rows ?? (r as T[])) as T[];
const iso = (d: Date | string | null | undefined) => (d == null ? null : new Date(d).toISOString());
const r2 = (n: number) => Math.round(n * 100) / 100;

interface CustomerSqlRow {
  email: string;
  name: string;
  phone: string | null;
  user_id: string | null;
  is_active: boolean | null;
  email_verified_at: Date | string | null;
  phone_verified_at: Date | string | null;
  user_phone: string | null;
  created_at: Date | string | null;
  bookings: number;
  ticketed: number;
  total_spent: number;
  last_booking_at: Date | string | null;
  favourite_route: string | null;
  open_support: number;
}

/** Everyone who has booked (by contact email) plus registered accounts that haven't booked yet. */
const customersCte = sql`
  with b as (
    select lower(bk.contact_email) as email,
           count(*)::int as bookings,
           max(bk.created_at) as last_booking_at,
           min(bk.created_at) as first_booking_at,
           (array_agg(bk.contact_name order by bk.created_at desc))[1] as name,
           (array_agg(bk.contact_phone order by bk.created_at desc))[1] as phone,
           -- Reached TICKETED at some point: an issued e-ticket or confirmed bus seats (as the 3.2 reports count "sold").
           sum(case when exists (select 1 from booking_status_history h where h.booking_id = bk.id and h.to_status = 'TICKETED') then 1 else 0 end)::int as ticketed,
           mode() within group (order by coalesce(${outboundRouteSql('bk.id')}, bt.origin || '–' || bt.destination)) as favourite_route
      from bookings bk
      left join booking_bus_trips bt on bt.booking_id = bk.id
     -- Consumers only: an agency's bookings are for the agency's customers, who aren't YatraHyve's (5.3).
     where bk.channel = 'B2C'
     group by 1
  ),
  spent as (
    select lower(bk.contact_email) as email, sum(coalesce(p.verified_amount, p.amount))::float as total
      from payments p join bookings bk on bk.id = p.booking_id
     where p.status = 'SUCCESS' and bk.channel = 'B2C'
     group by 1
  ),
  c as (
    select coalesce(b.email, lower(u.email)) as email,
           coalesce(u.full_name, b.name) as name,
           coalesce(u.phone, b.phone) as phone,
           u.id as user_id,
           u.is_active,
           u.email_verified_at,
           u.phone_verified_at,
           u.phone as user_phone,
           coalesce(least(u.created_at, b.first_booking_at), u.created_at, b.first_booking_at) as created_at,
           coalesce(b.bookings, 0) as bookings,
           coalesce(b.ticketed, 0) as ticketed,
           coalesce(spent.total, 0)::float as total_spent,
           b.last_booking_at,
           b.favourite_route,
           (select count(*) from support_tickets st
             where st.status in ('OPEN', 'PENDING_CUSTOMER')
               and (lower(st.contact_email) = coalesce(b.email, lower(u.email)) or (u.id is not null and st.user_id = u.id)))::int as open_support
      from b
      -- 7.6: storefront customers are the agencies' (their bookings are on the B2B2C channel), not YatraHyve's.
      full outer join (select * from users where storefront_id is null) u on lower(u.email) = b.email
      left join spent on spent.email = coalesce(b.email, lower(u.email))
  )`;

function toRow(r: CustomerSqlRow): AdminCustomerRow {
  const registered = r.user_id != null;
  return {
    id: customerIdFor(r.email),
    name: r.name,
    email: r.email,
    phone: r.phone ?? '',
    registered,
    accountStatus: !registered ? 'GUEST' : r.is_active ? 'ACTIVE' : 'DEACTIVATED',
    emailVerified: registered ? r.email_verified_at != null : null,
    phoneVerified: registered ? !!(r.user_phone && r.phone_verified_at) : null,
    createdAt: iso(r.created_at),
    bookings: Number(r.bookings),
    ticketed: Number(r.ticketed),
    totalSpent: r2(Number(r.total_spent)),
    lastBookingAt: iso(r.last_booking_at),
    favouriteRoute: r.favourite_route,
    openSupportTickets: Number(r.open_support),
  };
}

/**
 * Search matches name, email or phone (partial), or a booking reference, airline/operator PNR or ticket
 * number (exact, case-insensitive) on any of the customer's bookings.
 */
function searchCondition(q: string): SQL {
  const like = `%${q.replace(/[%_\\]/g, '')}%`;
  const exact = q.toUpperCase();
  const digits = q.replace(/\D/g, '');
  return sql`(c.name ilike ${like} or c.email ilike ${like} or c.phone ilike ${like}
    ${digits.length >= 6 ? sql`or regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g') like ${`%${digits}%`}` : sql``}
    or exists (select 1 from bookings bq where lower(bq.contact_email) = c.email and bq.channel = 'B2C'
                 and (upper(bq.reference) = ${exact} or upper(bq.pnr) = ${exact}
                      or exists (select 1 from tickets tq where tq.booking_id = bq.id and upper(tq.ticket_number) = ${exact})
                      or exists (select 1 from booking_bus_seats sq where sq.booking_id = bq.id and upper(sq.ticket_number) = ${exact}))))`;
}

export async function listCustomers(q: { q?: string; segment?: CustomerSegment; page: number; pageSize: number }) {
  const where: SQL[] = [];
  if (q.q) where.push(searchCondition(q.q));
  if (q.segment === 'registered') where.push(sql`c.user_id is not null`);
  if (q.segment === 'guest') where.push(sql`c.user_id is null`);
  if (q.segment === 'frequent') where.push(sql`c.bookings >= 5`);
  if (q.segment === 'unverified') where.push(sql`c.user_id is not null and c.email_verified_at is null`);
  if (q.segment === 'deactivated') where.push(sql`c.user_id is not null and not c.is_active`);
  const cond = where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``;
  const [statsRes, pageRes] = await Promise.all([
    db().execute(sql`${customersCte} select count(*)::int as total, count(c.user_id)::int as registered,
      (count(*) filter (where c.bookings > 1))::int as repeat,
      (count(*) filter (where c.user_id is not null and c.email_verified_at is not null))::int as verified,
      (count(*) filter (where c.user_id is not null and not c.is_active))::int as deactivated
      from c ${cond}`),
    db().execute(sql`${customersCte} select * from c ${cond} order by c.last_booking_at desc nulls last, c.created_at desc limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`),
  ]);
  const s = rowsOf<Record<string, number>>(statsRes)[0];
  return {
    total: Number(s.total),
    customers: rowsOf<CustomerSqlRow>(pageRes).map(toRow),
    stats: { total: Number(s.total), registered: Number(s.registered), repeat: Number(s.repeat), verified: Number(s.verified), deactivated: Number(s.deactivated) },
  };
}

async function accountInfo(userId: string): Promise<CustomerAccountInfo> {
  const [u] = await db().select().from(schema.users).where(eq(schema.users.id, userId));
  const events = await db()
    .select({ e: schema.customerAccountEvents, staffName: schema.staffUsers.fullName })
    .from(schema.customerAccountEvents)
    .innerJoin(schema.staffUsers, eq(schema.staffUsers.id, schema.customerAccountEvents.staffId))
    .where(eq(schema.customerAccountEvents.userId, userId))
    .orderBy(desc(schema.customerAccountEvents.createdAt));
  const [consentLog, suppression] = await Promise.all([
    db().select().from(schema.marketingConsentLog).where(eq(schema.marketingConsentLog.userId, userId)).orderBy(desc(schema.marketingConsentLog.createdAt)).limit(50),
    db().select({ reason: schema.marketingSuppressions.reason }).from(schema.marketingSuppressions).where(eq(schema.marketingSuppressions.email, u.email.toLowerCase())),
  ]);
  return {
    marketing: {
      consent: u.marketingConsent,
      suppressed: suppression[0]?.reason ?? null,
      log: consentLog.map((l) => ({ granted: l.granted, source: l.source, wording: l.wording, createdAt: iso(l.createdAt)! })),
    },
    userId: u.id,
    isActive: u.isActive,
    emailVerifiedAt: iso(u.emailVerifiedAt),
    phoneVerifiedAt: u.phone ? iso(u.phoneVerifiedAt) : null,
    lastLoginAt: iso(u.lastLoginAt),
    registeredAt: iso(u.createdAt)!,
    events: events.map(({ e, staffName }) => ({ id: e.id, action: e.action as 'DEACTIVATE' | 'REACTIVATE', reason: e.reason, staffName, createdAt: iso(e.createdAt)! })),
  };
}

const PAY_TEXT: Record<string, string> = { SUCCESS: 'Paid', FAILED: 'Payment failed', REFUNDED: 'Paid (later refunded)', PENDING: 'Payment started', CANCELLED: 'Payment cancelled' };

export async function getCustomer(email: string) {
  const res = await db().execute(sql`${customersCte} select * from c where c.email = ${email} limit 1`);
  const row = rowsOf<CustomerSqlRow>(res)[0];
  if (!row) return null;
  const customer = toRow(row);
  const B = schema.bookings;
  const byEmail = sql`(lower(${B.contactEmail}) = ${email} and ${B.channel} = 'B2C')`;
  const bookings = await bookingRows({ where: row.user_id ? sql`(${byEmail} or ${B.userId} = ${row.user_id})` : byEmail, limit: 100, offset: 0 });
  const ids = bookings.map((r) => r.id);
  const refOf = new Map(bookings.map((r) => [r.id, r]));
  const ST = schema.supportTickets;
  const supportWhere = row.user_id ? or(sql`lower(${ST.contactEmail}) = ${email}`, eq(ST.userId, row.user_id))! : sql`lower(${ST.contactEmail}) = ${email}`;
  const [pays, refunds, issued, cancels, tickets, account] = await Promise.all([
    ids.length ? db().select().from(schema.payments).where(inArray(schema.payments.bookingId, ids)).orderBy(desc(schema.payments.createdAt)) : [],
    ids.length ? db().select().from(schema.refunds).where(inArray(schema.refunds.bookingId, ids)).orderBy(desc(schema.refunds.createdAt)) : [],
    ids.length
      ? db()
          // First time each booking reached TICKETED: covers flight e-tickets and confirmed bus seats alike.
          .select({ bookingId: schema.bookingStatusHistory.bookingId, at: sql<Date>`min(${schema.bookingStatusHistory.createdAt})` })
          .from(schema.bookingStatusHistory)
          .where(and(inArray(schema.bookingStatusHistory.bookingId, ids), eq(schema.bookingStatusHistory.toStatus, 'TICKETED')))
          .groupBy(schema.bookingStatusHistory.bookingId)
      : [],
    ids.length ? db().select().from(schema.cancellations).where(inArray(schema.cancellations.bookingId, ids)) : [],
    db()
      .select({ t: ST, bookingReference: B.reference })
      .from(ST)
      .leftJoin(B, eq(B.id, ST.bookingId))
      .where(supportWhere)
      .orderBy(desc(ST.createdAt))
      .limit(100),
    row.user_id ? accountInfo(row.user_id) : null,
  ]);

  const productOf = (bookingId: string) => refOf.get(bookingId)?.productType ?? 'FLIGHT';
  const payments: AdminCustomerPayment[] = pays.map((p) => ({
    id: p.id,
    bookingReference: refOf.get(p.bookingId)?.reference ?? '',
    productType: productOf(p.bookingId),
    gateway: p.gateway,
    status: p.status,
    amount: r2(Number(p.verifiedAmount ?? p.amount)),
    failureReason: p.failureReason ?? null,
    createdAt: iso(p.createdAt)!,
    verifiedAt: iso(p.verifiedAt),
  }));
  const refundRows: AdminCustomerRefund[] = refunds.map((r) => ({
    id: r.id,
    bookingReference: refOf.get(r.bookingId)?.reference ?? '',
    productType: productOf(r.bookingId),
    status: r.status,
    amount: r2(Number(r.amount)),
    reason: r.reason,
    createdAt: iso(r.createdAt)!,
    processedAt: iso(r.processedAt),
  }));
  const support: AdminCustomerSupportTicket[] = tickets.map(({ t, bookingReference }) => ({
    id: t.id,
    reference: t.reference,
    subject: t.subject,
    category: t.category,
    status: t.status,
    priority: t.priority,
    bookingReference: bookingReference ?? null,
    createdAt: iso(t.createdAt)!,
    resolvedAt: iso(t.resolvedAt),
  }));

  const npr = (n: number) => `NPR ${n.toLocaleString('en-IN')}`;
  const activity: CustomerActivity[] = [
    ...bookings.map((b) => ({
      at: iso(b.createdAt)!,
      type: 'booking' as const,
      text: `Created booking ${b.reference}${b.travel ? ` · ${b.travel.origin}→${b.travel.destination}` : ''}`,
    })),
    ...payments.map((p) => ({ at: p.createdAt, type: 'payment' as const, text: `${PAY_TEXT[p.status] ?? 'Payment'} ${npr(p.amount)} via ${p.gateway} · ${p.bookingReference}` })),
    ...issued.map((t) => ({ at: iso(t.at)!, type: 'ticket' as const, text: `${refOf.get(t.bookingId)?.productType === 'BUS' ? 'Seats confirmed' : 'Ticket issued'} for ${refOf.get(t.bookingId)?.reference}` })),
    ...cancels.map((c) => ({ at: iso(c.createdAt)!, type: 'cancel' as const, text: `Requested cancellation of ${refOf.get(c.bookingId)?.reference}` })),
    ...refundRows.map((r) => ({ at: r.processedAt ?? r.createdAt, type: 'refund' as const, text: `${r.status === 'PROCESSED' ? 'Refunded' : r.status === 'REJECTED' ? 'Refund rejected' : 'Refund approved'} ${npr(r.amount)} · ${r.bookingReference}` })),
    ...support.map((s) => ({ at: s.createdAt, type: 'support' as const, text: `Opened support request ${s.reference}: ${s.subject}` })),
    ...(account?.events ?? []).map((e) => ({ at: e.createdAt, type: 'account' as const, text: `${e.action === 'DEACTIVATE' ? 'Account deactivated' : 'Account reactivated'} by ${e.staffName}` })),
    ...(account ? [{ at: account.registeredAt, type: 'account' as const, text: 'Registered a YatraHyve account' }] : []),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 40);

  return { customer, account, bookings, payments, refunds: refundRows, support, activity };
}

/**
 * Deactivates or reactivates a registered customer's account. Deactivating also bumps the token version, so
 * every signed-in session ends at its next request. Returns the user id for the audit entry.
 */
export async function setCustomerActive(email: string, active: boolean, reason: string, staffId: string) {
  return db().transaction(async (tx) => {
    const [u] = await tx.select().from(schema.users).where(sql`lower(${schema.users.email}) = ${email} and ${schema.users.storefrontId} is null`).for('update');
    if (!u) throw new AppError('NOT_FOUND', 'This customer has no account to deactivate: they have only booked as a guest');
    if (u.isActive === active) throw new AppError('CONFLICT', active ? 'This account is already active' : 'This account is already deactivated');
    await tx
      .update(schema.users)
      .set({ isActive: active, updatedAt: new Date(), ...(active ? {} : { tokenVersion: sql`${schema.users.tokenVersion} + 1` }) })
      .where(eq(schema.users.id, u.id));
    await tx.insert(schema.customerAccountEvents).values({ userId: u.id, action: active ? 'REACTIVATE' : 'DEACTIVATE', reason, staffId });
    return { userId: u.id };
  });
}
