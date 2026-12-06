/**
 * The agency's application (5.1): details, documents, sending it for review, and what YatraHyve said.
 * Once approved, the same page is the agency profile (read-only; YatraHyve changes it on request).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Eye, FileText, Hourglass, Pencil, Send, Trash2, Upload, XCircle } from 'lucide-react';
import {
  AGENCY_DOCUMENT_KINDS,
  AGENCY_DOCUMENT_LABELS,
  AGENCY_DOCUMENT_STATUS_LABELS,
  AGENCY_FILE_MAX_MB,
  AGENCY_STATUS_LABELS,
  REQUIRED_AGENCY_DOCUMENTS,
  type AgencyDocumentKind,
  type AgencyDocumentView,
} from '@yatrahyve/shared';
import { del, dt, fileSize, get, message, patch, post, upload, type Application } from '../api';
import { useBusiness } from '../context';
import { Btn, ErrorNote, Field, Input, KV, Loading, Note, Panel, Tag, Textarea, cx } from '../ui';

import { tt, tx } from '../i18n';
export function useApplication() {
  const [app, setApp] = useState<Application | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ application: Application }>('/application')
      .then((r) => setApp(r.application))
      .catch((e) => setErr(message(e)));
  }, []);
  useEffect(load, [load]);
  return { app, setApp, err, reload: load };
}

const STAGES = ['Details', 'Documents', 'Review', 'Approved'] as const;

function stageOf(a: Application): number {
  const s = a.agency.status;
  if (s === 'APPROVED' || s === 'SUSPENDED' || s === 'INACTIVE') return 3;
  if (s === 'UNDER_REVIEW') return 2;
  return a.missing.length ? 1 : 2;
}

function StatusBanner({ a }: { a: Application }) {
  const s = a.agency.status;
  if (s === 'UNDER_REVIEW')
    return (
      <Note tone="info" icon={<Hourglass className="h-5 w-5" aria-hidden />} title={tt('We’re reviewing your application')}>
        {tx('Sent {0}. We usually reply within two working days, by email to {1}. You can’t change it while we review it.', dt(a.agency.submittedAt), a.agency.email)}
      </Note>
    );
  if (s === 'PENDING' && a.lastMessage)
    return (
      <Note tone="warning" icon={<AlertTriangle className="h-5 w-5" aria-hidden />} title={tt('We need a change before we can approve you')}>
        <p className="whitespace-pre-line">{a.lastMessage}</p>
        <p className="mt-2">{tt('Make the change below, then send the application again.')}</p>
      </Note>
    );
  if (s === 'REJECTED')
    return (
      <Note tone="danger" icon={<XCircle className="h-5 w-5" aria-hidden />} title={tt('We couldn’t approve your application')}>
        {a.lastMessage && <p className="whitespace-pre-line">{a.lastMessage}</p>}
        <p className="mt-2">{tt('If you can fix this, update the application and send it again.')}</p>
      </Note>
    );
  if (s === 'APPROVED')
    return (
      <Note tone="success" icon={<CheckCircle2 className="h-5 w-5" aria-hidden />} title={tt('{0} is approved', a.agency.tradeName ?? a.agency.legalName)}>
        {tx('Approved {0}. To change these details, email YatraHyve from {1}.', dt(a.agency.approvedAt), a.agency.email)}
      </Note>
    );
  return (
    <Note tone="info" icon={<Clock className="h-5 w-5" aria-hidden />} title={tt('Finish your application')}>
      {tt('Check your details, upload the required documents, then send it to us for review.')}
    </Note>
  );
}

export function ApplicationPage() {
  const { user } = useBusiness();
  const { app, setApp, err } = useApplication();
  const canEdit = user.permissions.includes('b2b.profile.manage');
  if (err) return <ErrorNote msg={err} />;
  if (!app) return <Loading rows={6} />;
  const editable = app.editable && canEdit;
  const stage = stageOf(app);
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-semibold text-ink-faint">
          {tx('Agency code {0}', <span className="font-mono text-ink">{app.agency.code}</span>)}
        </p>
        <h1 className="mt-1 text-2xl font-extrabold text-ink">{app.agency.status === 'APPROVED' ? tt('Agency profile') : tt('Your application')}</h1>
      </div>
      {app.agency.status !== 'APPROVED' && (
        <ol className="grid grid-cols-4 gap-2" aria-label={tt('Application progress')}>
          {STAGES.map((s, i) => (
            <li key={s} aria-current={i === stage ? 'step' : undefined} className={cx('border-t-4 pt-2 text-xs font-semibold sm:text-sm', i < stage ? 'border-brand-600 text-brand-700' : i === stage ? 'border-marigold-400 text-ink' : 'border-line text-ink-faint')}>
              {s}
            </li>
          ))}
        </ol>
      )}
      <StatusBanner a={app} />
      {app.editable && !canEdit && <Note tone="info">{tt('Only your agency’s administrator can change the application.')}</Note>}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <DetailsPanel app={app} editable={editable} onSaved={setApp} />
          <DocumentsPanel app={app} editable={editable} onChange={setApp} />
          {editable && <SubmitPanel app={app} onSent={setApp} />}
        </div>
        <HistoryPanel app={app} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ details

type Details = Record<'legalName' | 'tradeName' | 'panVatNumber' | 'licenceNumber' | 'website' | 'email' | 'phone' | 'address' | 'city' | 'contactName' | 'contactPhone', string>;
const fromApp = (a: Application): Details => ({
  legalName: a.agency.legalName,
  tradeName: a.agency.tradeName ?? '',
  panVatNumber: a.agency.panVatNumber ?? '',
  licenceNumber: a.agency.licenceNumber ?? '',
  website: a.agency.website ?? '',
  email: a.agency.email,
  phone: a.agency.phone ?? '',
  address: a.agency.address ?? '',
  city: a.agency.city ?? '',
  contactName: a.agency.contactName ?? '',
  contactPhone: a.agency.contactPhone ?? '',
});
const LABELS: Record<keyof Details, string> = {
  legalName: tt('Registered company name'),
  tradeName: tt('Trading name'),
  panVatNumber: tt('PAN/VAT number'),
  licenceNumber: tt('Tourism or IATA licence no.'),
  website: tt('Website'),
  email: tt('Agency email'),
  phone: tt('Office phone'),
  address: tt('Office address'),
  city: tt('City'),
  contactName: tt('Contact person'),
  contactPhone: tt('Contact person’s mobile'),
};
const REQUIRED: (keyof Details)[] = ['legalName', 'panVatNumber', 'email', 'phone', 'address', 'city', 'contactName'];

function DetailsPanel({ app, editable, onSaved }: { app: Application; editable: boolean; onSaved: (a: Application) => void }) {
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState<Details>(() => fromApp(app));
  const [errors, setErrors] = useState<Partial<Record<keyof Details, string>>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setF(fromApp(app)), [app]);

  const save = async () => {
    setBusy(true);
    setErr(null);
    setErrors({});
    const orig = fromApp(app);
    const changed = Object.fromEntries(
      (Object.keys(f) as (keyof Details)[]).filter((k) => f[k].trim() !== orig[k]).map((k) => [k, REQUIRED.includes(k) ? f[k].trim() : f[k].trim() || null]),
    );
    if (!Object.keys(changed).length) {
      setBusy(false);
      return setEditing(false);
    }
    try {
      onSaved((await patch<{ application: Application }>('/application', changed)).application);
      setEditing(false);
    } catch (e) {
      const issues = (e as { details?: { issues?: { path: string; message: string }[] } }).details?.issues;
      if (issues) setErrors(Object.fromEntries(issues.map((i) => [i.path, i.message])));
      setErr(message(e, 'Couldn’t save your details'));
    } finally {
      setBusy(false);
    }
  };

  const a = app.agency;
  if (!editing)
    return (
      <Panel
        title={tt('Business details')}
        actions={
          editable && (
            <Btn variant="secondary" size="sm" onClick={() => setEditing(true)}>
              <Pencil className="h-3.5 w-3.5" aria-hidden /> {tt('Edit')}
            </Btn>
          )
        }
      >
        <KV
          items={[
            [LABELS.legalName, a.legalName],
            [LABELS.tradeName, a.tradeName ?? '—'],
            [LABELS.panVatNumber, <span className="font-mono">{a.panVatNumber ?? '—'}</span>],
            [LABELS.licenceNumber, a.licenceNumber ?? '—'],
            [LABELS.email, a.email],
            [LABELS.phone, a.phone ?? '—'],
            [LABELS.address, [a.address, a.city].filter(Boolean).join(', ') || '—'],
            [LABELS.website, a.website ? <a href={a.website} target="_blank" rel="noreferrer noopener" className="text-brand-700 hover:underline">{a.website}</a> : '—'],
            [LABELS.contactName, a.contactName ?? '—'],
            [LABELS.contactPhone, a.contactPhone ?? '—'],
          ]}
        />
      </Panel>
    );
  const input = (k: keyof Details, extra: { type?: string; inputMode?: 'numeric' | 'tel' | 'email'; maxLength?: number } = {}) => (
    <Field label={LABELS[k]} required={REQUIRED.includes(k)} error={errors[k]}>
      {(p) => <Input {...p} type={extra.type ?? 'text'} inputMode={extra.inputMode} maxLength={extra.maxLength} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
    </Field>
  );
  return (
    <Panel title={tt('Business details')}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {input('legalName', { maxLength: 200 })}
        {input('tradeName', { maxLength: 200 })}
        <div className="grid gap-4 sm:grid-cols-2">
          {input('panVatNumber', { inputMode: 'numeric', maxLength: 9 })}
          {input('licenceNumber', { maxLength: 60 })}
          {input('email', { type: 'email', inputMode: 'email' })}
          {input('phone', { type: 'tel', inputMode: 'tel', maxLength: 20 })}
        </div>
        {input('address', { maxLength: 500 })}
        <div className="grid gap-4 sm:grid-cols-2">
          {input('city', { maxLength: 80 })}
          {input('website', { type: 'url', maxLength: 200 })}
          {input('contactName', { maxLength: 120 })}
          {input('contactPhone', { type: 'tel', inputMode: 'tel', maxLength: 20 })}
        </div>
        <ErrorNote msg={err} />
        <div className="flex justify-end gap-2">
          <Btn type="button" variant="secondary" onClick={() => (setEditing(false), setF(fromApp(app)), setErrors({}), setErr(null))}>
            {tt('Cancel')}
          </Btn>
          <Btn type="submit" loading={busy}>
            {tt('Save details')}
          </Btn>
        </div>
      </form>
    </Panel>
  );
}

// ------------------------------------------------------------------ documents

const DOC_TONE = { PENDING: 'neutral', ACCEPTED: 'success', REJECTED: 'danger' } as const;
const ACCEPT = 'application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png';

function DocumentRow({ d, editable, onRemove }: { d: AgencyDocumentView; editable: boolean; onRemove: (d: AgencyDocumentView) => void }) {
  return (
    <li className="flex flex-wrap items-center gap-3 py-2.5">
      <FileText className="h-5 w-5 shrink-0 text-ink-faint" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{d.fileName}</p>
        <p className="text-xs text-ink-faint">
          {tx('{0} · uploaded {1}', fileSize(d.size), dt(d.createdAt))}
        </p>
        {d.status === 'REJECTED' && d.reason && <p className="mt-1 text-xs font-semibold text-rhodo-700">{tx('Not accepted: {0}', d.reason)}</p>}
      </div>
      <Tag tone={DOC_TONE[d.status]}>{AGENCY_DOCUMENT_STATUS_LABELS[d.status]}</Tag>
      <a href={`/api/b2b/application/documents/${d.id}/file`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-ink-soft hover:bg-mist hover:text-ink" aria-label={tt('Open {0}', d.fileName)}>
        <Eye className="h-4 w-4" aria-hidden /> {tt('Open')}
      </a>
      {editable && d.status !== 'ACCEPTED' && (
        <Btn variant="ghost" size="sm" onClick={() => onRemove(d)} aria-label={tt('Remove {0}', d.fileName)}>
          <Trash2 className="h-4 w-4" aria-hidden />
        </Btn>
      )}
    </li>
  );
}

function UploadButton({ kind, label, onUploaded, variant = 'secondary' }: { kind: AgencyDocumentKind; label: ReactNode; onUploaded: (a: Application) => void; variant?: 'primary' | 'secondary' }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setErr(null);
    if (file.size > AGENCY_FILE_MAX_MB * 1024 * 1024) return setErr(`That file is ${fileSize(file.size)}. Files can be up to ${AGENCY_FILE_MAX_MB} MB.`);
    setBusy(true);
    try {
      onUploaded((await upload<{ application: Application }>(`/application/documents?kind=${kind}`, file)).application);
    } catch (e) {
      setErr(message(e, 'Upload failed'));
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = '';
    }
  };
  return (
    <div>
      <input ref={ref} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => pick(e.target.files?.[0])} />
      <Btn variant={variant} size="sm" loading={busy} onClick={() => ref.current?.click()}>
        {!busy && <Upload className="h-3.5 w-3.5" aria-hidden />} {label}
      </Btn>
      {err && (
        <p role="alert" className="mt-1 text-xs font-semibold text-rhodo-700">
          {err}
        </p>
      )}
    </div>
  );
}

function DocumentsPanel({ app, editable, onChange }: { app: Application; editable: boolean; onChange: (a: Application) => void }) {
  const [extraKind, setExtraKind] = useState<AgencyDocumentKind>('TOURISM_LICENCE');
  const [err, setErr] = useState<string | null>(null);
  const remove = async (d: AgencyDocumentView) => {
    if (!confirm(tt('Remove {0}?', d.fileName))) return;
    setErr(null);
    try {
      onChange((await del<{ application: Application }>(`/application/documents/${d.id}`)).application);
    } catch (e) {
      setErr(message(e, 'Couldn’t remove it'));
    }
  };
  const optional = AGENCY_DOCUMENT_KINDS.filter((k) => !REQUIRED_AGENCY_DOCUMENTS.includes(k));
  const others = app.documents.filter((d) => !REQUIRED_AGENCY_DOCUMENTS.includes(d.kind));
  return (
    <Panel title={tt('Documents')} subtitle={tt('PDF, JPEG or PNG, up to {0} MB each. Only you and YatraHyve’s verification team can see them.', AGENCY_FILE_MAX_MB)}>
      <ErrorNote msg={err} />
      <div className="divide-y divide-line">
        {REQUIRED_AGENCY_DOCUMENTS.map((kind) => {
          const docs = app.documents.filter((d) => d.kind === kind);
          const ok = docs.some((d) => d.status !== 'REJECTED');
          return (
            <section key={kind} className="py-3 first:pt-0" aria-label={AGENCY_DOCUMENT_LABELS[kind]}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
                  {ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden /> : <span className="h-2 w-2 rounded-full bg-marigold-500" aria-hidden />}
                  {AGENCY_DOCUMENT_LABELS[kind]}
                  <span className="text-xs font-semibold text-ink-faint">{tt('Required')}</span>
                </h3>
                {editable && <UploadButton kind={kind} label={docs.length ? tt('Upload another') : tt('Upload')} variant={ok ? 'secondary' : 'primary'} onUploaded={onChange} />}
              </div>
              {docs.length > 0 && (
                <ul className="mt-1">
                  {docs.map((d) => (
                    <DocumentRow key={d.id} d={d} editable={editable} onRemove={remove} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
        <section className="py-3" aria-label={tt('Other documents')}>
          <h3 className="text-sm font-bold text-ink">{tt('Other documents')}</h3>
          <p className="text-xs text-ink-faint">{tt('A tourism licence or IATA accreditation helps us approve you faster.')}</p>
          {others.length > 0 && (
            <ul className="mt-1">
              {others.map((d) => (
                <li key={d.id}>
                  <p className="pt-2 text-[11px] font-bold uppercase tracking-wider text-ink-faint">{AGENCY_DOCUMENT_LABELS[d.kind]}</p>
                  <ul>
                    <DocumentRow d={d} editable={editable} onRemove={remove} />
                  </ul>
                </li>
              ))}
            </ul>
          )}
          {editable && (
            <div className="mt-3 flex flex-wrap items-start gap-2">
              <label className="sr-only" htmlFor="extra-kind">
                {tt('Document type')}
              </label>
              <select id="extra-kind" className="h-8 rounded-lg border border-line-strong bg-white px-2 text-xs" value={extraKind} onChange={(e) => setExtraKind(e.target.value as AgencyDocumentKind)}>
                {optional.map((k) => (
                  <option key={k} value={k}>
                    {AGENCY_DOCUMENT_LABELS[k]}
                  </option>
                ))}
              </select>
              <UploadButton kind={extraKind} label={tt('Upload')} onUploaded={onChange} />
            </div>
          )}
        </section>
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ send

function SubmitPanel({ app, onSent }: { app: Application; onSent: (a: Application) => void }) {
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const again = app.history.some((h) => h.toStatus === 'UNDER_REVIEW');
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      onSent((await post<{ application: Application }>('/application/submit', { note: note.trim() || undefined })).application);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setErr(message(e, 'Couldn’t send the application'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={again ? tt('Send your application again') : tt('Send for review')}>
      <div className="space-y-4">
        {app.missing.length > 0 ? (
          <Note tone="warning" title={tt('Still needed')}>
            <ul className="list-disc pl-4">
              {app.missing.map((k) => (
                <li key={k}>{AGENCY_DOCUMENT_LABELS[k]}</li>
              ))}
            </ul>
          </Note>
        ) : (
          <p className="text-sm text-ink-soft">{tt('Everything required is here. Once you send it, you can’t change the application while we review it.')}</p>
        )}
        <Field label={again ? tt('What did you change?') : tt('Anything we should know?')} hint={tt('Optional. Our verification team reads this.')}>
          {(p) => <Textarea {...p} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <ErrorNote msg={err} />
        <div className="flex justify-end">
          <Btn onClick={send} loading={busy} disabled={app.missing.length > 0 || !app.agency.panVatNumber} className="h-10">
            <Send className="h-4 w-4" aria-hidden /> {tt('Send application')}
          </Btn>
        </div>
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ history

function HistoryPanel({ app }: { app: Application }) {
  return (
    <Panel title={tt('History')} className="self-start">
      <ol className="space-y-4">
        {app.history.map((h, i) => (
          <li key={i} className="relative pl-5">
            <span className={cx('absolute left-0 top-1.5 h-2.5 w-2.5 rounded-full', i === 0 ? 'bg-brand-600' : 'bg-line-strong')} aria-hidden />
            <p className="text-sm font-semibold text-ink">{h.toStatus === 'PENDING' && h.fromStatus ? tt('Changes requested') : AGENCY_STATUS_LABELS[h.toStatus]}</p>
            <p className="text-xs text-ink-faint">
              {dt(h.createdAt)}
              {h.by ? tt(' · {0}', h.by) : ''}
            </p>
            {h.reason && <p className="mt-1 whitespace-pre-line text-xs text-ink-soft">{h.reason}</p>}
          </li>
        ))}
      </ol>
    </Panel>
  );
}
