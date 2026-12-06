/**
 * Your storefront (7.6, `b2b.storefront.manage`): the agency's own consumer site on YatraHyve. Choose its address (a
 * subdomain, and optionally the agency's own domain, proved with a DNS record), its name, colours, logo, contact
 * details, the products it sells and a few pages; send it for review. Once Operations approves it, it opens; edits
 * after that go live at once. Customers pay YatraHyve; the agency's markup and commission go to its wallet when a
 * booking is issued.
 */
import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { ExternalLink, ImagePlus, Send, ShieldCheck, Trash2 } from 'lucide-react';
import {
  OFFERINGS,
  STOREFRONT_LOGO_MAX_BYTES,
  STOREFRONT_LOGO_TYPES,
  STOREFRONT_PAGE_LABEL,
  STOREFRONT_PAGE_SLUGS,
  STOREFRONT_STATUS_LABEL,
  type OfferingCode,
  type StorefrontPageSlug,
  type StorefrontSales,
  type StorefrontStatus,
  type StorefrontView,
} from '@yatrahyve/shared';
import { ApiError, del, dt, get, message, post, put } from '../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Panel, Tag, Textarea } from '../ui';
import { tt } from '../i18n';

interface Form {
  subdomain: string;
  customDomain: string;
  displayName: string;
  tagline: string;
  primaryColor: string;
  accentColor: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  products: OfferingCode[];
}

const SELLABLE = OFFERINGS.filter((o) => o.built);
const statusTone = (s: StorefrontStatus) => (s === 'ACTIVE' ? 'success' : s === 'SUBMITTED' ? 'warning' : s === 'DRAFT' ? 'neutral' : 'danger');
const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const formOf = (sf: StorefrontView | null): Form =>
  sf
    ? {
        subdomain: sf.subdomain,
        customDomain: sf.customDomain ?? '',
        displayName: sf.brand.displayName,
        tagline: sf.brand.tagline ?? '',
        primaryColor: sf.brand.primaryColor,
        accentColor: sf.brand.accentColor,
        contactEmail: sf.contact.email,
        contactPhone: sf.contact.phone,
        address: sf.contact.address ?? '',
        products: sf.products,
      }
    : { subdomain: '', customDomain: '', displayName: '', tagline: '', primaryColor: '#0B5D5B', accentColor: '#F4B43C', contactEmail: '', contactPhone: '', address: '', products: ['FLIGHT_DOMESTIC'] };

function fieldErrors(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError) || !e.details) return {};
  const issues = (e.details as { issues?: { path: string; message: string }[] }).issues ?? [];
  return Object.fromEntries(issues.map((i) => [i.path.split('.')[0], i.message]));
}

function Setup({ sf, baseDomain, onSaved }: { sf: StorefrontView | null; baseDomain: string; onSaved: (s: StorefrontView) => void }) {
  const [f, setF] = useState<Form>(() => formOf(sf));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => setF(formOf(sf)), [sf?.id, sf?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof Form>(k: K, v: Form[K]) => (setF((x) => ({ ...x, [k]: v })), setSaved(false));
  const toggle = (c: OfferingCode) => set('products', f.products.includes(c) ? f.products.filter((p) => p !== c) : [...f.products, c]);
  const save = async () => {
    setBusy(true);
    setErr(null);
    setErrors({});
    try {
      const r = await put<{ storefront: StorefrontView }>('/storefront', {
        ...f,
        customDomain: f.customDomain.trim() || null,
        tagline: f.tagline.trim() || null,
        address: f.address.trim() || null,
        ...(sf ? { version: sf.version } : {}),
      });
      onSaved(r.storefront);
      setSaved(true);
    } catch (e) {
      setErrors(fieldErrors(e));
      setErr(message(e));
    }
    setBusy(false);
  };
  return (
    <Panel title={tt('Site details')} subtitle={sf?.status === 'ACTIVE' ? tt('Your storefront is live: changes show to customers as soon as you save them.') : undefined}>
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <Field label={tt('Address')} hint={tt('Your site will be at {0}', `${f.subdomain || 'your-name'}.${baseDomain}`)} error={errors.subdomain} required>
          {(p) => <Input {...p} value={f.subdomain} maxLength={40} autoCapitalize="none" spellCheck={false} onChange={(e) => set('subdomain', e.target.value.toLowerCase())} />}
        </Field>
        <Field label={tt('Your own domain')} hint={tt('Optional, e.g. travel.example.com. You prove it is yours with a DNS record below.')} error={errors.customDomain}>
          {(p) => <Input {...p} value={f.customDomain} maxLength={253} autoCapitalize="none" spellCheck={false} onChange={(e) => set('customDomain', e.target.value)} />}
        </Field>
        <Field label={tt('Name customers see')} error={errors.displayName} required>
          {(p) => <Input {...p} value={f.displayName} maxLength={80} onChange={(e) => set('displayName', e.target.value)} />}
        </Field>
        <Field label={tt('Tagline')} error={errors.tagline}>
          {(p) => <Input {...p} value={f.tagline} maxLength={160} onChange={(e) => set('tagline', e.target.value)} />}
        </Field>
        <Field label={tt('Main colour')} error={errors.primaryColor} required>
          {(p) => (
            <div className="flex gap-2">
              <input type="color" aria-label={tt('Pick the main colour')} value={f.primaryColor} onChange={(e) => set('primaryColor', e.target.value)} className="h-11 w-14 cursor-pointer rounded-lg border border-line" />
              <Input {...p} value={f.primaryColor} maxLength={7} onChange={(e) => set('primaryColor', e.target.value)} />
            </div>
          )}
        </Field>
        <Field label={tt('Accent colour')} error={errors.accentColor} required>
          {(p) => (
            <div className="flex gap-2">
              <input type="color" aria-label={tt('Pick the accent colour')} value={f.accentColor} onChange={(e) => set('accentColor', e.target.value)} className="h-11 w-14 cursor-pointer rounded-lg border border-line" />
              <Input {...p} value={f.accentColor} maxLength={7} onChange={(e) => set('accentColor', e.target.value)} />
            </div>
          )}
        </Field>
        <Field label={tt('Contact email')} error={errors.contactEmail} required>
          {(p) => <Input {...p} type="email" value={f.contactEmail} maxLength={254} onChange={(e) => set('contactEmail', e.target.value)} />}
        </Field>
        <Field label={tt('Contact phone')} error={errors.contactPhone} required>
          {(p) => <Input {...p} type="tel" value={f.contactPhone} maxLength={20} onChange={(e) => set('contactPhone', e.target.value)} />}
        </Field>
        <Field label={tt('Office address')} error={errors.address} className="sm:col-span-2">
          {(p) => <Input {...p} value={f.address} maxLength={300} onChange={(e) => set('address', e.target.value)} />}
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-2 text-sm font-semibold text-ink">{tt('Products you sell here')}</legend>
          <div className="flex flex-wrap gap-2">
            {SELLABLE.map((o) => (
              <label key={o.code} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                <input type="checkbox" className="h-4 w-4 shrink-0" checked={f.products.includes(o.code)} onChange={() => toggle(o.code)} /> {tt(o.label)}
              </label>
            ))}
          </div>
          {errors.products && <p className="mt-1 text-xs text-rhodo-700">{errors.products}</p>}
        </fieldset>
      </div>
      {/* A preview of the header customers will see. */}
      <div className="mx-4 mb-4 flex items-center gap-3 rounded-xl p-4 text-white" style={{ background: /^#[0-9a-f]{6}$/i.test(f.primaryColor) ? f.primaryColor : '#0B5D5B' }} aria-label={tt('Preview')}>
        {sf?.brand.logoUrl && <img src={sf.brand.logoUrl} alt="" className="h-9 w-auto max-w-[110px] rounded bg-white object-contain p-1" />}
        <div className="min-w-0">
          <p className="truncate font-extrabold">{f.displayName || tt('Your agency')}</p>
          {f.tagline && <p className="truncate text-sm opacity-90">{f.tagline}</p>}
        </div>
        <span className="ml-auto rounded-full px-3 py-1 text-xs font-bold text-ink" style={{ background: /^#[0-9a-f]{6}$/i.test(f.accentColor) ? f.accentColor : '#F4B43C' }}>
          {tt('Search')}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line p-4">
        <Btn loading={busy} onClick={save}>
          {sf ? tt('Save changes') : tt('Create storefront')}
        </Btn>
        {saved && <span className="text-sm text-emerald-700">{tt('Saved')}</span>}
        <ErrorNote msg={err} />
      </div>
    </Panel>
  );
}

function Logo({ sf, onSaved }: { sf: StorefrontView; onSaved: (s: StorefrontView) => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr(null);
    if (!(STOREFRONT_LOGO_TYPES as readonly string[]).includes(file.type)) return setErr(tt('Use a PNG, JPEG or WebP image.'));
    if (file.size > STOREFRONT_LOGO_MAX_BYTES) return setErr(tt('The logo can be up to {0} KB.', Math.round(STOREFRONT_LOGO_MAX_BYTES / 1024)));
    setBusy(true);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
        r.onerror = () => reject(new Error('read'));
        r.readAsDataURL(file);
      });
      onSaved((await put<{ storefront: StorefrontView }>('/storefront/logo', { contentType: file.type, data })).storefront);
    } catch (x) {
      setErr(message(x));
    }
    setBusy(false);
  };
  return (
    <Panel title={tt('Logo')} subtitle={tt('PNG, JPEG or WebP, up to {0} KB. A wide logo on a transparent background works best.', Math.round(STOREFRONT_LOGO_MAX_BYTES / 1024))}>
      <div className="flex flex-wrap items-center gap-4 p-4">
        {sf.brand.logoUrl ? <img src={sf.brand.logoUrl} alt={tt('Current logo')} className="h-14 w-auto max-w-[200px] rounded border border-line object-contain p-1" /> : <span className="text-sm text-ink-faint">{tt('No logo yet: your name is shown instead.')}</span>}
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line-strong px-3 py-2 text-sm font-semibold hover:bg-mist">
          <ImagePlus className="h-4 w-4" aria-hidden /> {busy ? tt('Uploading…') : tt('Upload logo')}
          <input type="file" accept={STOREFRONT_LOGO_TYPES.join(',')} className="sr-only" disabled={busy} onChange={choose} />
        </label>
        {sf.brand.logoUrl && (
          <Btn variant="ghost" size="sm" onClick={() => del<{ storefront: StorefrontView }>('/storefront/logo').then((r) => onSaved(r.storefront), (x) => setErr(message(x)))}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden /> {tt('Remove')}
          </Btn>
        )}
      </div>
      <div className="px-4 pb-4">
        <ErrorNote msg={err} />
      </div>
    </Panel>
  );
}

function PageEditor({ slug, sf, onSaved }: { slug: StorefrontPageSlug; sf: StorefrontView; onSaved: (s: StorefrontView) => void }) {
  const existing = sf.pages.find((p) => p.slug === slug);
  const [title, setTitle] = useState(existing?.title ?? tt(STOREFRONT_PAGE_LABEL[slug]));
  const [body, setBody] = useState(existing?.body ?? '');
  const [published, setPublished] = useState(existing?.published ?? true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      onSaved((await put<{ storefront: StorefrontView }>(`/storefront/pages/${slug}`, { title, body, published })).storefront);
    } catch (e) {
      setErr(message(e));
    }
    setBusy(false);
  };
  return (
    <details className="rounded-lg border border-line" open={!existing && slug === 'about'}>
      <summary className="flex cursor-pointer items-center gap-2 p-3 text-sm font-semibold">
        {tt(STOREFRONT_PAGE_LABEL[slug])} {existing ? existing.published ? <Tag tone="success">{tt('Shown')}</Tag> : <Tag>{tt('Hidden')}</Tag> : <Tag>{tt('Not added')}</Tag>}
      </summary>
      <div className="space-y-3 border-t border-line p-3">
        <Field label={tt('Title')} required>
          {(p) => <Input {...p} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />}
        </Field>
        <Field label={tt('Text')} hint={tt('Plain text. Leave a blank line between paragraphs.')} required>
          {(p) => <Textarea {...p} rows={8} value={body} maxLength={20000} onChange={(e) => setBody(e.target.value)} />}
        </Field>
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 shrink-0" checked={published} onChange={(e) => setPublished(e.target.checked)} /> {tt('Show on the site')}
        </label>
        <div className="flex flex-wrap gap-2">
          <Btn size="sm" loading={busy} disabled={title.trim().length < 2 || !body.trim()} onClick={save}>
            {tt('Save page')}
          </Btn>
          {existing && (
            <Btn size="sm" variant="ghost" onClick={() => del<{ storefront: StorefrontView }>(`/storefront/pages/${slug}`).then((r) => onSaved(r.storefront), (x) => setErr(message(x)))}>
              {tt('Delete page')}
            </Btn>
          )}
        </div>
        <ErrorNote msg={err} />
      </div>
    </details>
  );
}

function Domain({ sf, onSaved }: { sf: StorefrontView; onSaved: (s: StorefrontView) => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const v = sf.domainVerification;
  if (!sf.customDomain || !v) return null;
  const verify = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = (await post<{ storefront: StorefrontView }>('/storefront/domain/verify')).storefront;
      onSaved(r);
      if (!r.domainVerification?.verifiedAt) setErr(tt('We could not find the record yet. DNS changes can take up to a few hours to show.'));
    } catch (e) {
      setErr(message(e));
    }
    setBusy(false);
  };
  return (
    <Panel title={tt('Your own domain')}>
      <div className="space-y-3 p-4 text-sm">
        {v.verifiedAt ? (
          <Note tone="success" icon={<ShieldCheck className="h-4 w-4" />}>
            {tt('{0} is verified ({1}). Point it at YatraHyve with a CNAME record to {2}; the secure certificate is issued automatically.', sf.customDomain, dt(v.verifiedAt), sf.subdomainUrl.replace(/^https?:\/\//, ''))}
          </Note>
        ) : (
          <>
            <p>{tt('Add this TXT record at your domain’s DNS provider, then check it here:')}</p>
            <dl className="grid grid-cols-[80px_1fr] gap-1 rounded-lg bg-mist p-3 font-mono text-xs">
              <dt className="font-sans text-ink-soft">{tt('Type')}</dt>
              <dd>TXT</dd>
              <dt className="font-sans text-ink-soft">{tt('Name')}</dt>
              <dd className="break-all">{v.recordName}</dd>
              <dt className="font-sans text-ink-soft">{tt('Value')}</dt>
              <dd className="break-all">{v.recordValue}</dd>
            </dl>
            <Btn size="sm" loading={busy} onClick={verify}>
              {tt('Check the record')}
            </Btn>
          </>
        )}
        <ErrorNote msg={err} />
      </div>
    </Panel>
  );
}

function Sales() {
  const [s, setS] = useState<StorefrontSales | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<StorefrontSales>('/storefront/sales')
      .then(setS)
      .catch((e) => setErr(message(e)));
  }, []);
  return (
    <Panel title={tt('Sales on your storefront')} subtitle={tt('Last 30 days. Your markup and commission go to your wallet when a booking is issued, and come back out if it is refunded.')}>
      <div className="p-4">
        <ErrorNote msg={err} />
        {!s ? (
          !err && <Loading rows={2} />
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-2 text-center text-sm sm:grid-cols-4">
              {(
                [
                  [tt('Bookings'), String(s.bookings)],
                  [tt('Issued'), String(s.issued)],
                  [tt('Sales'), npr(s.sales)],
                  [tt('Your earnings'), npr(s.earnings)],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="rounded-lg bg-mist p-2">
                  <dt className="text-xs text-ink-soft">{k}</dt>
                  <dd className="font-bold">{v}</dd>
                </div>
              ))}
            </dl>
            {!s.rows.length ? (
              <p className="mt-3 text-sm text-ink-faint">{tt('No bookings yet.')}</p>
            ) : (
              <table className="mt-3 w-full text-left text-sm">
                <thead className="text-xs text-ink-soft">
                  <tr>
                    <th className="py-1">{tt('Reference')}</th>
                    <th>{tt('Customer')}</th>
                    <th>{tt('Status')}</th>
                    <th className="text-right">{tt('Paid')}</th>
                    <th className="text-right">{tt('Earnings')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {s.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="py-1.5 font-mono text-xs">{r.reference}</td>
                      <td>{r.contactName}</td>
                      <td>
                        <Tag>{r.status}</Tag>
                      </td>
                      <td className="text-right">{npr(r.totalAmount)}</td>
                      <td className="text-right">
                        {npr(r.earnings)} {r.credited && <span className="text-xs text-emerald-700">✓</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}

export function StorefrontPage() {
  const [sf, setSf] = useState<StorefrontView | null | undefined>(undefined);
  const [baseDomain, setBaseDomain] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    get<{ storefront: StorefrontView | null; baseDomain: string }>('/storefront')
      .then((r) => (setSf(r.storefront), setBaseDomain(r.baseDomain)))
      .catch((e) => setErr(message(e)));
  }, []);
  useEffect(load, [load]);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      setSf((await post<{ storefront: StorefrontView }>('/storefront/submit')).storefront);
    } catch (e) {
      setErr(message(e));
    }
    setBusy(false);
  };
  if (sf === undefined) return err ? <ErrorNote msg={err} /> : <Loading />;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{tt('Your storefront')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-ink-soft">{tt('Your own travel site with your name, colours and contact details. Customers book and pay on it; YatraHyve collects the payment and issues the tickets, and your markup and commission go to your wallet.')}</p>
      </div>
      {sf && (
        <Panel>
          <div className="flex flex-wrap items-center gap-3 p-4">
            <Tag tone={statusTone(sf.status)}>{tt(STOREFRONT_STATUS_LABEL[sf.status])}</Tag>
            <a href={sf.subdomainUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-mono text-sm text-brand-700 hover:underline">
              {sf.subdomainUrl} <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
            {(sf.status === 'DRAFT' || sf.status === 'REJECTED') && (
              <Btn className="ml-auto" loading={busy} onClick={submit}>
                <Send className="h-4 w-4" aria-hidden /> {tt('Send for review')}
              </Btn>
            )}
          </div>
          {sf.status === 'SUBMITTED' && <div className="px-4 pb-4"><Note>{tt('YatraHyve is reviewing your storefront. It opens to customers once approved.')}</Note></div>}
          {sf.status === 'DRAFT' && <div className="px-4 pb-4"><Note>{tt('Set up your site, add your logo and pages, then send it for review. It opens to customers once YatraHyve approves it.')}</Note></div>}
          {(sf.status === 'REJECTED' || sf.status === 'SUSPENDED') && sf.reviewNote && (
            <div className="px-4 pb-4">
              <Note tone="danger" title={sf.status === 'REJECTED' ? tt('Changes needed') : tt('Your storefront was taken down')}>
                {sf.reviewNote}
              </Note>
            </div>
          )}
          {err && (
            <div className="px-4 pb-4">
              <ErrorNote msg={err} />
            </div>
          )}
        </Panel>
      )}
      <Setup sf={sf} baseDomain={baseDomain} onSaved={setSf} />
      {sf && (
        <>
          <Domain sf={sf} onSaved={setSf} />
          <Logo sf={sf} onSaved={setSf} />
          <Panel title={tt('Pages')} subtitle={tt('A few pages of your own, linked from your site’s menu and footer.')}>
            <div className="space-y-2 p-4">
              {STOREFRONT_PAGE_SLUGS.map((slug) => (
                <PageEditor key={slug} slug={slug} sf={sf} onSaved={setSf} />
              ))}
            </div>
          </Panel>
          <Sales />
        </>
      )}
    </div>
  );
}
