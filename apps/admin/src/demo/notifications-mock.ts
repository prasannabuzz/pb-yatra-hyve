/**
 * DEMO DATA — design preview only (/preview/admin): notifications and background jobs.
 *
 * Invented messages rendered from the real default templates. Nothing is sent anywhere. Actions only
 * change this in-memory copy.
 */
import {
  DEFAULT_TEMPLATES,
  NOTIFICATION_EVENT_INFO,
  NOTIFICATION_EVENTS,
  render,
  templateProblem,
  type JobStatus,
  type JobView,
  type NotificationChannel,
  type NotificationChannelStatus,
  type NotificationEvent,
  type NotificationTemplateView,
  type OutboxStatus,
  type OutboxView,
  type ScheduleView,
} from '@yatrahyve/shared';
import { ApiError } from '../api';

type H = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;
const NOW = Date.now();
const MIN = 60_000;
const iso = (minsAgo: number) => new Date(NOW - minsAgo * MIN).toISOString();
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('demo:action', { detail: msg }));
let n = 0;
const id = (p: string) => `demo-${p}-${++n}`;

const templates: NotificationTemplateView[] = DEFAULT_TEMPLATES.map((t) => ({
  id: id('tpl'),
  event: t.event,
  channel: t.channel,
  locale: 'en',
  subject: t.subject ?? null,
  body: t.body,
  enabled: t.enabled ?? true,
  version: 1,
  updatedAt: iso(60 * 24 * 9),
  updatedByName: null,
}));
// One edited template, so the "last edited" column has something to show.
const edited = templates.find((t) => t.event === 'TRAVEL_REMINDER' && t.channel === 'EMAIL')!;
Object.assign(edited, { version: 3, updatedAt: iso(60 * 26), updatedByName: 'Anjali Shrestha' });

const channels: NotificationChannelStatus[] = [
  { channel: 'EMAIL', configured: true, provider: 'SMTP', note: null },
  { channel: 'SMS', configured: false, provider: null, note: 'No SMS provider is connected yet. Messages for this channel are skipped, not sent.' },
  { channel: 'PUSH', configured: false, provider: null, note: 'No push provider is connected yet. Messages for this channel are skipped, not sent.' },
  { channel: 'WHATSAPP', configured: false, provider: null, note: 'No WhatsApp provider is connected yet. Messages for this channel are skipped, not sent.' },
];

const people = [
  ['Sita Rai', 's***@gmail.com'],
  ['Hari Thapa', 'h***@yahoo.com'],
  ['Pemba Sherpa', 'p***@outlook.com'],
  ['Maya Gurung', 'm***@gmail.com'],
  ['Bikash Karki', 'b***@proton.me'],
];
const refs = ['YHK7Q2WD', 'YHP3M8RA', 'YHT6C1ZX', 'YHB9F4KN', 'YHD2L7QE', 'YHW5H3UJ'];
const plan: [NotificationEvent, OutboxStatus, number, string | null][] = [
  ['TICKET_ISSUED', 'SENT', 4, null],
  ['PAYMENT_CONFIRMED', 'SENT', 5, null],
  ['BOOKING_CONFIRMED', 'SENT', 9, null],
  ['PASSWORD_RESET_CODE', 'SENT', 14, null],
  ['TICKET_ISSUED', 'FAILED', 22, 'connect ETIMEDOUT smtp.mailprovider.example:587'],
  ['REGISTRATION', 'SENT', 31, null],
  ['TRAVEL_REMINDER', 'SENT', 58, null],
  ['REFUND_UPDATE', 'SENT', 95, null],
  ['BOOKING_CANCELLED', 'SENT', 96, null],
  ['WALLET_TRANSACTION', 'SENT', 130, null],
  ['BOOKING_CONFIRMED', 'DEAD', 240, '550 5.1.1 Recipient address rejected: mailbox unavailable'],
  ['AGENCY_APPROVED', 'SENT', 300, null],
  ['PAYMENT_CONFIRMED', 'SENT', 410, null],
  ['TICKET_ISSUED', 'SENT', 415, null],
  ['PASSWORD_RESET_CODE', 'SKIPPED', 600, 'Expired before it could be delivered'],
];
const outbox: (OutboxView & { body?: string })[] = plan.map(([event, status, mins, err], i) => {
  const [name, email] = people[i % people.length];
  const t = templates.find((x) => x.event === event && x.channel === 'EMAIL')!;
  const sensitive = !!NOTIFICATION_EVENT_INFO[event].sensitive;
  const agency = NOTIFICATION_EVENT_INFO[event].audience === 'agency';
  const reference = agency ? null : refs[i % refs.length];
  const vars = { ...NOTIFICATION_EVENT_INFO[event].variables, name, ...(reference ? { reference } : {}) };
  return {
    id: id('msg'),
    event,
    channel: 'EMAIL',
    recipient: agency ? 'o***@himaltravels.com.np' : email,
    status,
    attempts: status === 'DEAD' ? 6 : status === 'FAILED' ? 2 : status === 'SKIPPED' ? 0 : 1,
    lastError: err,
    subject: sensitive || status !== 'SENT' ? null : render(t, vars).subject,
    bookingReference: reference,
    agencyCode: agency ? 'AG00001' : null,
    createdAt: iso(mins),
    sentAt: status === 'SENT' ? iso(mins - 0.2) : null,
    nextAttemptAt: status === 'FAILED' ? new Date(NOW + 90_000).toISOString() : null,
    sensitive,
  };
});

const schedules: ScheduleView[] = [
  { name: 'bookings.reconcile', label: 'Booking reconciliation', description: 'Confirms pending payments and ticket issuance with the gateway and airline, expires unpaid holds, clears stale search offers.', intervalSeconds: 60, enabled: true, nextRunAt: new Date(NOW + 40_000).toISOString(), lastRunAt: iso(0.4), lastStatus: 'OK', lastDurationMs: 840, lastError: null, lastResult: { payments: 0, ticketing: 0, expired: 1, purgedOffers: 12 } },
  { name: 'cms.publish-scheduled', label: 'CMS scheduled publishing', description: 'Publishes CMS entries whose scheduled time has come.', intervalSeconds: 30, enabled: true, nextRunAt: new Date(NOW + 12_000).toISOString(), lastRunAt: iso(0.3), lastStatus: 'OK', lastDurationMs: 21, lastError: null, lastResult: 0 },
  { name: 'ledger.check', label: 'Ledger check', description: 'Posts any missing booking journals, then confirms every balance matches its entries.', intervalSeconds: 3600, enabled: true, nextRunAt: new Date(NOW + 34 * MIN).toISOString(), lastRunAt: iso(26), lastStatus: 'OK', lastDurationMs: 1290, lastError: null, lastResult: { ok: true, posted: 0, accounts: 41 } },
  { name: 'notifications.travel-reminders', label: 'Travel reminders', description: 'Queues a reminder for ticketed bookings departing in about a day.', intervalSeconds: 3600, enabled: true, nextRunAt: new Date(NOW + 2 * MIN).toISOString(), lastRunAt: iso(58), lastStatus: 'OK', lastDurationMs: 310, lastError: null, lastResult: { checked: 4, queued: 4 } },
  { name: 'maintenance.housekeeping', label: 'Housekeeping', description: 'Wipes delivered one-time codes, skips expired messages, deletes finished jobs older than 14 days.', intervalSeconds: 3600, enabled: true, nextRunAt: new Date(NOW + 21 * MIN).toISOString(), lastRunAt: iso(39), lastStatus: 'OK', lastDurationMs: 96, lastError: null, lastResult: { expired: 1, wiped: 3, prunedJobs: 118 } },
];

const job = (status: JobStatus, label: string, mins: number, extra: Partial<JobView> = {}): JobView => ({
  id: id('job'),
  kind: 'notification.deliver',
  status,
  attempts: status === 'SUCCEEDED' ? 1 : 0,
  maxAttempts: 6,
  runAt: iso(mins),
  lastError: null,
  createdAt: iso(mins),
  finishedAt: status === 'SUCCEEDED' || status === 'DEAD' ? iso(mins - 0.1) : null,
  label,
  ...extra,
});
const jobs: JobView[] = [
  ...outbox.filter((m) => m.status === 'SENT').map((m) => job('SUCCEEDED', `Deliver message ${m.id.slice(-8)}`, (NOW - Date.parse(m.createdAt)) / MIN)),
  ...outbox.filter((m) => m.status === 'DEAD').map((m) => job('DEAD', `Deliver message ${m.id.slice(-8)}`, (NOW - Date.parse(m.createdAt)) / MIN, { attempts: 6, lastError: m.lastError })),
  ...outbox.filter((m) => m.status === 'FAILED').map((m) => job('QUEUED', `Deliver message ${m.id.slice(-8)}`, -1.5, { attempts: 2, lastError: m.lastError, createdAt: m.createdAt })),
];

function page<T>(rows: T[], q: URLSearchParams) {
  const p = Math.max(1, Number(q.get('page') ?? 1));
  const size = Math.min(100, Math.max(1, Number(q.get('pageSize') ?? 25)));
  return { items: rows.slice((p - 1) * size, p * size), total: rows.length, page: p, pageSize: size };
}
const find = <T extends { id: string }>(rows: T[], i: string) => {
  const r = rows.find((x) => x.id === i);
  if (!r) throw new ApiError(404, 'NOT_FOUND', 'Not found');
  return r;
};

export const notificationDemoRoutes: [string, RegExp, H][] = [
  [
    'GET',
    /^\/notifications$/,
    () => {
      const counts: Partial<Record<OutboxStatus, number>> = {};
      for (const m of outbox) if (NOW - Date.parse(m.createdAt) < 86400_000) counts[m.status] = (counts[m.status] ?? 0) + 1;
      return { events: NOTIFICATION_EVENTS.map((e) => ({ event: e, ...NOTIFICATION_EVENT_INFO[e] })), templates, channels, counts24h: counts };
    },
  ],
  [
    'PUT',
    /^\/notifications\/templates\/([^/]+)$/,
    (m, _q, b) => {
      const t = find(templates, m[1]);
      const subject = t.channel === 'EMAIL' ? (b.subject ?? null) : null;
      const problem = templateProblem(t.event, t.channel as NotificationChannel, subject, b.body);
      if (problem) throw new ApiError(400, 'VALIDATION_ERROR', problem);
      if (b.version !== t.version) throw new ApiError(409, 'CONFLICT', 'Someone else changed this template while you were editing. Reload to see their version.');
      if (!b.enabled && t.event === 'PASSWORD_RESET_CODE' && t.channel === 'EMAIL') throw new ApiError(400, 'VALIDATION_ERROR', 'This email can’t be switched off: customers need it to reset their password');
      Object.assign(t, { subject, body: b.body, enabled: b.enabled, version: t.version + 1, updatedAt: new Date().toISOString(), updatedByName: 'You (demo)' });
      toast('Demo: template saved in this preview only');
      return { template: t };
    },
  ],
  [
    'POST',
    /^\/notifications\/templates\/([^/]+)\/preview$/,
    (m, _q, b) => {
      const t = find(templates, m[1]);
      const subject = t.channel === 'EMAIL' ? (b.subject !== undefined ? b.subject : t.subject) : null;
      const body = b.body ?? t.body;
      const problem = templateProblem(t.event, t.channel as NotificationChannel, subject, body);
      if (problem) throw new ApiError(400, 'VALIDATION_ERROR', problem);
      return render({ channel: t.channel, subject, body }, NOTIFICATION_EVENT_INFO[t.event].variables);
    },
  ],
  [
    'GET',
    /^\/notifications\/outbox$/,
    (_m, q) => {
      const s = q.get('status');
      const e = q.get('event');
      const c = q.get('channel');
      const term = q.get('q')?.toUpperCase();
      return page(
        outbox.filter((x) => (!s || x.status === s) && (!e || x.event === e) && (!c || x.channel === c) && (!term || x.bookingReference === term)),
        q,
      );
    },
  ],
  [
    'POST',
    /^\/notifications\/outbox\/([^/]+)\/retry$/,
    (m) => {
      const o = find(outbox, m[1]);
      if (o.sensitive) throw new ApiError(409, 'CONFLICT', 'One-time codes can’t be resent. Ask the customer to request a new one.');
      if (!['FAILED', 'DEAD', 'SKIPPED'].includes(o.status)) throw new ApiError(409, 'CONFLICT', `This message is ${o.status.toLowerCase()}`);
      Object.assign(o, { status: 'SENT', attempts: o.attempts + 1, lastError: null, nextAttemptAt: null, sentAt: new Date().toISOString() });
      toast('Demo: marked as sent — nothing was emailed');
      return { ok: true };
    },
  ],
  [
    'POST',
    /^\/notifications\/outbox\/([^/]+)\/resend$/,
    (m) => {
      const o = find(outbox, m[1]);
      if (o.sensitive || o.status !== 'SENT') throw new ApiError(409, 'CONFLICT', 'Only a delivered message can be resent');
      const copy = { ...o, id: id('msg'), createdAt: new Date().toISOString(), sentAt: new Date().toISOString(), attempts: 1 };
      outbox.unshift(copy);
      toast('Demo: copy added — nothing was emailed');
      return { id: copy.id };
    },
  ],
  [
    'GET',
    /^\/jobs$/,
    (_m, q) => {
      const s = q.get('status');
      const counts: Partial<Record<JobStatus, number>> = {};
      for (const j of jobs) counts[j.status] = (counts[j.status] ?? 0) + 1;
      return { workerEnabled: true, pollSeconds: 5, schedules, counts, ...page(jobs.filter((j) => !s || j.status === s).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), q) };
    },
  ],
  [
    'POST',
    /^\/jobs\/schedules\/([^/]+)\/run$/,
    (m) => {
      const s = schedules.find((x) => x.name === m[1]);
      if (!s) throw new ApiError(404, 'NOT_FOUND', 'Unknown task');
      Object.assign(s, { lastRunAt: new Date().toISOString(), lastStatus: 'OK', lastDurationMs: 120, lastError: null, nextRunAt: new Date(Date.now() + s.intervalSeconds * 1000).toISOString() });
      return { ok: true, result: s.lastResult };
    },
  ],
  [
    'PATCH',
    /^\/jobs\/schedules\/([^/]+)$/,
    (m, _q, b) => {
      const s = schedules.find((x) => x.name === m[1]);
      if (!s) throw new ApiError(404, 'NOT_FOUND', 'Unknown task');
      s.enabled = !!b.enabled;
      if (s.enabled) s.nextRunAt = new Date().toISOString();
      return { schedule: s };
    },
  ],
  [
    'POST',
    /^\/jobs\/([^/]+)\/retry$/,
    (m) => {
      const j = find(jobs, m[1]);
      if (j.status !== 'DEAD' && j.status !== 'CANCELLED') throw new ApiError(409, 'CONFLICT', 'Only a failed or cancelled job can be retried');
      Object.assign(j, { status: 'QUEUED', attempts: 0, runAt: new Date().toISOString(), finishedAt: null });
      return { ok: true };
    },
  ],
  [
    'POST',
    /^\/jobs\/([^/]+)\/cancel$/,
    (m) => {
      const j = find(jobs, m[1]);
      if (j.status !== 'QUEUED') throw new ApiError(409, 'CONFLICT', 'Only a queued job can be cancelled');
      Object.assign(j, { status: 'CANCELLED', finishedAt: new Date().toISOString() });
      return { ok: true };
    },
  ],
];
