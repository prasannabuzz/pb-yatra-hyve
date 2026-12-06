/**
 * Company accounts in Operations (7.7): creating one (a travel agency or a company, served directly by YatraHyve),
 * and on a company's page its employees, latest trips and monthly invoices, with an on-demand invoice for a month.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download } from 'lucide-react';
import { ACCOUNT_TYPE_LABEL, ACCOUNT_TYPES, TRIP_APPROVAL_LABEL, type AccountType, type CorporateInvoiceListItem, type TripApprovalStatus, type TripView } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { dt, get, npr, post } from '../api';
import { Btn, Drawer, EmptyNote, ErrorNote, KV, Loading, Panel, Tag } from '../ui';

const input = 'h-10 w-full rounded-lg border border-line-strong bg-white px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100';
const TRIP_TONE: Record<TripApprovalStatus, 'success' | 'warning' | 'info' | 'danger'> = { IN_POLICY: 'success', REASON_NEEDED: 'warning', PENDING: 'info', APPROVED: 'success', DECLINED: 'danger' };

/** Operations adds an agency or a company. It starts as an application (Pending) like any agency. */
export function NewAccountDrawer({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [f, setF] = useState({ accountType: 'CORPORATE' as AccountType, legalName: '', tradeName: '', email: '', phone: '', panVatNumber: '', city: '', contactName: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, v.trim()]));
      const r = await post<{ agency: { id: string } }>('/agencies', body);
      nav(`/agencies/${r.agency.id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Couldn’t create');
    } finally {
      setBusy(false);
    }
  };
  const field = (k: keyof typeof f, label: string, max: number, type = 'text') => (
    <label key={k} className="block text-sm font-semibold text-ink">
      {label}
      <input className={cx(input, 'mt-1')} type={type} value={f[k]} maxLength={max} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  return (
    <Drawer
      open
      onClose={onClose}
      title="New account"
      footer={
        <div className="flex justify-end gap-2">
          <Btn variant="secondary" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={save} loading={busy} disabled={!f.legalName.trim() || !f.email.trim()}>
            Create
          </Btn>
        </div>
      }
    >
      <div className="space-y-3">
        <fieldset>
          <legend className="text-sm font-semibold text-ink">Account type</legend>
          <div className="mt-1 flex gap-4">
            {ACCOUNT_TYPES.map((t) => (
              <label key={t} className="flex items-center gap-2 text-sm">
                <input type="radio" name="accountType" className="accent-brand-700" checked={f.accountType === t} onChange={() => setF({ ...f, accountType: t })} />
                {ACCOUNT_TYPE_LABEL[t]}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-ink-faint">
            {f.accountType === 'CORPORATE'
              ? 'A company booking its employees’ travel on credit, with travel policies, approvals and a monthly invoice. A travel agency can also add companies it manages, as its sub-accounts.'
              : 'A travel agency selling to its own customers.'}
          </p>
        </fieldset>
        {field('legalName', 'Registered name', 200)}
        {field('tradeName', 'Trading name (optional)', 200)}
        {field('email', 'Email', 254, 'email')}
        {field('phone', 'Phone (optional)', 20)}
        {field('panVatNumber', 'PAN/VAT number (optional)', 9)}
        {field('city', 'City (optional)', 80)}
        {field('contactName', 'Contact person (optional)', 120)}
        <p className="text-xs text-ink-soft">It starts as Pending: add its documents and first user, then approve it as for any agency. Set its credit limit on its wallet.</p>
        <ErrorNote msg={err} />
      </div>
    </Drawer>
  );
}

interface CorporateSummary {
  employees: number;
  invoices: CorporateInvoiceListItem[];
  trips: TripView[];
  previousPeriod: string;
}

export function CompanyPanel({ agencyId, manage }: { agencyId: string; manage: boolean }) {
  const [d, setD] = useState<CorporateSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [period, setPeriod] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(() => {
    get<CorporateSummary>(`/agencies/${agencyId}/corporate`)
      .then((x) => {
        setD(x);
        setPeriod((p) => p || x.previousPeriod);
      })
      .catch((e) => setErr(e.message));
  }, [agencyId]);
  useEffect(load, [load]);
  const issue = async () => {
    setBusy(true);
    setErr(null);
    setNote(null);
    try {
      const r = await post<{ created: boolean; invoice: { number: string } }>(`/agencies/${agencyId}/corporate/invoices`, { period });
      setNote(r.created ? `Issued ${r.invoice.number}; the company was emailed.` : `${r.invoice.number} was already issued for this month.`);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Couldn’t issue');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Company travel" subtitle="Employees, trips against the travel policy, and monthly invoices. The company books on its wallet’s credit.">
      {!d ? (
        err ? (
          <div className="p-4">
            <ErrorNote msg={err} />
          </div>
        ) : (
          <Loading />
        )
      ) : (
        <div className="space-y-4 p-4">
          <KV
            cols={3}
            items={[
              ['Active employees', d.employees],
              ['Trips waiting for approval', d.trips.filter((t) => t.status === 'PENDING' || t.status === 'REASON_NEEDED').length],
              ['Monthly invoices', d.invoices.length],
            ]}
          />
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-ink-faint">Latest trips</h3>
            {!d.trips.length ? (
              <EmptyNote>No trips yet.</EmptyNote>
            ) : (
              <ul className="mt-1 divide-y divide-line text-sm">
                {d.trips.slice(0, 8).map((t) => (
                  <li key={t.bookingId} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span className="font-mono text-xs">{t.reference}</span>
                    <Tag tone={TRIP_TONE[t.status]}>{TRIP_APPROVAL_LABEL[t.status]}</Tag>
                    <span className="text-ink-soft">{t.employees.map((e) => e.name).join(', ')}</span>
                    <span className="ml-auto text-xs text-ink-faint">
                      {npr(t.totalAmount)} · {dt(t.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-ink-faint">Monthly invoices</h3>
            {!d.invoices.length ? (
              <EmptyNote>None yet. The scheduler issues last month’s early each month.</EmptyNote>
            ) : (
              <ul className="mt-1 divide-y divide-line text-sm">
                {d.invoices.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 py-1.5">
                    <span className="font-mono text-xs font-semibold">{i.number}</span>
                    <span>{i.period}</span>
                    <span className="font-semibold">{npr(i.total)}</span>
                    <span className="text-xs text-ink-faint">due {i.dueDate}</span>
                    <span className="ml-auto flex gap-2">
                      {(['pdf', 'csv'] as const).map((f) => (
                        <a key={f} href={`/api/admin/agencies/${agencyId}/corporate/invoices/${i.id}/${f}`} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">
                          <Download className="h-3.5 w-3.5" aria-hidden /> {f.toUpperCase()}
                        </a>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {manage && (
            <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
              <label className="text-sm font-semibold text-ink">
                Issue the invoice for
                <input className={cx(input, 'mt-1 w-40')} type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
              </label>
              <Btn variant="secondary" loading={busy} disabled={!period} onClick={() => void issue()}>
                Issue now
              </Btn>
            </div>
          )}
          {note && <p className="text-sm text-emerald-700">{note}</p>}
          <ErrorNote msg={err} />
        </div>
      )}
    </Panel>
  );
}
