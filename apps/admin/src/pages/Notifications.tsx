import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Mail, MessageSquare, Pause, Play, RefreshCw, RotateCcw, Send, Smartphone, XCircle } from 'lucide-react';
import {
  JOB_STATUSES,
  LOCALE_NAMES,
  NOTIFICATION_CHANNEL_LABELS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  OUTBOX_STATUSES,
  type JobStatus,
  type JobView,
  type Locale,
  type NotificationChannel,
  type NotificationChannelStatus,
  type NotificationEvent,
  type NotificationEventInfo,
  type NotificationTemplateView,
  type OutboxStatus,
  type OutboxView,
  type ScheduleView,
} from '@yatrahyve/shared';
import { ago, dt, get, patch, post, put } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Pagination, Panel, SearchBox, SelectSm, Status, Tabs, Tag, cx } from '../ui';

type EventRow = NotificationEventInfo & { event: NotificationEvent };
interface Overview {
  events: EventRow[];
  templates: NotificationTemplateView[];
  channels: NotificationChannelStatus[];
  counts24h: Partial<Record<OutboxStatus, number>>;
}

const CHANNEL_ICON: Record<NotificationChannel, typeof Mail> = { EMAIL: Mail, SMS: MessageSquare, PUSH: Smartphone, WHATSAPP: MessageSquare };
const OUTBOX_LABEL: Record<OutboxStatus, string> = { PENDING: 'Queued', SENT: 'Sent', FAILED: 'Retrying', DEAD: 'Failed', SKIPPED: 'Skipped', CANCELLED: 'Cancelled' };
const input = 'w-full rounded-lg border border-line-strong px-3 text-sm';

/** One SMS part: 160 characters, or 70 when the text needs Unicode (Nepali, curly quotes). */
const smsLimit = (text: string) => (/[^\x00-\x7f]/.test(text) ? 70 : 160);

function Notice({ msg }: { msg: string | null }) {
  return msg ? <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{msg}</div> : null;
}

const every = (s: number) => (s % 3600 === 0 ? `${s / 3600} h` : s % 60 === 0 ? `${s / 60} min` : `${s} s`);

// ================================================================ notifications

export function NotificationsPage() {
  const [tab, setTab] = useState<'messages' | 'templates'>('messages');
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    get<Overview>('/notifications')
      .then(setO)
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  const eventLabel = useCallback((e: string) => o?.events.find((x) => x.event === e)?.label ?? e, [o]);

  return (
    <div className="space-y-5">
      <PageHeader title="Notifications" subtitle="Every email and message the platform sends, and the templates they come from." />
      <ErrorNote msg={err} />
      {o ? <ChannelStrip channels={o.channels} counts={o.counts24h} /> : <Loading rows={1} />}
      <Panel
        flush
        title={
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'messages', label: 'Messages' },
              { value: 'templates', label: 'Templates', count: o?.events.length },
            ]}
          />
        }
      >
        {!o ? <Loading /> : tab === 'messages' ? <OutboxList eventLabel={eventLabel} /> : <TemplateList o={o} onSaved={load} />}
      </Panel>
    </div>
  );
}

function ChannelStrip({ channels, counts }: { channels: NotificationChannelStatus[]; counts: Overview['counts24h'] }) {
  const problems = (counts.DEAD ?? 0) + (counts.FAILED ?? 0);
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {channels.map((c) => {
        const Icon = CHANNEL_ICON[c.channel];
        return (
          <div key={c.channel} className="rounded-xl border border-line bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-bold text-ink">
                <Icon className="h-4 w-4 text-ink-faint" /> {NOTIFICATION_CHANNEL_LABELS[c.channel]}
              </span>
              {c.configured ? <Tag tone="success">Live</Tag> : <Tag tone="neutral">Not connected</Tag>}
            </div>
            <p className="mt-1 text-xs text-ink-soft">{c.configured ? `Sending through ${c.provider}` : c.note}</p>
          </div>
        );
      })}
      <div className={cx('rounded-xl border p-3', problems ? 'border-rhodo-200 bg-rhodo-50' : 'border-line bg-white')}>
        <p className="text-sm font-bold text-ink">Last 24 hours</p>
        <p className="mt-1 text-xs text-ink-soft">
          {counts.SENT ?? 0} sent · {counts.PENDING ?? 0} queued · {counts.SKIPPED ?? 0} skipped
          {problems ? (
            <b className="text-rhodo-700">
              {' '}
              · {problems} failing
            </b>
          ) : null}
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- outbox

function OutboxList({ eventLabel }: { eventLabel: (e: string) => string }) {
  const { can } = useAdmin();
  const canManage = can('notification.manage');
  const [status, setStatus] = useState('');
  const [event, setEvent] = useState('');
  const [channel, setChannel] = useState('');
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: OutboxView[]; total: number; pageSize: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: '25' });
    if (status) p.set('status', status);
    if (event) p.set('event', event);
    if (channel) p.set('channel', channel);
    if (applied) p.set('q', applied);
    get<{ items: OutboxView[]; total: number; pageSize: number }>(`/notifications/outbox?${p}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [status, event, channel, applied, page]);
  useEffect(load, [load]);

  const act = async (m: OutboxView, action: 'retry' | 'resend') => {
    if (action === 'resend' && !confirm(`Send “${m.subject ?? eventLabel(m.event)}” to ${m.recipient} again?`)) return;
    setBusy(m.id);
    setErr(null);
    setNote(null);
    try {
      await post(`/notifications/outbox/${m.id}/${action}`);
      setNote(action === 'retry' ? 'Queued to try again.' : 'Queued as a new message.');
      setTimeout(load, 600);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end gap-2 border-b border-line p-3">
        <SelectSm label="Status" value={status} onChange={(v) => (setStatus(v), setPage(1))}>
          <option value="">Any status</option>
          {OUTBOX_STATUSES.map((s) => (
            <option key={s} value={s}>
              {OUTBOX_LABEL[s]}
            </option>
          ))}
        </SelectSm>
        <SelectSm label="Event" value={event} onChange={(v) => (setEvent(v), setPage(1))}>
          <option value="">Any event</option>
          {NOTIFICATION_EVENTS.map((e) => (
            <option key={e} value={e}>
              {eventLabel(e)}
            </option>
          ))}
        </SelectSm>
        <SelectSm label="Channel" value={channel} onChange={(v) => (setChannel(v), setPage(1))}>
          <option value="">Any channel</option>
          {NOTIFICATION_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {NOTIFICATION_CHANNEL_LABELS[c]}
            </option>
          ))}
        </SelectSm>
        <div className="min-w-[220px] flex-1">
          <SearchBox value={q} onChange={setQ} placeholder={can('customer.view') ? 'Booking reference or exact email / phone' : 'Booking reference'} onSubmit={() => (setApplied(q.trim()), setPage(1))} />
        </div>
      </div>
      <div className="space-y-2 p-3">
        <ErrorNote msg={err} />
        <Notice msg={note} />
      </div>
      {!data ? (
        <Loading />
      ) : (
        <>
          <DataTable
            rows={data.items}
            rowKey={(m) => m.id}
            empty={<EmptyNote>No messages match.</EmptyNote>}
            cardTitle={(m) => eventLabel(m.event)}
            columns={[
              { key: 'when', label: 'Created', render: (m) => <span title={dt(m.createdAt)}>{ago(m.createdAt)}</span> },
              {
                key: 'event',
                label: 'Message',
                render: (m) => (
                  <div className="min-w-0 max-w-xs whitespace-normal">
                    <p className="font-semibold text-ink">{eventLabel(m.event)}</p>
                    {m.subject && <p className="truncate text-xs text-ink-soft">{m.subject}</p>}
                    {m.sensitive && <p className="text-xs text-ink-faint">One-time code — content not kept</p>}
                  </div>
                ),
              },
              { key: 'to', label: 'To', render: (m) => <span className="text-sm">{NOTIFICATION_CHANNEL_LABELS[m.channel]} · <span className="font-mono text-xs">{m.recipient}</span></span> },
              {
                key: 'about',
                label: 'About',
                render: (m) => (m.bookingReference ? <Link className="font-mono text-xs font-semibold text-brand-700" to={`/bookings/${m.bookingReference}`}>{m.bookingReference}</Link> : m.agencyCode ? <span className="font-mono text-xs">{m.agencyCode}</span> : '—'),
              },
              {
                key: 'status',
                label: 'Status',
                render: (m) => (
                  <div>
                    <Status s={m.status} label={OUTBOX_LABEL[m.status]} />
                    {m.lastError && <p className="mt-0.5 max-w-[240px] whitespace-normal text-xs text-rhodo-700">{m.lastError}</p>}
                    {m.status === 'FAILED' && m.nextAttemptAt && <p className="text-xs text-ink-faint">Next try {dt(m.nextAttemptAt)}</p>}
                    {m.attempts > 1 && <p className="text-xs text-ink-faint">{m.attempts} attempts</p>}
                  </div>
                ),
              },
              {
                key: 'actions',
                label: '',
                render: (m) =>
                  canManage && !m.sensitive ? (
                    ['FAILED', 'DEAD', 'SKIPPED'].includes(m.status) ? (
                      <Btn size="sm" variant="secondary" loading={busy === m.id} onClick={() => act(m, 'retry')}>
                        <RotateCcw className="h-3.5 w-3.5" /> Retry
                      </Btn>
                    ) : m.status === 'SENT' ? (
                      <Btn size="sm" variant="ghost" loading={busy === m.id} onClick={() => act(m, 'resend')}>
                        <Send className="h-3.5 w-3.5" /> Resend
                      </Btn>
                    ) : null
                  ) : null,
              },
            ]}
          />
          <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- templates

function TemplateList({ o, onSaved }: { o: Overview; onSaved: () => void }) {
  const [open, setOpen] = useState<NotificationEvent | null>(null);
  const configured = new Set(o.channels.filter((c) => c.configured).map((c) => c.channel));
  return (
    <>
      <DataTable
        rows={o.events}
        rowKey={(e) => e.event}
        onRowClick={(e) => setOpen(e.event)}
        cardTitle={(e) => e.label}
        columns={[
          {
            key: 'event',
            label: 'Event',
            render: (e) => (
              <div className="min-w-[220px] max-w-sm whitespace-normal">
                <p className="font-semibold text-ink">{e.label}</p>
                <p className="text-xs text-ink-soft">{e.trigger}</p>
              </div>
            ),
          },
          { key: 'audience', label: 'Goes to', render: (e) => (e.audience === 'agency' ? 'Agency' : e.audience === 'staff' ? 'Staff' : 'Customer') },
          {
            key: 'channels',
            label: 'Channels',
            render: (e) => (
              <div className="flex flex-wrap gap-1">
                {o.templates
                  .filter((t) => t.event === e.event && t.locale === 'en')
                  .map((t) => (
                    <Tag key={t.id} tone={t.enabled ? (configured.has(t.channel) ? 'success' : 'warning') : 'neutral'}>
                      {NOTIFICATION_CHANNEL_LABELS[t.channel]}
                      {!t.enabled ? ' · off' : !configured.has(t.channel) ? ' · not connected' : ''}
                    </Tag>
                  ))}
              </div>
            ),
          },
          { key: 'updated', label: 'Last edited', render: (e) => {
            const latest = o.templates.filter((t) => t.event === e.event && t.updatedByName).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
            return latest ? <span className="text-xs text-ink-soft">{latest.updatedByName}, {ago(latest.updatedAt)}</span> : <span className="text-xs text-ink-faint">Default</span>;
          } },
        ]}
      />
      {open && (
        <TemplateDrawer
          event={o.events.find((e) => e.event === open)!}
          templates={o.templates.filter((t) => t.event === open)}
          channels={o.channels}
          onClose={() => setOpen(null)}
          onSaved={onSaved}
        />
      )}
    </>
  );
}

function TemplateDrawer({ event, templates, channels, onClose, onSaved }: { event: EventRow; templates: NotificationTemplateView[]; channels: NotificationChannelStatus[]; onClose: () => void; onSaved: () => void }) {
  const { can } = useAdmin();
  const canManage = can('notification.manage');
  const [channel, setChannel] = useState<NotificationChannel>(templates[0]?.channel ?? 'EMAIL');
  // 7.1: each message has an English template and translations. English switches the message on or off; a
  // translation that is off (or missing) means the message goes out in English.
  const [locale, setLocale] = useState('en');
  const channelTemplates = templates.filter((x) => x.channel === channel);
  const english = channelTemplates.find((x) => x.locale === 'en')!;
  const t = channelTemplates.find((x) => x.locale === locale) ?? english;
  const [subject, setSubject] = useState(t.subject ?? '');
  const [body, setBody] = useState(t.body);
  const [enabled, setEnabled] = useState(t.enabled);
  const [version, setVersion] = useState(t.version);
  const [preview, setPreview] = useState<{ subject: string | null; text: string; html: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const status = channels.find((c) => c.channel === channel);

  useEffect(() => {
    setSubject(t.subject ?? '');
    setBody(t.body);
    setEnabled(t.enabled);
    setVersion(t.version);
    setPreview(null);
    setErr(null);
    setNote(null);
  }, [t.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = subject !== (t.subject ?? '') || body !== t.body || enabled !== t.enabled;
  const isEmail = channel === 'EMAIL';

  const insert = (v: string) => {
    const el = bodyRef.current;
    const tag = `{{${v}}}`;
    if (!el) return setBody((b) => b + tag);
    const [a, b] = [el.selectionStart, el.selectionEnd];
    setBody((cur) => cur.slice(0, a) + tag + cur.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + tag.length, a + tag.length);
    });
  };

  const doPreview = async () => {
    setErr(null);
    try {
      setPreview(await post(`/notifications/templates/${t.id}/preview`, { subject: isEmail ? subject : null, body }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    setNote(null);
    try {
      const r = await put<{ template: NotificationTemplateView }>(`/notifications/templates/${t.id}`, { subject: isEmail ? subject : null, body, enabled, version });
      setVersion(r.template.version);
      setNote(`Saved. New messages use version ${r.template.version}.`);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={event.label}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Btn variant="secondary" onClick={doPreview}>
            Preview
          </Btn>
          {canManage && (
            <Btn onClick={save} loading={busy} disabled={!dirty}>
              Save
            </Btn>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-soft">{event.trigger}.</p>
        {templates.length > 1 && (
          <Tabs value={channel} onChange={setChannel} tabs={templates.filter((x) => x.locale === 'en').map((x) => ({ value: x.channel, label: `${NOTIFICATION_CHANNEL_LABELS[x.channel]}${x.enabled ? '' : ' (off)'}` }))} />
        )}
        {channelTemplates.length > 1 && (
          <Tabs value={t.locale} onChange={setLocale} tabs={channelTemplates.map((x) => ({ value: x.locale, label: `${LOCALE_NAMES[x.locale as Locale] ?? x.locale}${x.locale !== 'en' && !x.enabled ? ' (off: sent in English)' : ''}` }))} />
        )}
        {t.locale !== 'en' && !english.enabled && <p className="rounded-lg bg-mist px-3 py-2 text-xs text-ink-soft">The English template is switched off, so this message isn’t sent in any language.</p>}
        {status && !status.configured && (
          <p className="flex gap-2 rounded-lg bg-marigold-50 px-3 py-2 text-xs text-marigold-800">
            <AlertTriangle className="h-4 w-4 shrink-0" /> {status.note}
          </p>
        )}
        {event.sensitive && <p className="rounded-lg bg-mist px-3 py-2 text-xs text-ink-soft">Contains a one-time code. The code is deleted once the message is sent or expires, and these messages can’t be resent.</p>}
        <ErrorNote msg={err} />
        <Notice msg={note} />
        <label className="flex items-center gap-2 text-sm font-semibold text-ink">
          <input type="checkbox" checked={enabled} disabled={!canManage} onChange={(e) => setEnabled(e.target.checked)} />{' '}
          {t.locale === 'en' ? `Send this ${NOTIFICATION_CHANNEL_LABELS[channel].toLowerCase()}` : `Use this translation (otherwise the English one is sent)`}
        </label>
        {isEmail && (
          <label className="block text-sm">
            <span className="font-semibold text-ink">Subject</span>
            <input className={cx(input, 'mt-1 h-10')} value={subject} maxLength={200} readOnly={!canManage} onChange={(e) => setSubject(e.target.value)} />
          </label>
        )}
        <label className="block text-sm">
          <span className="font-semibold text-ink">{isEmail ? 'Message' : 'Text'}</span>
          <textarea ref={bodyRef} className={cx(input, 'mt-1 py-2 font-mono text-[13px] leading-relaxed')} rows={isEmail ? 12 : 4} value={body} readOnly={!canManage} onChange={(e) => setBody(e.target.value)} />
          <span className="mt-1 block text-xs text-ink-faint">
            Plain text. Blank lines start a new paragraph; links become clickable.{!isEmail && ` ${body.length} characters${body.length > smsLimit(body) ? ' (more than one SMS)' : ''}.`}
          </span>
        </label>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Variables {canManage && '(click to insert)'}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {Object.entries(event.variables).map(([k, sample]) => (
              <button key={k} type="button" disabled={!canManage} title={`e.g. ${sample}`} onClick={() => insert(k)} className="rounded-md bg-mist px-1.5 py-0.5 font-mono text-xs text-ink hover:bg-brand-50 disabled:cursor-default">
                {`{{${k}}}`}
              </button>
            ))}
          </div>
        </div>
        {preview && (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Preview with sample values</p>
            {preview.html ? (
              <>
                <p className="text-sm font-semibold text-ink">{preview.subject}</p>
                <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="h-80 w-full rounded-lg border border-line" />
              </>
            ) : (
              <p className="whitespace-pre-wrap rounded-lg bg-mist p-3 text-sm text-ink">{preview.text}</p>
            )}
          </div>
        )}
        <KV items={[['Version', t.version], ['Last edited', t.updatedByName ? `${t.updatedByName}, ${dt(t.updatedAt)}` : 'Default template']]} />
      </div>
    </Drawer>
  );
}

// ================================================================ jobs

interface JobsData {
  workerEnabled: boolean;
  pollSeconds: number;
  schedules: ScheduleView[];
  items: JobView[];
  total: number;
  counts: Partial<Record<JobStatus, number>>;
  pageSize: number;
}
const JOB_LABEL: Record<JobStatus, string> = { QUEUED: 'Queued', RUNNING: 'Running', SUCCEEDED: 'Done', DEAD: 'Failed', CANCELLED: 'Cancelled' };

export function JobsPage() {
  const { can } = useAdmin();
  const canOperate = can('system.operate');
  const [status, setStatus] = useState<JobStatus>('DEAD');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<JobsData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    get<JobsData>(`/jobs?status=${status}&page=${page}&pageSize=25`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [status, page]);
  useEffect(load, [load]);

  const run = async (key: string, fn: () => Promise<unknown>, done: (r: any) => string) => {
    setBusy(key);
    setErr(null);
    setNote(null);
    try {
      setNote(done(await fn()));
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const tabs = useMemo(() => JOB_STATUSES.map((s) => ({ value: s, label: JOB_LABEL[s], count: data?.counts[s] ?? 0 })), [data]);

  return (
    <div className="space-y-5">
      <PageHeader title="Background jobs" subtitle="Recurring tasks and the queue that delivers messages and other background work." actions={<Btn variant="secondary" onClick={load}><RefreshCw className="h-4 w-4" /> Refresh</Btn>} />
      <ErrorNote msg={err} />
      <Notice msg={note} />
      {data && !data.workerEnabled && (
        <p className="flex gap-2 rounded-lg border border-marigold-200 bg-marigold-50 px-4 py-2.5 text-sm text-marigold-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          This server doesn’t run recurring tasks or retries (JOBS_ENABLED is off). Messages it queues itself are still sent at once. Make sure at least one server has jobs switched on.
        </p>
      )}
      <Panel title="Recurring tasks" subtitle="Each runs on one server at a time." flush>
        {!data ? (
          <Loading />
        ) : (
          <DataTable
            rows={data.schedules}
            rowKey={(s) => s.name}
            cardTitle={(s) => s.label}
            columns={[
              {
                key: 'task',
                label: 'Task',
                render: (s) => (
                  <div className="min-w-[260px] max-w-md whitespace-normal">
                    <p className="font-semibold text-ink">
                      {s.label} {!s.enabled && <Tag tone="neutral">Paused</Tag>}
                    </p>
                    <p className="text-xs text-ink-soft">{s.description}</p>
                  </div>
                ),
              },
              { key: 'every', label: 'Every', render: (s) => every(s.intervalSeconds) },
              {
                key: 'last',
                label: 'Last run',
                render: (s) =>
                  s.lastRunAt ? (
                    <div>
                      <Status s={s.lastStatus ?? 'UNKNOWN'} label={s.lastStatus === 'OK' ? 'OK' : 'Failed'} /> <span className="text-xs text-ink-soft" title={dt(s.lastRunAt)}>{ago(s.lastRunAt)}{s.lastDurationMs != null && ` · ${s.lastDurationMs < 1000 ? `${s.lastDurationMs} ms` : `${(s.lastDurationMs / 1000).toFixed(1)} s`}`}</span>
                      {s.lastError && <p className="mt-0.5 max-w-xs whitespace-normal text-xs text-rhodo-700">{s.lastError}</p>}
                    </div>
                  ) : (
                    <span className="text-xs text-ink-faint">Not yet</span>
                  ),
              },
              { key: 'next', label: 'Next', render: (s) => (s.enabled && s.nextRunAt ? <span className="text-xs">{dt(s.nextRunAt)}</span> : '—') },
              {
                key: 'actions',
                label: '',
                render: (s) =>
                  canOperate && (
                    <div className="flex gap-1">
                      <Btn size="sm" variant="secondary" loading={busy === `run:${s.name}`} onClick={() => run(`run:${s.name}`, () => post(`/jobs/schedules/${s.name}/run`), (r) => (r.ok ? `${s.label} finished.` : `${s.label} failed: ${r.error}`))}>
                        <Play className="h-3.5 w-3.5" /> Run now
                      </Btn>
                      <Btn size="sm" variant="ghost" loading={busy === `toggle:${s.name}`} onClick={() => run(`toggle:${s.name}`, () => patch(`/jobs/schedules/${s.name}`, { enabled: !s.enabled }), () => `${s.label} ${s.enabled ? 'paused' : 'resumed'}.`)}>
                        {s.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} {s.enabled ? 'Pause' : 'Resume'}
                      </Btn>
                    </div>
                  ),
              },
            ]}
          />
        )}
      </Panel>
      <Panel flush title={<Tabs value={status} onChange={(v) => (setStatus(v), setPage(1))} tabs={tabs} />}>
        {!data ? (
          <Loading />
        ) : (
          <>
            <DataTable
              rows={data.items}
              rowKey={(j) => j.id}
              empty={<EmptyNote>{status === 'DEAD' ? 'No failed jobs.' : 'Nothing here.'}</EmptyNote>}
              cardTitle={(j) => j.label ?? j.kind}
              columns={[
                {
                  key: 'job',
                  label: 'Job',
                  render: (j) => (
                    <div>
                      <p className="font-semibold text-ink">{j.label ?? j.kind}</p>
                      <p className="font-mono text-xs text-ink-faint">{j.kind}</p>
                    </div>
                  ),
                },
                { key: 'status', label: 'Status', render: (j) => <Status s={j.status} label={JOB_LABEL[j.status]} /> },
                { key: 'attempts', label: 'Attempts', render: (j) => `${j.attempts} / ${j.maxAttempts}` },
                { key: 'when', label: status === 'QUEUED' ? 'Runs' : 'Created', render: (j) => <span className="text-xs">{dt(status === 'QUEUED' ? j.runAt : j.createdAt)}</span> },
                { key: 'error', label: 'Last error', render: (j) => (j.lastError ? <span className="block max-w-sm whitespace-normal text-xs text-rhodo-700">{j.lastError}</span> : '—') },
                {
                  key: 'actions',
                  label: '',
                  render: (j) =>
                    canOperate &&
                    (j.status === 'DEAD' || j.status === 'CANCELLED' ? (
                      <Btn size="sm" variant="secondary" loading={busy === j.id} onClick={() => run(j.id, () => post(`/jobs/${j.id}/retry`), () => 'Queued to run again.')}>
                        <RotateCcw className="h-3.5 w-3.5" /> Retry
                      </Btn>
                    ) : j.status === 'QUEUED' ? (
                      <Btn size="sm" variant="ghost" loading={busy === j.id} onClick={() => confirm('Cancel this job? It won’t run.') && run(j.id, () => post(`/jobs/${j.id}/cancel`), () => 'Cancelled.')}>
                        <XCircle className="h-3.5 w-3.5" /> Cancel
                      </Btn>
                    ) : null),
                },
              ]}
            />
            <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </Panel>
      {data && <p className="text-xs text-ink-faint">Queued jobs are picked up every {data.pollSeconds} s on servers with jobs switched on. Finished jobs are deleted after 14 days; failed ones stay until retried.</p>}
    </div>
  );
}
