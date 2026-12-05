import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, Download, Landmark, Plus, RefreshCw, Scale, ShieldAlert, SlidersHorizontal, Wallet } from 'lucide-react';
import {
  JOURNAL_KIND_LABELS,
  JOURNAL_KINDS,
  LEDGER_ACCOUNT_INFO,
  LEDGER_ACCOUNT_TYPES,
  TOPUP_METHOD_LABELS,
  TOPUP_METHODS,
  type JournalKind,
  type JournalView,
  type LedgerAccountType,
  type LedgerAccountView,
  type LedgerCheckView,
  type TopupMethod,
  type TopupStatus,
  type TopupView,
  type WalletStatement,
  type WalletSummary,
} from '@yatrahyve/shared';
import { ApiError, d, dt, get, isDemo, npr, post } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, KV, Loading, PageHeader, Pagination, Panel, SelectSm, StatCard, Status, Tabs, Tag, cx } from '../ui';

const input = 'h-10 w-full rounded-lg border border-line-strong px-3 text-sm';
/** Today's date in Nepal (UTC+05:45), as YYYY-MM-DD. */
const nepalToday = (offsetDays = 0) => new Date(Date.now() + 5.75 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10);
const signed = (n: number) => (n > 0 ? `+${npr(n)}` : npr(n));
const amountCls = (n: number) => (n < 0 ? 'text-rhodo-700' : n > 0 ? 'text-emerald-700' : 'text-ink');

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-sm font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-soft">{hint}</span>}
    </label>
  );
}

function Notice({ msg }: { msg: string | null }) {
  return msg ? <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{msg}</div> : null;
}

// ================================================================ ledger

function CheckBanner({ check, onRun, running }: { check: LedgerCheckView | undefined; onRun: () => void; running: boolean }) {
  const ok = check?.ok;
  return (
    <div className={cx('flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between', !check ? 'border-line bg-white' : ok ? 'border-emerald-200 bg-emerald-50' : 'border-rhodo-200 bg-rhodo-50')}>
      <div className="flex items-start gap-3 text-sm">
        {!check ? <Scale className="mt-0.5 h-5 w-5 shrink-0 text-ink-faint" /> : ok ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rhodo-600" />}
        <div>
          <p className={cx('font-semibold', !check ? 'text-ink' : ok ? 'text-emerald-900' : 'text-rhodo-800')}>
            {!check ? 'The ledger has not been checked yet' : ok ? 'Ledger balanced' : 'Ledger check failed'}
          </p>
          <p className="text-ink-soft">
            {check
              ? `${dt(check.ranAt)} · ${check.accountsChecked} accounts${check.posted ? ` · ${check.posted} missing booking journal${check.posted === 1 ? '' : 's'} posted` : ''}${!ok ? ` · ${check.mismatches.length} balance mismatch${check.mismatches.length === 1 ? '' : 'es'}, ${check.unbalancedJournals} unbalanced journal${check.unbalancedJournals === 1 ? '' : 's'}` : ''}`
              : 'The check runs every hour. It posts any booking journals that are missing, then confirms every balance matches its entries.'}
          </p>
          {check && !ok && check.mismatches.length > 0 && (
            <ul className="mt-1 font-mono text-xs text-rhodo-800">
              {check.mismatches.slice(0, 5).map((m) => (
                <li key={m.code}>
                  {m.code}: cached {m.cached}, entries {m.computed}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <Btn variant="secondary" size="sm" onClick={onRun} loading={running} className="shrink-0">
        <RefreshCw className="h-4 w-4" /> Run check now
      </Btn>
    </div>
  );
}

function TrialBalance({ accounts }: { accounts: LedgerAccountView[] }) {
  const groups = LEDGER_ACCOUNT_TYPES.map((t) => ({ type: t, rows: accounts.filter((a) => a.type === t) })).filter((g) => g.rows.length);
  const debitTotal = accounts.reduce((s, a) => s + (a.normal === 'DEBIT' ? a.balance : -a.balance), 0);
  return (
    <div className="divide-y divide-line">
      {groups.map((g) => {
        const sum = g.rows.reduce((s, a) => s + a.balance, 0);
        const info = LEDGER_ACCOUNT_INFO[g.type as LedgerAccountType];
        return (
          <details key={g.type} className="group px-4 py-3" open={g.rows.length <= 3}>
            <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">
                  {info.label} {g.rows.length > 1 && <span className="font-normal text-ink-faint">({g.rows.length})</span>}
                </span>
                <span className="block text-xs text-ink-soft">{info.help}</span>
              </span>
              <span className={cx('shrink-0 font-mono text-sm font-semibold tabular-nums', sum < 0 ? 'text-rhodo-700' : 'text-ink')}>{npr(sum)}</span>
            </summary>
            {g.rows.length > 1 && (
              <ul className="mt-2 space-y-1 border-l-2 border-line pl-3">
                {g.rows.map((a) => (
                  <li key={a.id} className="flex justify-between gap-3 text-xs">
                    <span className="min-w-0 truncate text-ink-soft">{a.agencyId ? <Link className="hover:underline" to={`/wallets/${a.agencyId}`}>{a.name}</Link> : a.name}</span>
                    <span className="shrink-0 font-mono tabular-nums">{npr(a.balance)}</span>
                  </li>
                ))}
              </ul>
            )}
          </details>
        );
      })}
      <div className="flex justify-between px-4 py-3 text-xs text-ink-soft">
        <span>Debits − credits across all accounts</span>
        <span className={cx('font-mono font-semibold', Math.round(debitTotal * 100) === 0 ? 'text-emerald-700' : 'text-rhodo-700')}>{npr(Math.round(debitTotal * 100) / 100)}</span>
      </div>
    </div>
  );
}

export function JournalDrawer({ journal, onClose }: { journal: JournalView | null; onClose: () => void }) {
  if (!journal) return null;
  return (
    <Drawer open onClose={onClose} title={<span className="font-mono">{journal.reference}</span>}>
      <div className="space-y-5">
        <div>
          <Tag tone="brand">{JOURNAL_KIND_LABELS[journal.kind]}</Tag>
          <p className="mt-2 text-sm text-ink">{journal.description}</p>
        </div>
        <KV
          items={[
            ['Posted', dt(journal.createdAt)],
            ['Amount', npr(journal.amount)],
            ['Booking', journal.bookingReference ? <Link className="font-mono text-brand-700 hover:underline" to={`/bookings/${journal.bookingReference}`}>{journal.bookingReference}</Link> : '—'],
            ['Agency', journal.agency ? <Link className="text-brand-700 hover:underline" to={`/wallets/${journal.agency.id}`}>{journal.agency.code} · {journal.agency.name}</Link> : '—'],
            ['By', journal.actorType === 'system' ? 'System' : (journal.actorName ?? journal.actorType)],
            ['Approved by', journal.approvedByName ?? '—'],
          ]}
        />
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">
              <th className="py-2">Account</th>
              <th className="py-2 text-right">Debit</th>
              <th className="py-2 text-right">Credit</th>
            </tr>
          </thead>
          <tbody>
            {journal.entries.map((e, i) => (
              <tr key={i} className="border-b border-line/60 align-top">
                <td className="py-2 pr-2">
                  <span className="block text-ink">{e.accountName}</span>
                  {e.memo && <span className="block text-xs text-ink-soft">{e.memo}</span>}
                </td>
                <td className="py-2 text-right font-mono tabular-nums">{e.amount > 0 ? npr(e.amount) : ''}</td>
                <td className="py-2 text-right font-mono tabular-nums">{e.amount < 0 ? npr(-e.amount) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-ink-soft">Journals are permanent. A mistake is corrected with a new, approved adjustment, never by editing.</p>
      </div>
    </Drawer>
  );
}

export function JournalList({ journals, onOpen }: { journals: JournalView[]; onOpen: (j: JournalView) => void }) {
  return (
    <DataTable
      rows={journals}
      rowKey={(j) => j.id}
      onRowClick={onOpen}
      cardTitle={(j) => <span className="font-mono">{j.reference}</span>}
      empty={<EmptyNote>No journals yet</EmptyNote>}
      columns={[
        { key: 'date', label: 'Posted', render: (j) => <span className="whitespace-nowrap text-ink-soft">{dt(j.createdAt)}</span> },
        { key: 'ref', label: 'Journal', render: (j) => <span className="font-mono text-xs">{j.reference}</span>, hideOnCard: true },
        { key: 'kind', label: 'Type', render: (j) => <Tag tone="neutral">{JOURNAL_KIND_LABELS[j.kind]}</Tag> },
        {
          key: 'desc',
          label: 'Description',
          render: (j) => (
            <span className="block max-w-md truncate" title={j.description}>
              {j.description}
            </span>
          ),
        },
        { key: 'amount', label: 'Amount', className: 'text-right', render: (j) => <span className="font-mono tabular-nums">{npr(j.amount)}</span> },
      ]}
    />
  );
}

export function LedgerPage() {
  const [data, setData] = useState<{ accounts: LedgerAccountView[]; checks: LedgerCheckView[] } | null>(null);
  const [journals, setJournals] = useState<{ total: number; journals: JournalView[] } | null>(null);
  const [kind, setKind] = useState<JournalKind | ''>('');
  const [booking, setBooking] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<JournalView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const loadAccounts = useCallback(() => {
    get('/finance/accounts').then(setData).catch((e) => setErr(e.message));
  }, []);
  const loadJournals = useCallback(() => {
    const q = new URLSearchParams({ page: String(page), pageSize: '25' });
    if (kind) q.set('kind', kind);
    if (booking.trim()) q.set('booking', booking.trim().toUpperCase());
    get(`/finance/journals?${q}`).then(setJournals).catch((e) => setErr(e.message));
  }, [kind, booking, page]);
  useEffect(loadAccounts, [loadAccounts]);
  useEffect(loadJournals, [loadJournals]);

  const run = async () => {
    setRunning(true);
    setErr(null);
    try {
      const r = await post<{ check: LedgerCheckView }>('/finance/checks');
      setData((d0) => (d0 ? { ...d0, checks: [r.check] } : d0));
      loadAccounts();
      loadJournals();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Ledger" subtitle="Double-entry record of every money movement: customer payments, tickets, refunds and agency wallets. Entries can't be edited or deleted." />
      <ErrorNote msg={err} />
      {data && <CheckBanner check={data.checks[0]} onRun={run} running={running} />}
      <div className="grid gap-5 xl:grid-cols-[380px_1fr]">
        <Panel title="Balances" subtitle="Each account in its normal direction" flush>
          {data ? data.accounts.length ? <TrialBalance accounts={data.accounts} /> : <EmptyNote>Nothing posted yet</EmptyNote> : <Loading />}
        </Panel>
        <Panel
          title="Journals"
          flush
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <SelectSm
                label="Type"
                value={kind}
                onChange={(v) => {
                  setKind(v as JournalKind | '');
                  setPage(1);
                }}
              >
                <option value="">All types</option>
                {JOURNAL_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {JOURNAL_KIND_LABELS[k]}
                  </option>
                ))}
              </SelectSm>
              <input
                aria-label="Booking reference"
                className="h-9 w-32 rounded-lg border border-line-strong px-2.5 font-mono text-sm uppercase"
                placeholder="Booking ref"
                maxLength={12}
                value={booking}
                onChange={(e) => {
                  setBooking(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          }
        >
          {journals ? (
            <>
              <JournalList journals={journals.journals} onOpen={setOpen} />
              <div className="px-4 pb-3">
                <Pagination page={page} pageSize={25} total={journals.total} onPage={setPage} />
              </div>
            </>
          ) : (
            <Loading />
          )}
        </Panel>
      </div>
      <JournalDrawer journal={open} onClose={() => setOpen(null)} />
    </div>
  );
}

// ================================================================ wallets

export function WalletsPage() {
  const nav = useNavigate();
  const [wallets, setWallets] = useState<WalletSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<{ wallets: WalletSummary[] }>('/finance/wallets')
      .then((r) => setWallets(r.wallets))
      .catch((e) => setErr(e.message));
  }, []);
  const totals = useMemo(() => {
    const w = wallets ?? [];
    return { held: w.reduce((s, x) => s + Math.max(x.balance, 0), 0), owed: w.reduce((s, x) => s + x.outstanding, 0), pending: w.reduce((s, x) => s + x.pendingTopups, 0) };
  }, [wallets]);

  return (
    <div className="space-y-5">
      <PageHeader title="Agency wallets" subtitle="Prepaid balances and credit lines for business agencies. Balances change only through ledger journals." />
      <ErrorNote msg={err} />
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Held for agencies" value={npr(totals.held)} icon={<Wallet className="h-5 w-5" />} />
        <StatCard label="Owed by agencies (credit used)" value={npr(totals.owed)} tone={totals.owed ? 'warning' : 'neutral'} icon={<ArrowUpRight className="h-5 w-5" />} />
        <StatCard label="Top-ups to verify" value={totals.pending} tone={totals.pending ? 'info' : 'neutral'} icon={<Landmark className="h-5 w-5" />} to="/topups" />
      </div>
      <Panel flush>
        {!wallets ? (
          <Loading />
        ) : (
          <DataTable
            rows={wallets}
            rowKey={(w) => w.agencyId}
            onRowClick={(w) => nav(`/wallets/${w.agencyId}`)}
            initialSort={{ key: 'agency', dir: 'asc' }}
            cardTitle={(w) => `${w.agencyCode} · ${w.agencyName}`}
            empty={<EmptyNote>No agencies yet</EmptyNote>}
            columns={[
              { key: 'agency', label: 'Agency', sort: (w) => w.agencyCode, hideOnCard: true, render: (w) => <span><span className="font-mono text-xs text-ink-faint">{w.agencyCode}</span> <span className="font-medium">{w.agencyName}</span></span> },
              { key: 'status', label: 'Status', render: (w) => <Status s={w.agencyStatus} /> },
              { key: 'balance', label: 'Balance', className: 'text-right', sort: (w) => w.balance, render: (w) => <span className={cx('font-mono tabular-nums', amountCls(w.balance))}>{npr(w.balance)}</span> },
              { key: 'limit', label: 'Credit limit', className: 'text-right', sort: (w) => w.creditLimit, render: (w) => <span className="font-mono tabular-nums">{npr(w.creditLimit)}</span> },
              { key: 'available', label: 'Available', className: 'text-right', sort: (w) => w.available, render: (w) => <span className="font-mono font-semibold tabular-nums">{npr(w.available)}</span> },
              { key: 'pending', label: 'Pending top-ups', className: 'text-right', sort: (w) => w.pendingTopups, render: (w) => (w.pendingTopups ? <Tag tone="info">{w.pendingTopups}</Tag> : <span className="text-ink-faint">—</span>) },
            ]}
          />
        )}
      </Panel>
    </div>
  );
}

async function downloadStatementCsv(agencyId: string, from: string, to: string, statement: WalletStatement | null) {
  const name = `statement-${statement?.agency.code ?? agencyId}-${from}-to-${to}.csv`;
  let text: string;
  if (isDemo()) {
    const rows = (statement?.lines ?? []).map((l) => [l.date.slice(0, 10), l.journalReference, JOURNAL_KIND_LABELS[l.kind], `"${l.description.replace(/"/g, '""')}"`, l.bookingReference ?? '', l.amount, l.balance].join(','));
    text = ['Date,Journal,Type,Description,Booking,Amount (NPR),Balance (NPR)', ...rows].join('\n');
  } else {
    const res = await fetch(`/api/admin/finance/wallets/${agencyId}/statement?format=csv&from=${from}&to=${to}`, { credentials: 'include', headers: { 'X-Requested-With': 'yatrahyve' } });
    if (!res.ok) throw new ApiError(res.status, 'ERROR', 'Could not download the statement');
    text = await res.text();
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

function StatementPanel({ agencyId }: { agencyId: string }) {
  const [from, setFrom] = useState(nepalToday(-29));
  const [to, setTo] = useState(nepalToday());
  const [s, setS] = useState<WalletStatement | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setErr(null);
    get<{ statement: WalletStatement }>(`/finance/wallets/${agencyId}/statement?from=${from}&to=${to}`)
      .then((r) => setS(r.statement))
      .catch((e) => setErr(e.message));
  }, [agencyId, from, to]);

  const csv = async () => {
    setBusy(true);
    try {
      await downloadStatementCsv(agencyId, from, to, s);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Statement"
      subtitle="Dates are Nepal time"
      flush
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" aria-label="From" className="h-9 rounded-lg border border-line-strong px-2 text-sm" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
          <span className="text-ink-faint">–</span>
          <input type="date" aria-label="To" className="h-9 rounded-lg border border-line-strong px-2 text-sm" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
          <Btn variant="secondary" size="sm" onClick={csv} loading={busy} disabled={!s}>
            <Download className="h-4 w-4" /> CSV
          </Btn>
        </div>
      }
    >
      <div className="px-4 pt-3">
        <ErrorNote msg={err} />
      </div>
      {!s ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 border-b border-line px-4 py-3 text-sm sm:grid-cols-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Opening</p>
              <p className="font-mono tabular-nums">{npr(s.openingBalance)}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Money in</p>
              <p className="font-mono tabular-nums text-emerald-700">{npr(s.totalIn)}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Money out</p>
              <p className="font-mono tabular-nums text-rhodo-700">{npr(s.totalOut)}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">Closing</p>
              <p className="font-mono font-semibold tabular-nums">{npr(s.closingBalance)}</p>
            </div>
          </div>
          <DataTable
            rows={s.lines}
            rowKey={(l) => l.journalReference}
            cardTitle={(l) => d(l.date)}
            empty={<EmptyNote>No movements in this period</EmptyNote>}
            columns={[
              { key: 'date', label: 'Date', hideOnCard: true, render: (l) => <span className="whitespace-nowrap text-ink-soft">{dt(l.date)}</span> },
              {
                key: 'desc',
                label: 'Description',
                render: (l) => (
                  <span>
                    <span className="block">{l.description}</span>
                    <span className="block text-xs text-ink-faint">
                      <span className="font-mono">{l.journalReference}</span>
                      {l.bookingReference && (
                        <>
                          {' · '}
                          <Link className="font-mono text-brand-700 hover:underline" to={`/bookings/${l.bookingReference}`}>
                            {l.bookingReference}
                          </Link>
                        </>
                      )}
                    </span>
                  </span>
                ),
              },
              { key: 'amount', label: 'Amount', className: 'text-right', render: (l) => <span className={cx('font-mono tabular-nums', amountCls(l.amount))}>{signed(l.amount)}</span> },
              { key: 'balance', label: 'Balance', className: 'text-right', render: (l) => <span className="font-mono tabular-nums">{npr(l.balance)}</span> },
            ]}
          />
        </>
      )}
    </Panel>
  );
}

function AdjustDrawer({ wallet, mode, onClose, onDone }: { wallet: WalletSummary; mode: 'adjust' | 'credit'; onClose: () => void; onDone: (msg: string) => void }) {
  const [direction, setDirection] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [amount, setAmount] = useState(mode === 'credit' ? String(wallet.creditLimit) : '');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = Number(amount);
  const valid = amount !== '' && Number.isFinite(n) && (mode === 'credit' ? n >= 0 : n > 0) && reason.trim().length >= 5;
  const after = mode === 'adjust' ? wallet.balance + (direction === 'CREDIT' ? n : -n) : wallet.balance;

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const url = mode === 'adjust' ? `/finance/wallets/${wallet.agencyId}/adjustments` : `/finance/wallets/${wallet.agencyId}/credit-limit`;
      const body = mode === 'adjust' ? { direction, amount: Math.round(n * 100) / 100, reason: reason.trim() } : { amount: Math.round(n * 100) / 100, reason: reason.trim() };
      const out = await post<{ status: string }>(url, body);
      onDone(out.status === 'PENDING_APPROVAL' ? 'Sent for approval. Another finance manager approves it in Approvals, then it takes effect.' : mode === 'adjust' ? 'Adjustment posted.' : 'Credit limit updated.');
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
      title={mode === 'adjust' ? `Adjust wallet: ${wallet.agencyCode}` : `Credit limit: ${wallet.agencyCode}`}
      footer={
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-ink-soft">A second person must approve this before it takes effect.</p>
          <div className="flex shrink-0 justify-end gap-2 whitespace-nowrap">
            <Btn variant="secondary" onClick={onClose}>
              Cancel
            </Btn>
            <Btn onClick={submit} loading={busy} disabled={!valid}>
              Request approval
            </Btn>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <ErrorNote msg={err} />
        <KV items={[['Agency', `${wallet.agencyCode} · ${wallet.agencyName}`], ['Balance', npr(wallet.balance)], ['Credit limit', npr(wallet.creditLimit)], ['Available', npr(wallet.available)]]} />
        {mode === 'adjust' && (
          <Field label="Direction">
            <div className="grid grid-cols-2 gap-2">
              {(['CREDIT', 'DEBIT'] as const).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setDirection(dir)}
                  className={cx('flex h-10 items-center justify-center gap-2 rounded-lg border text-sm font-semibold', direction === dir ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-soft')}
                >
                  {dir === 'CREDIT' ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
                  {dir === 'CREDIT' ? 'Add money' : 'Take money'}
                </button>
              ))}
            </div>
          </Field>
        )}
        <Field
          label={mode === 'adjust' ? 'Amount (NPR)' : 'New credit limit (NPR)'}
          hint={mode === 'adjust' ? (amount !== '' && Number.isFinite(n) ? `Balance after approval: ${npr(Math.round(after * 100) / 100)}` : undefined) : 'How far below zero the agency may go. 0 means prepaid only.'}
        >
          <input className={input} type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Reason" hint="At least 5 characters. Shown on the agency's statement and in the audit log.">
          <textarea className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {mode === 'adjust' && direction === 'DEBIT' && n > wallet.available && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">This takes the agency beyond its available balance. Approvers will see this.</p>}
      </div>
    </Drawer>
  );
}

interface WalletDetail {
  wallet: WalletSummary;
  creditLimits: { id: string; amount: number; reason: string; requestedByName: string | null; approvedByName: string | null; createdAt: string }[];
  topups: TopupView[];
}

export function WalletDetailPage() {
  const { agencyId = '' } = useParams();
  const { can } = useAdmin();
  const [data, setData] = useState<WalletDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<'adjust' | 'credit' | 'topup' | null>(null);
  const [journals, setJournals] = useState<JournalView[] | null>(null);
  const [open, setOpen] = useState<JournalView | null>(null);
  const [key, setKey] = useState(0);

  const load = useCallback(() => {
    get<WalletDetail>(`/finance/wallets/${agencyId}`).then(setData).catch((e) => setErr(e.message));
    get<{ journals: JournalView[] }>(`/finance/journals?agencyId=${agencyId}&pageSize=10`)
      .then((r) => setJournals(r.journals))
      .catch(() => setJournals([]));
  }, [agencyId]);
  useEffect(load, [load]);

  const done = (msg: string) => {
    setDrawer(null);
    setNote(msg);
    setKey((k) => k + 1);
    load();
  };

  if (err) return <ErrorNote msg={err} />;
  if (!data) return <Loading rows={6} />;
  const w = data.wallet;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${w.agencyName}`}
        subtitle={`${w.agencyCode} · agency wallet`}
        crumbs={[['Agency wallets', '/wallets'], [w.agencyCode]]}
        actions={
          <div className="flex flex-wrap gap-2">
            {can('finance.topup.verify') && (
              <Btn variant="secondary" onClick={() => setDrawer('topup')}>
                <Plus className="h-4 w-4" /> Record deposit
              </Btn>
            )}
            {can('finance.wallet.adjust') && (
              <Btn variant="secondary" onClick={() => setDrawer('adjust')}>
                <SlidersHorizontal className="h-4 w-4" /> Adjust
              </Btn>
            )}
            {can('finance.credit.manage') && (
              <Btn variant="secondary" onClick={() => setDrawer('credit')}>
                <Scale className="h-4 w-4" /> Credit limit
              </Btn>
            )}
          </div>
        }
      />
      <Notice msg={note} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Balance" value={<span className={amountCls(w.balance)}>{npr(w.balance)}</span>} hint={w.balance < 0 ? 'Using credit' : 'Money held for the agency'} icon={<Wallet className="h-5 w-5" />} />
        <StatCard label="Credit limit" value={npr(w.creditLimit)} icon={<Scale className="h-5 w-5" />} />
        <StatCard label="Available to spend" value={npr(w.available)} tone={w.available <= 0 ? 'danger' : 'success'} icon={<CheckCircle2 className="h-5 w-5" />} />
        <StatCard label="Outstanding" value={npr(w.outstanding)} hint="Credit in use, owed to YatraHyve" tone={w.outstanding ? 'warning' : 'neutral'} icon={<ArrowUpRight className="h-5 w-5" />} />
      </div>

      <StatementPanel key={key} agencyId={agencyId} />

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Top-ups" flush actions={<Link className="text-sm font-semibold text-brand-700 hover:underline" to="/topups">All top-ups</Link>}>
          <TopupTable topups={data.topups} compact />
        </Panel>
        <Panel title="Credit limit history" flush>
          {data.creditLimits.length ? (
            <ul className="divide-y divide-line">
              {data.creditLimits.map((c) => (
                <li key={c.id} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                  <span className="min-w-0">
                    <span className="block text-ink">{c.reason}</span>
                    <span className="block text-xs text-ink-soft">
                      {dt(c.createdAt)} · requested by {c.requestedByName ?? '—'}
                      {c.approvedByName ? `, approved by ${c.approvedByName}` : ''}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono tabular-nums">{npr(c.amount)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyNote>Prepaid only: no credit line set</EmptyNote>
          )}
        </Panel>
      </div>

      <Panel title="Recent journals" flush actions={<Link className="text-sm font-semibold text-brand-700 hover:underline" to="/ledger">Ledger</Link>}>
        {journals ? <JournalList journals={journals} onOpen={setOpen} /> : <Loading />}
      </Panel>

      {(drawer === 'adjust' || drawer === 'credit') && <AdjustDrawer wallet={w} mode={drawer} onClose={() => setDrawer(null)} onDone={done} />}
      {drawer === 'topup' && <RecordTopupDrawer agencies={[w]} onClose={() => setDrawer(null)} onDone={done} />}
      <JournalDrawer journal={open} onClose={() => setOpen(null)} />
    </div>
  );
}

// ================================================================ top-ups

function TopupTable({ topups, compact = false, onDecide, busy }: { topups: TopupView[]; compact?: boolean; onDecide?: (t: TopupView, approve: boolean) => void; busy?: string | null }) {
  const { admin } = useAdmin();
  return (
    <DataTable
      rows={topups}
      rowKey={(t) => t.id}
      cardTitle={(t) => <span className="font-mono">{t.reference}</span>}
      empty={<EmptyNote>No top-ups</EmptyNote>}
      columns={[
        { key: 'date', label: 'Submitted', hideOnCard: true, render: (t) => <span className="whitespace-nowrap text-ink-soft">{dt(t.createdAt)}</span> },
        ...(compact
          ? []
          : [
              {
                key: 'agency',
                label: 'Agency',
                render: (t: TopupView) => (
                  <Link className="hover:underline" to={`/wallets/${t.agency.id}`} onClick={(e) => e.stopPropagation()}>
                    <span className="font-mono text-xs text-ink-faint">{t.agency.code}</span> {t.agency.name}
                  </Link>
                ),
              },
            ]),
        {
          key: 'deposit',
          label: 'Deposit',
          render: (t) => (
            <span>
              <span className="block">
                {t.method === 'GATEWAY' ? `Online · ${t.gateway}` : TOPUP_METHOD_LABELS[t.method]} · <span className="font-mono">{t.method === 'GATEWAY' ? (t.gatewayReference ?? t.bankReference) : t.bankReference}</span>
                {t.purpose === 'REPAYMENT' && <span className="ml-1.5 text-xs font-semibold text-ink-soft">Credit repayment</span>}
              </span>
              {t.slip && (
                <a className="block text-xs font-semibold text-brand-700 hover:underline" href={`/api/admin/finance/topups/${t.id}/slip`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                  View deposit slip ({t.slip.fileName})
                </a>
              )}
              {!t.slip && t.status === 'PENDING' && t.method !== 'GATEWAY' && t.requestedBy.type === 'agency' && <span className="block text-xs text-marigold-700">No slip attached</span>}
              <span className="block text-xs text-ink-soft">
                {t.depositedAt ? `Deposited ${d(t.depositedAt)} · ` : ''}by {t.requestedBy.name ?? '—'} ({t.requestedBy.type === 'staff' ? 'staff' : 'agency'})
              </span>
              {t.note && <span className="block text-xs text-ink-soft">“{t.note}”</span>}
            </span>
          ),
        },
        { key: 'amount', label: 'Amount', className: 'text-right', render: (t) => <span className="font-mono font-semibold tabular-nums">{npr(t.amount)}</span> },
        {
          key: 'status',
          label: 'Status',
          render: (t) => (
            <span>
              <Status s={t.status} />
              {t.decidedByName && <span className="mt-0.5 block text-xs text-ink-soft">{t.decidedByName}{t.journalReference ? ` · ${t.journalReference}` : ''}</span>}
              {t.decisionNote && t.status === 'REJECTED' && <span className="block text-xs text-rhodo-700">{t.decisionNote}</span>}
            </span>
          ),
        },
        ...(onDecide
          ? [
              {
                key: 'act',
                label: '',
                render: (t: TopupView) =>
                  t.status === 'PENDING' ? (
                    t.requestedBy.type === 'staff' && t.requestedBy.name === admin.fullName ? (
                      <span className="text-xs text-ink-soft">Recorded by you: another person verifies</span>
                    ) : (
                      <div className="flex justify-end gap-2 whitespace-nowrap">
                        <Btn size="sm" variant="secondary" loading={busy === `${t.id}:reject`} onClick={() => onDecide(t, false)}>
                          Reject
                        </Btn>
                        <Btn size="sm" loading={busy === `${t.id}:approve`} onClick={() => onDecide(t, true)}>
                          Verify & credit
                        </Btn>
                      </div>
                    )
                  ) : null,
              },
            ]
          : []),
      ]}
    />
  );
}

function RecordTopupDrawer({ agencies, onClose, onDone }: { agencies: Pick<WalletSummary, 'agencyId' | 'agencyCode' | 'agencyName' | 'agencyStatus'>[]; onClose: () => void; onDone: (msg: string) => void }) {
  const approved = agencies.filter((a) => a.agencyStatus === 'APPROVED');
  const [agencyId, setAgencyId] = useState(approved[0]?.agencyId ?? '');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<TopupMethod>('BANK_TRANSFER');
  const [bankReference, setRef] = useState('');
  const [depositedAt, setDate] = useState(nepalToday());
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = agencyId && Number(amount) > 0 && bankReference.trim().length >= 3;

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post('/finance/topups', { agencyId, amount: Math.round(Number(amount) * 100) / 100, method, bankReference: bankReference.trim(), depositedAt, ...(note.trim() ? { note: note.trim() } : {}) });
      onDone('Deposit recorded. Another finance person verifies it against the bank statement before the wallet is credited.');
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
      title="Record an agency deposit"
      footer={
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-ink-soft">Someone other than you verifies it before the wallet is credited.</p>
          <div className="flex shrink-0 justify-end gap-2 whitespace-nowrap">
            <Btn variant="secondary" onClick={onClose}>
              Cancel
            </Btn>
            <Btn onClick={submit} loading={busy} disabled={!valid}>
              Record deposit
            </Btn>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <ErrorNote msg={err} />
        {!approved.length && <p className="text-sm text-ink-soft">No approved agencies. Only approved agencies can be topped up.</p>}
        <Field label="Agency">
          <select className={input} value={agencyId} onChange={(e) => setAgencyId(e.target.value)} disabled={approved.length <= 1}>
            {approved.map((a) => (
              <option key={a.agencyId} value={a.agencyId}>
                {a.agencyCode} · {a.agencyName}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount (NPR)">
            <input className={input} type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Method">
            <select className={input} value={method} onChange={(e) => setMethod(e.target.value as TopupMethod)}>
              {TOPUP_METHODS.map((m) => (
                <option key={m} value={m}>
                  {TOPUP_METHOD_LABELS[m]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Bank / cheque reference" hint="As it appears on the bank statement">
            <input className={input} value={bankReference} maxLength={80} onChange={(e) => setRef(e.target.value)} />
          </Field>
          <Field label="Deposited on">
            <input className={input} type="date" value={depositedAt} max={nepalToday()} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Note" hint="Optional">
          <textarea className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  );
}

export function TopupsPage() {
  const { can } = useAdmin();
  const canVerify = can('finance.topup.verify');
  const [tab, setTab] = useState<TopupStatus>('PENDING');
  const [topups, setTopups] = useState<TopupView[] | null>(null);
  const [wallets, setWallets] = useState<WalletSummary[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);

  const load = useCallback(() => {
    get<{ topups: TopupView[] }>('/finance/topups')
      .then((r) => setTopups(r.topups))
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (canVerify && can('finance.ledger.view'))
      get<{ wallets: WalletSummary[] }>('/finance/wallets')
        .then((r) => setWallets(r.wallets))
        .catch(() => undefined);
  }, [canVerify, can]);

  const decide = async (t: TopupView, approve: boolean) => {
    let decisionNote: string | undefined;
    if (approve) {
      if (!confirm(`Credit ${npr(t.amount)} to ${t.agency.code} ${t.agency.name}?\n\nOnly do this once you have seen ${t.bankReference} on the bank statement.`)) return;
    } else {
      const r = prompt(`Why are you rejecting ${t.reference}? The agency sees this.`);
      if (!r?.trim()) return;
      decisionNote = r.trim();
    }
    setBusy(`${t.id}:${approve ? 'approve' : 'reject'}`);
    setErr(null);
    setNote(null);
    try {
      await post(`/finance/topups/${t.id}/${approve ? 'approve' : 'reject'}`, decisionNote ? { note: decisionNote } : {});
      setNote(approve ? `${npr(t.amount)} credited to ${t.agency.code}.` : `${t.reference} rejected.`);
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const counts = useMemo(() => {
    const c = { PENDING: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0, UNPAID: 0, FAILED: 0 } as Record<TopupStatus, number>;
    topups?.forEach((t) => c[t.status]++);
    return c;
  }, [topups]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Wallet top-ups"
        subtitle="Agencies pay by bank transfer, cheque or cash and attach the slip; check each deposit against the bank statement before crediting the wallet. Online top-ups (eSewa, Khalti) are credited automatically once the gateway confirms them."
        actions={
          canVerify &&
          wallets.length > 0 && (
            <Btn onClick={() => setRecording(true)}>
              <Plus className="h-4 w-4" /> Record deposit
            </Btn>
          )
        }
      />
      <ErrorNote msg={err} />
      <Notice msg={note} />
      <Panel
        flush
        title={
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'PENDING', label: 'To verify', count: counts.PENDING },
              { value: 'APPROVED', label: 'Credited', count: counts.APPROVED },
              { value: 'REJECTED', label: 'Rejected', count: counts.REJECTED },
              { value: 'CANCELLED', label: 'Withdrawn', count: counts.CANCELLED },
              { value: 'UNPAID', label: 'Online, unpaid', count: counts.UNPAID },
              { value: 'FAILED', label: 'Online, failed', count: counts.FAILED },
            ]}
          />
        }
      >
        {topups ? <TopupTable topups={topups.filter((t) => t.status === tab)} onDecide={canVerify ? decide : undefined} busy={busy} /> : <Loading />}
      </Panel>
      {recording && (
        <RecordTopupDrawer
          agencies={wallets}
          onClose={() => setRecording(false)}
          onDone={(m) => {
            setRecording(false);
            setNote(m);
            setTab('PENDING');
            load();
          }}
        />
      )}
    </div>
  );
}
