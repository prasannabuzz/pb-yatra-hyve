import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, BadgeCheck, Ban, Pause, Pencil, Play, Plus, ShieldAlert, Star, Trash2 } from 'lucide-react';
import {
  FX_CURRENCIES,
  FX_CURRENCY_NAMES,
  type FxCurrency,
  SETTLEMENT_CYCLE_LABELS,
  SETTLEMENT_CYCLES,
  SETTLEMENT_MODEL_LABELS,
  SETTLEMENT_MODELS,
  SUPPLIER_CONTACT_ROLE_LABELS,
  SUPPLIER_CONTACT_ROLES,
  SUPPLIER_VERIFICATION_LABELS,
  type SupplierAgreement,
  type SupplierContact,
  type SupplierManagementView,
  type SupplierRoute,
  type SupplierVerificationStatus,
  type SupplierView,
} from '@yatrahyve/shared';
import { api, d, dt, get, npr, post } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, Tag } from '../ui';

export interface ManagementSummary {
  verification: SupplierVerificationStatus;
  legalName: string | null;
  contacts: number;
  pausedRoutes: number;
  activeAgreements: number;
}

export type ManagementSection = 'profile' | 'commercial' | 'routes';

export const VERIFICATION_TONE = { PENDING: 'warning', VERIFIED: 'success', SUSPENDED: 'danger' } as const;

export const summaryOf = (m: SupplierManagementView): ManagementSummary => ({
  verification: m.profile.verification.status,
  legalName: m.profile.legalName,
  contacts: m.contacts.length,
  pausedRoutes: m.availability.routes.filter((r) => r.pause).length + m.availability.otherPauses.length,
  activeAgreements: m.agreements.filter((a) => a.state === 'ACTIVE').length,
});

const todayIso = () => new Date().toISOString().slice(0, 10);
const inputCls = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none';
const label = (text: string) => <span className="mb-1 block text-sm font-semibold text-ink">{text}</span>;
const Section = ({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) => (
  <div>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{title}</p>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
    {children}
  </div>
);
const LinkBtn = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button onClick={onClick} className="inline-flex items-center gap-1 text-xs font-bold text-brand-700">
    {children}
  </button>
);

/** Profile, verification, contacts, agreements, settlement and routes for one supplier (3.4). */
export function SupplierManagement({ s, section, onSummary, onSupplierChanged }: { s: SupplierView; section: ManagementSection; onSummary: (x: ManagementSummary) => void; onSupplierChanged: () => void }) {
  const { can } = useAdmin();
  const manage = can('supplier.manage');
  const [m, setM] = useState<SupplierManagementView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<ReactNode>(null);

  useEffect(() => {
    get<{ management: SupplierManagementView }>(`/suppliers/${s.code}/management`)
      .then((r) => setM(r.management))
      .catch((e) => setErr(e.message));
  }, [s.code]);

  const apply = (next: SupplierManagementView) => {
    setM(next);
    onSummary(summaryOf(next));
  };
  /** Runs a call that returns `{ management }`; closes the drawer on success. */
  const run = async (fn: () => Promise<{ management: SupplierManagementView }>) => {
    setErr(null);
    const r = await fn();
    apply(r.management);
    setDrawer(null);
  };
  const quick = (fn: () => Promise<{ management: SupplierManagementView }>) => run(fn).catch((e) => setErr((e as Error).message));
  const close = () => setDrawer(null);

  if (!m) return <div className="p-5">{err ? <ErrorNote msg={err} /> : <Loading rows={3} />}</div>;

  return (
    <div className="space-y-6 p-5">
      <ErrorNote msg={err} />
      {section === 'profile' && <ProfileSection m={m} s={s} manage={manage} open={setDrawer} close={close} run={run} quick={quick} onSupplierChanged={onSupplierChanged} />}
      {section === 'commercial' && <CommercialSection m={m} s={s} manage={manage} open={setDrawer} close={close} run={run} quick={quick} />}
      {section === 'routes' && <RoutesSection m={m} s={s} manage={manage} open={setDrawer} close={close} run={run} quick={quick} />}
      {drawer}
    </div>
  );
}

type Run = (fn: () => Promise<{ management: SupplierManagementView }>) => Promise<void>;
interface SectionProps {
  m: SupplierManagementView;
  s: SupplierView;
  manage: boolean;
  open: (n: ReactNode) => void;
  close: () => void;
  run: Run;
  quick: Run;
}

/* ------------------------------------------------------------------ profile + contacts */

function ProfileSection({ m, s, manage, open, close, run, quick, onSupplierChanged }: SectionProps & { onSupplierChanged: () => void }) {
  const p = m.profile;
  const v = p.verification;
  const verify = (status: SupplierVerificationStatus) =>
    open(
      <VerificationDrawer
        s={s}
        status={status}
        onClose={close}
        onSave={(note) =>
          run(async () => {
            const r = await post<{ management: SupplierManagementView }>(`/suppliers/${s.code}/verification`, { status, note: note || undefined });
            onSupplierChanged();
            return r;
          })
        }
      />,
    );
  return (
    <>
      <div className={`flex flex-wrap items-start gap-3 rounded-lg p-4 ring-1 ${v.status === 'VERIFIED' ? 'bg-emerald-50 ring-emerald-200' : v.status === 'SUSPENDED' ? 'bg-rhodo-50 ring-rhodo-200' : 'bg-marigold-50 ring-marigold-200'}`}>
        {v.status === 'VERIFIED' ? <BadgeCheck className="mt-0.5 h-5 w-5 text-emerald-600" /> : v.status === 'SUSPENDED' ? <Ban className="mt-0.5 h-5 w-5 text-rhodo-600" /> : <ShieldAlert className="mt-0.5 h-5 w-5 text-marigold-700" />}
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold text-ink">{SUPPLIER_VERIFICATION_LABELS[v.status]}</p>
          <p className="text-ink-soft">
            {v.status === 'PENDING'
              ? s.mode === 'production'
                ? 'Live bookings can’t be switched on until the supplier is verified.'
                : 'Check the registration and tax documents, then mark the supplier verified. Needed before live bookings.'
              : v.status === 'SUSPENDED'
                ? 'The supplier is switched off and can’t be switched on until the suspension is lifted.'
                : 'Registration and tax details checked.'}
            {v.at && (
              <>
                {' '}
                {v.byName ?? 'Staff'} · {dt(v.at)}
              </>
            )}
          </p>
          {v.note && <p className="mt-1 text-ink">“{v.note}”</p>}
        </div>
        {manage && (
          <div className="flex flex-wrap gap-2">
            {v.status !== 'VERIFIED' && (
              <Btn size="sm" variant={v.status === 'SUSPENDED' ? 'secondary' : 'primary'} onClick={() => verify('VERIFIED')}>
                <BadgeCheck className="h-4 w-4" /> {v.status === 'SUSPENDED' ? 'Lift and verify' : 'Mark verified'}
              </Btn>
            )}
            {v.status === 'SUSPENDED' && (
              <Btn size="sm" variant="ghost" onClick={() => verify('PENDING')}>
                Lift suspension
              </Btn>
            )}
            {v.status !== 'SUSPENDED' && (
              <Btn size="sm" variant="danger" onClick={() => verify('SUSPENDED')}>
                <Ban className="h-4 w-4" /> Suspend
              </Btn>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Registration" actions={manage && <LinkBtn onClick={() => open(<ProfileDrawer m={m} s={s} onClose={close} run={run} />)}><Pencil className="h-3.5 w-3.5" /> Edit</LinkBtn>}>
          <KV
            items={[
              ['Legal name', p.legalName ?? <span className="text-ink-faint">Not set</span>],
              ['Trading as', p.tradeName ?? '—'],
              ['Registration no.', p.registrationNumber ?? <span className="text-ink-faint">Not set</span>],
              ['PAN / VAT', p.taxNumber ?? <span className="text-ink-faint">Not set</span>],
              ['Country', p.country],
              ['Website', p.website ? <a href={p.website} target="_blank" rel="noreferrer noopener" className="break-all text-brand-700 underline">{p.website.replace(/^https:\/\//, '')}</a> : '—'],
              ['Address', p.address ?? '—'],
              ['Last edited', p.updatedAt ? `${p.updatedByName ?? 'Staff'} · ${dt(p.updatedAt)}` : '—'],
            ]}
          />
          {p.notes && <p className="mt-3 whitespace-pre-line rounded-lg bg-mist px-3 py-2 text-sm text-ink">{p.notes}</p>}
        </Section>

        <Section title={`Contacts · ${m.contacts.length}`} actions={manage && <LinkBtn onClick={() => open(<ContactDrawer s={s} onClose={close} run={run} />)}><Plus className="h-3.5 w-3.5" /> Add contact</LinkBtn>}>
          {m.contacts.length === 0 ? (
            <p className="rounded-lg px-3 py-2 text-sm text-ink-soft ring-1 ring-line">No contacts yet. Add who to call for reservations, settlement and API problems.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg ring-1 ring-line">
              {m.contacts.map((c) => (
                <li key={c.id} className="flex flex-wrap items-start gap-2 px-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
                      {c.name}
                      {c.isPrimary && (
                        <Tag tone="brand">
                          <Star className="mr-0.5 h-3 w-3" /> Primary
                        </Tag>
                      )}
                    </p>
                    <p className="text-xs text-ink-soft">{SUPPLIER_CONTACT_ROLE_LABELS[c.role]}</p>
                    <p className="mt-0.5 break-all text-xs text-ink">
                      {c.email && <a href={`mailto:${c.email}`} className="text-brand-700">{c.email}</a>}
                      {c.email && c.phone && ' · '}
                      {c.phone && <a href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}>{c.phone}</a>}
                    </p>
                  </div>
                  {manage && (
                    <div className="flex gap-1">
                      <button aria-label={`Edit ${c.name}`} onClick={() => open(<ContactDrawer s={s} c={c} onClose={close} run={run} />)} className="rounded p-1.5 text-ink-soft hover:bg-mist">
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        aria-label={`Remove ${c.name}`}
                        onClick={() => window.confirm(`Remove ${c.name} from ${s.name}'s contacts?`) && quick(() => api('DELETE', `/suppliers/${s.code}/contacts/${c.id}`))}
                        className="rounded p-1.5 text-ink-soft hover:bg-rhodo-50 hover:text-rhodo-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}

function FormDrawer({ title, onClose, onSave, saveLabel = 'Save', danger, children }: { title: string; onClose: () => void; onSave: () => Promise<void>; saveLabel?: string; danger?: boolean; children: ReactNode }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onSave();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant={danger ? 'danger' : 'primary'} onClick={save} loading={busy}>
            {saveLabel}
          </Btn>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorNote msg={err} />
        {children}
      </div>
    </Drawer>
  );
}

function VerificationDrawer({ s, status, onClose, onSave }: { s: SupplierView; status: SupplierVerificationStatus; onClose: () => void; onSave: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const copy = {
    VERIFIED: { title: `Verify ${s.name}`, save: 'Mark verified', help: 'Confirm you’ve checked the company registration and PAN/VAT certificate. The legal name and a registration or PAN/VAT number must be filled in first.' },
    SUSPENDED: { title: `Suspend ${s.name}`, save: 'Suspend and switch off', help: 'Suspending switches the supplier off straight away: no searches or new bookings. Existing bookings are not touched. Say why — it’s kept in the audit log.' },
    PENDING: { title: `Lift ${s.name}'s suspension`, save: 'Lift suspension', help: 'The supplier goes back to “not verified” and stays switched off until someone switches it on.' },
  }[status];
  return (
    <FormDrawer title={copy.title} saveLabel={copy.save} danger={status === 'SUSPENDED'} onClose={onClose} onSave={() => onSave(note.trim())}>
      <p className="text-sm text-ink-soft">{copy.help}</p>
      <label className="block">
        {label(status === 'SUSPENDED' ? 'Reason' : 'Note (optional)')}
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} maxLength={1000} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" placeholder={status === 'VERIFIED' ? 'e.g. Registration certificate and PAN checked, on file' : ''} />
      </label>
    </FormDrawer>
  );
}

function ProfileDrawer({ m, s, onClose, run }: { m: SupplierManagementView; s: SupplierView; onClose: () => void; run: Run }) {
  const p = m.profile;
  const [v, setV] = useState({ legalName: p.legalName ?? '', tradeName: p.tradeName ?? '', registrationNumber: p.registrationNumber ?? '', taxNumber: p.taxNumber ?? '', country: p.country, address: p.address ?? '', website: p.website ?? '', notes: p.notes ?? '' });
  const field = (k: keyof typeof v, text: string, extra: Record<string, unknown> = {}) => (
    <label className="block">
      {label(text)}
      <input value={v[k]} onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))} className={inputCls} {...extra} />
    </label>
  );
  return (
    <FormDrawer title={`${s.name} registration`} onClose={onClose} onSave={() => run(() => api('PATCH', `/suppliers/${s.code}/profile`, v))}>
      {p.verification.status === 'VERIFIED' && <p className="rounded-lg bg-marigold-50 px-3 py-2 text-xs text-marigold-700">This supplier is verified. If the legal details change, check the new documents.</p>}
      {field('legalName', 'Legal name', { maxLength: 200 })}
      {field('tradeName', 'Trading as', { maxLength: 200 })}
      <div className="grid gap-4 sm:grid-cols-2">
        {field('registrationNumber', 'Company registration no.', { maxLength: 60 })}
        {field('taxNumber', 'PAN / VAT (9 digits)', { inputMode: 'numeric', maxLength: 9 })}
      </div>
      <div className="grid gap-4 sm:grid-cols-[100px_1fr]">
        {field('country', 'Country', { maxLength: 2 })}
        {field('website', 'Website', { placeholder: 'https://', maxLength: 200 })}
      </div>
      <label className="block">
        {label('Address')}
        <textarea value={v.address} onChange={(e) => setV((x) => ({ ...x, address: e.target.value }))} rows={2} maxLength={500} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
      </label>
      <label className="block">
        {label('Internal notes')}
        <textarea value={v.notes} onChange={(e) => setV((x) => ({ ...x, notes: e.target.value }))} rows={3} maxLength={2000} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
      </label>
    </FormDrawer>
  );
}

function ContactDrawer({ s, c, onClose, run }: { s: SupplierView; c?: SupplierContact; onClose: () => void; run: Run }) {
  const [v, setV] = useState({ name: c?.name ?? '', role: c?.role ?? 'ACCOUNT_MANAGER', email: c?.email ?? '', phone: c?.phone ?? '', isPrimary: c?.isPrimary ?? false });
  const save = () => run(() => (c ? api('PATCH', `/suppliers/${s.code}/contacts/${c.id}`, v) : post(`/suppliers/${s.code}/contacts`, v)));
  return (
    <FormDrawer title={c ? `Edit ${c.name}` : `New contact at ${s.name}`} onClose={onClose} onSave={save}>
      <label className="block">
        {label('Name')}
        <input value={v.name} onChange={(e) => setV((x) => ({ ...x, name: e.target.value }))} maxLength={120} className={inputCls} />
      </label>
      <label className="block">
        {label('Role')}
        <select value={v.role} onChange={(e) => setV((x) => ({ ...x, role: e.target.value as SupplierContact['role'] }))} className={inputCls}>
          {SUPPLIER_CONTACT_ROLES.map((r) => (
            <option key={r} value={r}>
              {SUPPLIER_CONTACT_ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          {label('Email')}
          <input type="email" value={v.email} onChange={(e) => setV((x) => ({ ...x, email: e.target.value }))} className={inputCls} />
        </label>
        <label className="block">
          {label('Phone')}
          <input type="tel" value={v.phone} onChange={(e) => setV((x) => ({ ...x, phone: e.target.value }))} className={inputCls} placeholder="+977" />
        </label>
      </div>
      <p className="text-xs text-ink-soft">An email or a phone number is needed.</p>
      <label className="flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" checked={v.isPrimary} onChange={(e) => setV((x) => ({ ...x, isPrimary: e.target.checked }))} />
        Primary contact (replaces the current one)
      </label>
    </FormDrawer>
  );
}

/* ------------------------------------------------------------------ agreements + settlement */

const agreementTerm = (a: Pick<SupplierAgreement, 'calc' | 'value' | 'capPerPax' | 'paxType'>) =>
  `${a.calc === 'PERCENT' ? `${a.value}% of base fare` : `${npr(a.value)} per passenger`}${a.capPerPax != null ? `, up to ${npr(a.capPerPax)}` : ''}${a.paxType ? ` · ${a.paxType.toLowerCase()} only` : ''}`;

function CommercialSection({ m, s, manage, open, close, run, quick }: SectionProps) {
  const st = m.settlement;
  const t = st.terms;
  const mismatches = m.agreements.flatMap((a) => a.mismatches.map((x) => ({ ...x, ref: a.reference })));
  return (
    <>
      <Section title="Commission agreements" actions={manage && <LinkBtn onClick={() => open(<AgreementDrawer s={s} onClose={close} run={run} />)}><Plus className="h-3.5 w-3.5" /> Record agreement</LinkBtn>}>
        {mismatches.length > 0 && (
          <div className="mb-3 space-y-1 rounded-lg bg-marigold-50 px-3 py-2 text-sm text-marigold-700 ring-1 ring-marigold-200">
            {mismatches.map((x) => (
              <p key={`${x.ref}-${x.ruleId}`} className="flex gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Pricing rule <b>{x.ruleName}</b> {x.message} ({x.ref}). Check the rule in Pricing.
                </span>
              </p>
            ))}
          </div>
        )}
        {m.agreements.length === 0 ? (
          <p className="rounded-lg px-3 py-2 text-sm text-ink-soft ring-1 ring-line">No agreements recorded. Record the commission the supplier signed up to so pricing rules can be checked against it.</p>
        ) : (
          <div className="rounded-lg ring-1 ring-line">
            <DataTable
              rows={m.agreements}
              rowKey={(a) => a.id}
              cardTitle={(a) => a.reference}
              columns={[
                { key: 'ref', label: 'Reference', render: (a) => <span className="font-semibold text-ink">{a.reference}</span>, hideOnCard: true },
                { key: 'term', label: 'Commission', render: (a) => agreementTerm(a) },
                { key: 'valid', label: 'Valid', render: (a) => `${d(a.validFrom)} – ${a.validTo ? d(a.validTo) : 'open-ended'}` },
                { key: 'state', label: 'State', render: (a) => <Tag tone={a.state === 'ACTIVE' ? (a.mismatches.length ? 'warning' : 'success') : a.state === 'UPCOMING' ? 'info' : 'neutral'}>{a.state === 'ACTIVE' ? 'Active' : a.state === 'UPCOMING' ? 'Starts later' : 'Ended'}</Tag> },
                {
                  key: 'act',
                  label: '',
                  render: (a) =>
                    manage && a.state !== 'ENDED' ? (
                      <button
                        onClick={() => {
                          const end = a.state === 'UPCOMING' ? a.validFrom : todayIso();
                          if (window.confirm(`End ${a.reference} on ${d(end)}?`)) quick(() => api('PATCH', `/suppliers/${s.code}/agreements/${a.id}`, { validTo: end }));
                        }}
                        className="text-xs font-bold text-rhodo-600"
                      >
                        End
                      </button>
                    ) : null,
                },
              ]}
            />
          </div>
        )}
        <p className="mt-3 text-xs text-ink-soft">
          Pricing passes commission on through <b>Supplier commission</b> rules. Active rules for {s.name}:{' '}
          {m.commissionRules.length === 0 ? 'none.' : m.commissionRules.map((r) => `${r.name} (${agreementTerm({ calc: r.calc, value: r.value, capPerPax: r.maxAmount, paxType: r.paxType as never })})`).join('; ')}
        </p>
      </Section>

      <Section title="Settlement" actions={manage && <LinkBtn onClick={() => open(<SettlementDrawer m={m} s={s} onClose={close} run={run} />)}><Pencil className="h-3.5 w-3.5" /> Edit terms</LinkBtn>}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Metric label="We owe now" value={npr(st.payable)} hint="Supplier payable in the ledger" tone={st.creditUsed != null && st.creditUsed >= 0.9 ? 'danger' : undefined} />
          <Metric label="Issued · 30 days" value={npr(st.issued30d)} hint="Net fares on tickets issued" />
          <Metric
            label="Credit used"
            value={st.creditUsed == null ? '—' : `${Math.round(st.creditUsed * 100)}%`}
            hint={t.model === 'CREDIT' ? (t.creditLimit ? `of ${npr(t.creditLimit)}` : 'No limit set') : 'Only for credit terms'}
            tone={st.creditUsed != null && st.creditUsed >= 0.9 ? 'danger' : st.creditUsed != null && st.creditUsed >= 0.75 ? 'warning' : undefined}
          />
        </div>
        <div className="mt-4">
          <KV
            items={[
              ['Model', t.model ? SETTLEMENT_MODEL_LABELS[t.model] : <span className="text-ink-faint">Not set</span>],
              ['Cycle', t.cycle ? SETTLEMENT_CYCLE_LABELS[t.cycle] : '—'],
              ['Pay within', t.paymentTermsDays == null ? '—' : t.paymentTermsDays === 0 ? 'When the cycle ends' : `${t.paymentTermsDays} days of the cycle ending`],
              ['Credit limit', t.creditLimit != null ? npr(t.creditLimit) : '—'],
              ['Paid in', t.currency === 'NPR' ? 'Nepali rupees' : `${t.currency} (${FX_CURRENCY_NAMES[t.currency as FxCurrency] ?? t.currency}), converted at Finance’s exchange rate`],
            ]}
          />
          {t.notes && <p className="mt-3 whitespace-pre-line rounded-lg bg-mist px-3 py-2 text-sm text-ink">{t.notes}</p>}
        </div>
      </Section>
    </>
  );
}

function Metric({ label: l, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: 'warning' | 'danger' }) {
  return (
    <div className={`rounded-lg p-3 ring-1 ${tone === 'danger' ? 'bg-rhodo-50 ring-rhodo-200' : tone === 'warning' ? 'bg-marigold-50 ring-marigold-200' : 'ring-line'}`}>
      <p className="text-xs font-semibold text-ink-soft">{l}</p>
      <p className="mt-0.5 text-lg font-extrabold text-ink">{value}</p>
      {hint && <p className="text-xs text-ink-faint">{hint}</p>}
    </div>
  );
}

function AgreementDrawer({ s, onClose, run }: { s: SupplierView; onClose: () => void; run: Run }) {
  const [v, setV] = useState({ reference: '', calc: 'PERCENT' as 'PERCENT' | 'FIXED', value: '', capPerPax: '', paxType: '', validFrom: todayIso(), validTo: '', notes: '' });
  const num = (x: string) => (x.trim() === '' ? null : Number(x));
  const save = () =>
    run(() =>
      post(`/suppliers/${s.code}/agreements`, {
        reference: v.reference,
        calc: v.calc,
        value: num(v.value) ?? 0,
        capPerPax: v.calc === 'PERCENT' ? num(v.capPerPax) : null,
        paxType: v.paxType || null,
        validFrom: v.validFrom,
        validTo: v.validTo || null,
        notes: v.notes || null,
      }),
    );
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <FormDrawer title={`Commission agreement · ${s.name}`} onClose={onClose} onSave={save} saveLabel="Record">
      <p className="text-sm text-ink-soft">What the supplier pays us, as signed. It doesn’t change prices: pricing rules do that, and they’re checked against this.</p>
      <label className="block">
        {label('Contract reference')}
        <input value={v.reference} onChange={set('reference')} maxLength={60} className={inputCls} placeholder="e.g. BA-2026-07" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          {label('Type')}
          <select value={v.calc} onChange={set('calc')} className={inputCls}>
            <option value="PERCENT">Percent of base fare</option>
            <option value="FIXED">Fixed per passenger</option>
          </select>
        </label>
        <label className="block">
          {label(v.calc === 'PERCENT' ? 'Percent' : 'Amount (NPR)')}
          <input type="number" min={0} step="0.01" value={v.value} onChange={set('value')} className={inputCls} />
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {v.calc === 'PERCENT' && (
          <label className="block">
            {label('Cap per passenger (NPR, optional)')}
            <input type="number" min={0} value={v.capPerPax} onChange={set('capPerPax')} className={inputCls} />
          </label>
        )}
        <label className="block">
          {label('Passengers')}
          <select value={v.paxType} onChange={set('paxType')} className={inputCls}>
            <option value="">All</option>
            <option value="ADULT">Adults only</option>
            <option value="CHILD">Children only</option>
          </select>
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          {label('Valid from')}
          <input type="date" value={v.validFrom} onChange={set('validFrom')} className={inputCls} />
        </label>
        <label className="block">
          {label('Valid to (optional)')}
          <input type="date" value={v.validTo} onChange={set('validTo')} className={inputCls} />
        </label>
      </div>
      <label className="block">
        {label('Notes')}
        <textarea value={v.notes} onChange={set('notes')} rows={3} maxLength={2000} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
      </label>
    </FormDrawer>
  );
}

function SettlementDrawer({ m, s, onClose, run }: { m: SupplierManagementView; s: SupplierView; onClose: () => void; run: Run }) {
  const t = m.settlement.terms;
  const [v, setV] = useState({ model: t.model ?? '', cycle: t.cycle ?? '', paymentTermsDays: t.paymentTermsDays?.toString() ?? '', creditLimit: t.creditLimit?.toString() ?? '', notes: t.notes ?? '', currency: t.currency });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const num = (x: string) => (x.trim() === '' ? null : Number(x));
  const save = () =>
    run(() =>
      api('PATCH', `/suppliers/${s.code}/settlement`, {
        model: v.model || null,
        cycle: v.cycle || null,
        paymentTermsDays: num(v.paymentTermsDays),
        creditLimit: v.model === 'CREDIT' ? num(v.creditLimit) : null,
        notes: v.notes,
        ...(v.currency !== t.currency ? { currency: v.currency } : {}),
      }),
    );
  return (
    <FormDrawer title={`Settlement terms · ${s.name}`} onClose={onClose} onSave={save}>
      <label className="block">
        {label('Model')}
        <select value={v.model} onChange={set('model')} className={inputCls}>
          <option value="">Not set</option>
          {SETTLEMENT_MODELS.map((x) => (
            <option key={x} value={x}>
              {SETTLEMENT_MODEL_LABELS[x]}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          {label('Cycle')}
          <select value={v.cycle} onChange={set('cycle')} className={inputCls}>
            <option value="">Not set</option>
            {SETTLEMENT_CYCLES.map((x) => (
              <option key={x} value={x}>
                {SETTLEMENT_CYCLE_LABELS[x]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          {label('Pay within (days)')}
          <input type="number" min={0} max={120} value={v.paymentTermsDays} onChange={set('paymentTermsDays')} className={inputCls} />
        </label>
      </div>
      <label className="block">
        {label('Paid in')}
        <select value={v.currency} onChange={set('currency')} className={inputCls} aria-describedby="settlement-currency-help">
          <option value="NPR">NPR — Nepali rupee</option>
          {FX_CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c} — {FX_CURRENCY_NAMES[c]}
            </option>
          ))}
        </select>
        <span id="settlement-currency-help" className="mt-1 block text-xs text-ink-soft">
          A foreign currency needs a current exchange rate before its prices can be sold. It can only change while nothing is owed either way.
        </span>
      </label>
      {v.model === 'CREDIT' && (
        <label className="block">
          {label('Credit limit (NPR)')}
          <input type="number" min={0} value={v.creditLimit} onChange={set('creditLimit')} className={inputCls} />
        </label>
      )}
      <label className="block">
        {label('Notes (bank, deposit top-ups, contact for statements)')}
        <textarea value={v.notes} onChange={set('notes')} rows={3} maxLength={2000} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
      </label>
      <p className="text-xs text-ink-soft">These are recorded terms. Payments to the supplier aren’t made from here.</p>
    </FormDrawer>
  );
}

/* ------------------------------------------------------------------ routes */

const routeName = (r: SupplierRoute) => (
  <span>
    <b className="text-ink">
      {r.origin} → {r.destination}
    </b>
    {(r.originName || r.destinationName) && (
      <span className="block text-xs text-ink-soft">
        {r.originName ?? r.origin} to {r.destinationName ?? r.destination}
      </span>
    )}
  </span>
);

function RoutesSection({ m, s, manage, open, close, run, quick }: SectionProps) {
  const a = m.availability;
  const rows = [...a.routes, ...a.otherPauses];
  const pause = (r?: SupplierRoute) => open(<PauseDrawer s={s} route={r} onClose={close} run={run} />);
  return (
    <Section title="Routes we sell" actions={manage && <LinkBtn onClick={() => pause()}><Pause className="h-3.5 w-3.5" /> Pause a route</LinkBtn>}>
      <p className="mb-3 text-sm text-ink-soft">
        {a.source === 'bookings'
          ? `${s.name}'s API doesn't list its routes, so these are the routes booked in the last 90 days${s.productType === 'BUS' ? ' or searched recently' : ''}. You can pause any route, listed or not.`
          : `Routes from ${s.name}'s own list.`}{' '}
        A paused route is hidden from search and can’t be booked; the reverse direction is separate.
      </p>
      {rows.length === 0 ? (
        <EmptyNote>No routes booked yet.</EmptyNote>
      ) : (
        <div className="rounded-lg ring-1 ring-line">
          <DataTable
            rows={rows}
            rowKey={(r) => `${r.origin}-${r.destination}`}
            cardTitle={(r) => `${r.origin} → ${r.destination}`}
            columns={[
              { key: 'route', label: 'Route', render: routeName, hideOnCard: true },
              { key: 'b', label: 'Bookings · 30 d', render: (r) => r.bookings30d.toLocaleString() },
              {
                key: 'st',
                label: 'Selling',
                render: (r) =>
                  r.pause ? (
                    <span className="text-xs">
                      <Tag tone="danger">Paused</Tag>
                      <span className="mt-1 block text-ink-soft">
                        “{r.pause.reason}” · {r.pause.byName}, {dt(r.pause.at)}
                      </span>
                    </span>
                  ) : (
                    <Tag tone="success">On sale</Tag>
                  ),
              },
              {
                key: 'act',
                label: '',
                render: (r) =>
                  !manage ? null : r.pause ? (
                    <Btn size="sm" variant="secondary" onClick={() => quick(() => api('DELETE', `/suppliers/${s.code}/route-pauses/${r.pause!.id}`))}>
                      <Play className="h-3.5 w-3.5" /> Resume
                    </Btn>
                  ) : (
                    <Btn size="sm" variant="ghost" onClick={() => pause(r)}>
                      <Pause className="h-3.5 w-3.5" /> Pause
                    </Btn>
                  ),
              },
            ]}
          />
        </div>
      )}
    </Section>
  );
}

function PauseDrawer({ s, route, onClose, run }: { s: SupplierView; route?: SupplierRoute; onClose: () => void; run: Run }) {
  const [v, setV] = useState({ origin: route?.origin ?? '', destination: route?.destination ?? '', reason: '' });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: k === 'reason' ? e.target.value : e.target.value.toUpperCase() }));
  return (
    <FormDrawer title={`Pause a route · ${s.name}`} saveLabel="Pause route" danger onClose={onClose} onSave={() => run(() => post(`/suppliers/${s.code}/route-pauses`, v))}>
      <p className="text-sm text-ink-soft">Customers won’t see {s.name} on this route until it’s resumed. Bookings already made aren’t affected.</p>
      <div className="grid grid-cols-2 gap-4">
        <label className="block">
          {label('From')}
          <input value={v.origin} onChange={set('origin')} maxLength={8} disabled={!!route} className={`${inputCls} font-mono uppercase disabled:bg-mist`} placeholder="KTM" />
        </label>
        <label className="block">
          {label('To')}
          <input value={v.destination} onChange={set('destination')} maxLength={8} disabled={!!route} className={`${inputCls} font-mono uppercase disabled:bg-mist`} placeholder={s.productType === 'BUS' ? 'PKR' : 'BWA'} />
        </label>
      </div>
      <label className="block">
        {label('Reason')}
        <textarea value={v.reason} onChange={set('reason')} rows={3} maxLength={500} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" placeholder="e.g. Supplier reports landslide on the highway; no departures this week" />
      </label>
    </FormDrawer>
  );
}
