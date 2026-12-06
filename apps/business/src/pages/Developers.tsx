/**
 * Developers (7.3, `b2b.api.manage`): the agency's API clients for the public booking API. Make a client (live or
 * sandbox, with scopes, allowed IP addresses and a rate limit) and copy its key, shown once; add a second key to
 * rotate, revoke keys and clients; register webhooks and follow their deliveries; read the call log.
 */
import { useCallback, useEffect, useState } from 'react';
import { Copy, ExternalLink, KeyRound } from 'lucide-react';
import {
  API_RATE_LIMIT_MAX,
  API_SCOPES,
  API_SCOPE_LABELS,
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_LABELS,
  type ApiCallView,
  type ApiClientView,
  type ApiEnvironment,
  type ApiKeySecret,
  type ApiScope,
  type WebhookDeliveryView,
  type WebhookEndpointView,
  type WebhookEvent,
} from '@yatrahyve/shared';
import { dt, get, message, post, put } from '../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Panel, Tag, Textarea, cx } from '../ui';
import { tt } from '../i18n';

type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

function Secret({ title, value, help, onClose }: { title: string; value: string; help: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Note tone="success" title={title}>
      <p>{help}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="break-all rounded-md bg-white px-2 py-1 font-mono text-xs font-bold text-ink ring-1 ring-line">{value}</code>
        <Btn size="sm" variant="secondary" type="button" onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true))}>
          <Copy className="h-3.5 w-3.5" aria-hidden /> {copied ? tt('Copied') : tt('Copy')}
        </Btn>
        <Btn size="sm" variant="ghost" type="button" onClick={onClose}>
          {tt('Done')}
        </Btn>
      </div>
    </Note>
  );
}

interface ClientForm {
  name: string;
  environment: ApiEnvironment;
  scopes: ApiScope[];
  ips: string;
  rate: string;
}
const blank: ClientForm = { name: '', environment: 'SANDBOX', scopes: ['search', 'book', 'pay', 'read', 'cancel'], ips: '', rate: '60' };

function ClientEditor({ initial, existing, onSaved, onCancel }: { initial: ClientForm; existing?: ApiClientView; onSaved: (c: ApiClientView, secret?: ApiKeySecret) => void; onCancel: () => void }) {
  const [f, setF] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const toggle = (s: ApiScope) => setF({ ...f, scopes: f.scopes.includes(s) ? f.scopes.filter((x) => x !== s) : [...f.scopes, s] });
  return (
    <form
      className="space-y-3 rounded-xl border border-line p-4"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const bad: Record<string, string> = {};
        const rate = Number(f.rate);
        if (f.name.trim().length < 2) bad.name = tt('Name the client, like “Booking website”');
        if (!f.scopes.length) bad.scopes = tt('Choose at least one scope');
        if (!Number.isInteger(rate) || rate < 1 || rate > API_RATE_LIMIT_MAX) bad.rate = tt('Between 1 and {0}', API_RATE_LIMIT_MAX);
        setErrors(bad);
        if (Object.keys(bad).length) return;
        setBusy(true);
        setErr(null);
        const body = { name: f.name.trim(), scopes: f.scopes, ipAllowlist: f.ips.split(/[\s,]+/).filter(Boolean), rateLimitPerMinute: rate };
        try {
          if (existing) onSaved((await put<{ client: ApiClientView }>(`/developers/clients/${existing.id}`, body)).client);
          else {
            const r = await post<{ client: ApiClientView; secret: ApiKeySecret }>('/developers/clients', { ...body, environment: f.environment });
            onSaved(r.client, r.secret);
          }
        } catch (e2) {
          setErr(message(e2));
        }
        setBusy(false);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tt('Name')} required error={errors.name} hint={tt('For you: which program uses it')}>
          {(p) => <Input {...p} value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} />}
        </Field>
        <Field label={tt('Calls a minute')} required error={errors.rate} hint={tt('Up to {0}', API_RATE_LIMIT_MAX)}>
          {(p) => <Input {...p} type="number" min={1} max={API_RATE_LIMIT_MAX} value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}
        </Field>
      </div>
      {!existing && (
        <fieldset>
          <legend className="text-sm font-semibold text-ink">{tt('Environment')}</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {(['SANDBOX', 'LIVE'] as const).map((env) => (
              <label key={env} className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-3 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
                <input type="radio" name="environment" className="mt-0.5" checked={f.environment === env} onChange={() => setF({ ...f, environment: env })} />
                <span>
                  <span className="block font-semibold text-ink">{env === 'LIVE' ? tt('Live') : tt('Sandbox')}</span>
                  <span className="block text-xs text-ink-soft">
                    {env === 'LIVE' ? tt('Real bookings with real suppliers, paid from your wallet.') : tt('Test suppliers only, for building and testing your program.')}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <fieldset aria-describedby={errors.scopes ? 'scopes-err' : undefined}>
        <legend className="text-sm font-semibold text-ink">{tt('What it may do')}</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {API_SCOPES.map((s) => (
            <label key={s} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.scopes.includes(s)} onChange={() => toggle(s)} />
              {API_SCOPE_LABELS[s]}
            </label>
          ))}
        </div>
        {errors.scopes && (
          <p id="scopes-err" className="mt-1 text-xs font-semibold text-red-700">
            {errors.scopes}
          </p>
        )}
      </fieldset>
      <Field label={tt('Allowed IP addresses')} hint={tt('One address or range per line, like 203.0.113.7 or 203.0.113.0/24. Leave empty to allow any address.')}>
        {(p) => <Textarea {...p} value={f.ips} rows={3} onChange={(e) => setF({ ...f, ips: e.target.value })} />}
      </Field>
      <ErrorNote msg={err} />
      <div className="flex gap-2">
        <Btn type="submit" loading={busy}>
          {existing ? tt('Save') : tt('Create client and key')}
        </Btn>
        <Btn type="button" variant="secondary" onClick={onCancel}>
          {tt('Cancel')}
        </Btn>
      </div>
    </form>
  );
}

const statusTag = (c: ApiClientView) =>
  c.status === 'ACTIVE' ? <Tag tone="success">{tt('Active')}</Tag> : c.status === 'SUSPENDED' ? <Tag tone="danger">{tt('Suspended by YatraHyve')}</Tag> : <Tag tone="neutral">{tt('Revoked')}</Tag>;

function Webhooks({ client }: { client: ApiClientView }) {
  const [list, setList] = useState<WebhookEndpointView[] | null>(null);
  const [deliveries, setDeliveries] = useState<Page<WebhookDeliveryView> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<WebhookEvent[]>([...WEBHOOK_EVENTS]);
  const [busy, setBusy] = useState(false);
  const base = `/developers/clients/${client.id}`;
  const load = useCallback(() => {
    get<{ webhooks: WebhookEndpointView[] }>(`${base}/webhooks`)
      .then((r) => setList(r.webhooks))
      .catch((e) => setErr(message(e)));
    get<Page<WebhookDeliveryView>>(`${base}/deliveries`)
      .then(setDeliveries)
      .catch((e) => setErr(message(e)));
  }, [base]);
  useEffect(load, [load]);
  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      load();
    } catch (e) {
      setErr(message(e));
    }
  };
  const live = client.status !== 'REVOKED';
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-soft">
        {tt('We send a POST to your address when a booking this client made is confirmed, fails, is cancelled or is refunded. Each call is signed with the webhook’s secret; failures are retried for about two hours.')}
      </p>
      <div aria-live="polite">{secret && <Secret title={tt('Webhook signing secret')} value={secret} help={tt('Use it to check the YatraHyve-Signature header. It won’t be shown again.')} onClose={() => setSecret(null)} />}</div>
      <ErrorNote msg={err} />
      {!list ? (
        <Loading rows={2} />
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {list.length === 0 && <li className="p-3 text-sm text-ink-soft">{tt('No webhooks yet.')}</li>}
          {list.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <div className="min-w-0">
                <p className="break-all font-mono text-xs font-semibold text-ink">{w.url}</p>
                <p className="text-xs text-ink-soft">{w.events.map((e) => WEBHOOK_EVENT_LABELS[e]).join(' · ')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {w.active ? <Tag tone="success">{tt('On')}</Tag> : <Tag tone="neutral">{tt('Off')}</Tag>}
                <Btn size="sm" variant="secondary" disabled={!w.active} onClick={() => act(() => post(`${base}/webhooks/${w.id}/test`))}>
                  {tt('Send test')}
                </Btn>
                <Btn size="sm" variant="secondary" disabled={!live && !w.active} onClick={() => act(() => put(`${base}/webhooks/${w.id}`, { url: w.url, events: w.events, active: !w.active }))}>
                  {w.active ? tt('Switch off') : tt('Switch on')}
                </Btn>
                <Btn size="sm" variant="secondary" onClick={() => act(async () => setSecret((await post<{ secret: string }>(`${base}/webhooks/${w.id}/secret`)).secret))}>
                  {tt('New secret')}
                </Btn>
                <Btn size="sm" variant="ghost" onClick={() => window.confirm(tt('Remove this webhook?')) && void act(() => post(`${base}/webhooks/${w.id}/delete`))}>
                  {tt('Remove')}
                </Btn>
              </div>
            </li>
          ))}
        </ul>
      )}
      {live && (
        <form
          className="space-y-3 rounded-xl border border-line p-4"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            await act(async () => {
              const r = await post<{ secret: string }>(`${base}/webhooks`, { url: url.trim(), events });
              setSecret(r.secret);
              setUrl('');
            });
            setBusy(false);
          }}
        >
          <Field label={tt('Webhook address')} required hint={tt('An https:// address on your server')}>
            {(p) => <Input {...p} type="url" value={url} placeholder="https://example.com/yatrahyve/webhooks" onChange={(e) => setUrl(e.target.value)} />}
          </Field>
          <fieldset>
            <legend className="text-sm font-semibold text-ink">{tt('Events')}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {WEBHOOK_EVENTS.map((ev) => (
                <label key={ev} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={events.includes(ev)} onChange={() => setEvents(events.includes(ev) ? events.filter((x) => x !== ev) : [...events, ev])} />
                  {WEBHOOK_EVENT_LABELS[ev]}
                </label>
              ))}
            </div>
          </fieldset>
          <Btn type="submit" loading={busy} disabled={!url.trim() || !events.length}>
            {tt('Add webhook')}
          </Btn>
        </form>
      )}
      <div>
        <h3 className="text-sm font-bold text-ink">{tt('Recent deliveries')}</h3>
        {!deliveries ? (
          <Loading rows={2} />
        ) : deliveries.items.length === 0 ? (
          <p className="mt-1 text-sm text-ink-soft">{tt('Nothing sent yet.')}</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-ink-soft">
                <tr>
                  <th className="py-1.5 pr-3 font-semibold">{tt('Event')}</th>
                  <th className="py-1.5 pr-3 font-semibold">{tt('Booking')}</th>
                  <th className="py-1.5 pr-3 font-semibold">{tt('Status')}</th>
                  <th className="py-1.5 pr-3 font-semibold">{tt('Attempts')}</th>
                  <th className="py-1.5 pr-3 font-semibold">{tt('Last answer')}</th>
                  <th className="py-1.5 font-semibold">
                    <span className="sr-only">{tt('Actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {deliveries.items.map((d) => (
                  <tr key={d.id}>
                    <td className="py-1.5 pr-3 font-mono text-xs">{d.eventType}</td>
                    <td className="py-1.5 pr-3 font-mono text-xs">{d.bookingReference ?? '—'}</td>
                    <td className="py-1.5 pr-3">
                      <Tag tone={d.status === 'DELIVERED' ? 'success' : d.status === 'FAILED' ? 'danger' : 'warning'}>{d.status === 'DELIVERED' ? tt('Delivered') : d.status === 'FAILED' ? tt('Failed') : tt('Retrying')}</Tag>
                    </td>
                    <td className="py-1.5 pr-3">{d.attempts}</td>
                    <td className="py-1.5 pr-3 text-xs text-ink-soft">
                      {d.lastStatusCode ?? ''} {d.lastError ?? ''} {d.lastAttemptAt ? `· ${dt(d.lastAttemptAt)}` : ''}
                    </td>
                    <td className="py-1.5 text-right">
                      {d.status !== 'PENDING' && live && (
                        <Btn size="sm" variant="ghost" onClick={() => act(() => post(`${base}/deliveries/${d.id}/retry`))}>
                          {tt('Send again')}
                        </Btn>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Calls({ client }: { client: ApiClientView }) {
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [v, setV] = useState<Page<ApiCallView> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<Page<ApiCallView>>(`/developers/clients/${client.id}/calls?page=${page}${failed ? '&failed=true' : ''}`)
      .then(setV)
      .catch((e) => setErr(message(e)));
  }, [client.id, page, failed]);
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={failed} onChange={() => (setFailed(!failed), setPage(1))} />
        {tt('Only failed calls')}
      </label>
      <ErrorNote msg={err} />
      {!v ? (
        <Loading rows={3} />
      ) : v.items.length === 0 ? (
        <p className="text-sm text-ink-soft">{tt('No calls yet.')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-ink-soft">
              <tr>
                <th className="py-1.5 pr-3 font-semibold">{tt('When')}</th>
                <th className="py-1.5 pr-3 font-semibold">{tt('Call')}</th>
                <th className="py-1.5 pr-3 font-semibold">{tt('Answer')}</th>
                <th className="py-1.5 pr-3 font-semibold">{tt('Booking')}</th>
                <th className="py-1.5 pr-3 font-semibold">{tt('Time')}</th>
                <th className="py-1.5 font-semibold">{tt('From')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {v.items.map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-xs">{dt(c.createdAt)}</td>
                  <td className="py-1.5 pr-3 font-mono text-xs">
                    {c.method} {c.path}
                  </td>
                  <td className="py-1.5 pr-3">
                    <Tag tone={c.status < 400 ? 'success' : c.status < 500 ? 'warning' : 'danger'}>{c.status}</Tag> <span className="font-mono text-xs text-ink-soft">{c.errorCode ?? ''}</span>
                  </td>
                  <td className="py-1.5 pr-3 font-mono text-xs">{c.bookingReference ?? '—'}</td>
                  <td className="py-1.5 pr-3 text-xs">{c.durationMs} ms</td>
                  <td className="py-1.5 font-mono text-xs">{c.ip ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex items-center gap-2 text-xs text-ink-soft">
            <Btn size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              {tt('Previous')}
            </Btn>
            <span>{tt('Page {0} of {1}', page, Math.max(1, Math.ceil(v.total / v.pageSize)))}</span>
            <Btn size="sm" variant="secondary" disabled={page * v.pageSize >= v.total} onClick={() => setPage(page + 1)}>
              {tt('Next')}
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}

function ClientPanel({ c, onChanged, onSecret }: { c: ApiClientView; onChanged: () => void; onSecret: (s: { title: string; value: string }) => void }) {
  const [tab, setTab] = useState<'keys' | 'webhooks' | 'calls'>('keys');
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const live = c.status !== 'REVOKED';
  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setErr(message(e));
    }
  };
  const activeKeys = c.keys.filter((k) => !k.revokedAt);
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {c.name} <Tag tone={c.environment === 'LIVE' ? 'brand' : 'info'}>{c.environment === 'LIVE' ? tt('Live') : tt('Sandbox')}</Tag> {statusTag(c)}
        </span>
      }
      actions={
        live && (
          <div className="flex gap-1.5">
            <Btn size="sm" variant="secondary" onClick={() => setEditing(!editing)}>
              {tt('Edit')}
            </Btn>
            <Btn size="sm" variant="danger" onClick={() => window.confirm(tt('Revoke {0}? Its keys stop working at once and can’t be restored.', c.name)) && void act(() => post(`/developers/clients/${c.id}/revoke`))}>
              {tt('Revoke')}
            </Btn>
          </div>
        )
      }
    >
      <div className="space-y-3 p-4">
        {c.status === 'SUSPENDED' && (
          <Note tone="danger" title={tt('Suspended by YatraHyve')}>
            {c.suspendedReason}
          </Note>
        )}
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div>
            <dt className="inline text-ink-soft">{tt('Acts as')}: </dt>
            <dd className="inline font-semibold">{c.actingUser.name}</dd>
          </div>
          <div>
            <dt className="inline text-ink-soft">{tt('May')}: </dt>
            <dd className="inline">{c.scopes.map((s) => API_SCOPE_LABELS[s]).join(' · ')}</dd>
          </div>
          <div>
            <dt className="inline text-ink-soft">{tt('Allowed addresses')}: </dt>
            <dd className="inline font-mono text-xs">{c.ipAllowlist.length ? c.ipAllowlist.join(', ') : tt('Any')}</dd>
          </div>
          <div>
            <dt className="inline text-ink-soft">{tt('Calls a minute')}: </dt>
            <dd className="inline">{c.rateLimitPerMinute}</dd>
          </div>
          <div>
            <dt className="inline text-ink-soft">{tt('Last used')}: </dt>
            <dd className="inline">{dt(c.lastUsedAt)}</dd>
          </div>
        </dl>
        {editing && (
          <ClientEditor
            existing={c}
            initial={{ name: c.name, environment: c.environment, scopes: c.scopes, ips: c.ipAllowlist.join('\n'), rate: String(c.rateLimitPerMinute) }}
            onSaved={() => (setEditing(false), onChanged())}
            onCancel={() => setEditing(false)}
          />
        )}
        <ErrorNote msg={err} />
        <div role="tablist" className="flex gap-1 border-b border-line">
          {(
            [
              ['keys', tt('Keys')],
              ['webhooks', tt('Webhooks')],
              ['calls', tt('Call log')],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={cx('-mb-px border-b-2 px-3 py-1.5 text-sm font-semibold', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-soft hover:text-ink')}
            >
              {label}
            </button>
          ))}
        </div>
        <div role="tabpanel">
          {tab === 'keys' && (
            <div className="space-y-2">
              <ul className="divide-y divide-line rounded-xl border border-line">
                {c.keys.map((k) => (
                  <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                    <span className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-ink-faint" aria-hidden />
                      <code className="font-mono text-xs">
                        {k.prefix}_…{k.last4}
                      </code>
                      {k.revokedAt ? <Tag tone="neutral">{tt('Revoked')}</Tag> : <Tag tone="success">{tt('Active')}</Tag>}
                    </span>
                    <span className="text-xs text-ink-soft">
                      {tt('Created {0}', dt(k.createdAt))} · {tt('Last used')}: {dt(k.lastUsedAt)}
                    </span>
                    {!k.revokedAt && live && (
                      <Btn size="sm" variant="ghost" onClick={() => window.confirm(tt('Revoke this key? Programs using it stop working at once.')) && void act(() => post(`/developers/clients/${c.id}/keys/${k.id}/revoke`))}>
                        {tt('Revoke key')}
                      </Btn>
                    )}
                  </li>
                ))}
              </ul>
              {live && activeKeys.length < 2 && (
                <Btn
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    act(async () => {
                      const r = await post<ApiKeySecret>(`/developers/clients/${c.id}/keys`);
                      onSecret({ title: tt('New key for {0}', c.name), value: r.secret });
                    })
                  }
                >
                  {tt('Add a key (to rotate)')}
                </Btn>
              )}
            </div>
          )}
          {tab === 'webhooks' && <Webhooks client={c} />}
          {tab === 'calls' && <Calls client={c} />}
        </div>
      </div>
    </Panel>
  );
}

export function DevelopersPage() {
  const [v, setV] = useState<{ clients: ApiClientView[]; docsUrl: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<{ title: string; value: string } | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);
  const load = useCallback(
    () =>
      get<{ clients: ApiClientView[]; docsUrl: string }>('/developers/clients')
        .then(setV)
        .catch((e) => setErr(message(e))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const shown = v?.clients.filter((c) => showRevoked || c.status !== 'REVOKED') ?? [];
  const revoked = (v?.clients.length ?? 0) - (v?.clients.filter((c) => c.status !== 'REVOKED').length ?? 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{tt('Developers')}</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-soft">
            {tt('Book through the YatraHyve API from your own website or system: the same products, prices, wallet and credit as here. Start with a sandbox client, which only reaches test suppliers.')}
          </p>
          {v && (
            <a href={v.docsUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
              {tt('API reference (OpenAPI)')} <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          )}
        </div>
        {!adding && <Btn onClick={() => (setAdding(true), setSecret(null))}>{tt('New API client')}</Btn>}
      </div>
      <div aria-live="polite">
        {secret && <Secret title={secret.title} value={secret.value} help={tt('Copy this key now and keep it on your server. It won’t be shown again.')} onClose={() => setSecret(null)} />}
      </div>
      <ErrorNote msg={err} />
      {adding && (
        <ClientEditor
          initial={blank}
          onSaved={(c, s) => {
            setAdding(false);
            if (s) setSecret({ title: tt('Key for {0}', c.name), value: s.secret });
            void load();
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      {!v ? (
        !err && <Loading rows={3} />
      ) : (
        <>
          {shown.length === 0 && !adding && <Note>{tt('No API clients yet.')}</Note>}
          {shown.map((c) => (
            <ClientPanel key={c.id} c={c} onChanged={() => void load()} onSecret={setSecret} />
          ))}
          {revoked > 0 && (
            <label className="flex items-center gap-2 text-sm text-ink-soft">
              <input type="checkbox" checked={showRevoked} onChange={() => setShowRevoked(!showRevoked)} />
              {tt('Show revoked clients ({0})', revoked)}
            </label>
          )}
        </>
      )}
    </div>
  );
}
