/**
 * The wallet (5.5): what the agency can spend, its credit, alerts, top-ups and repayments (online through eSewa
 * or Khalti, or a bank deposit with its slip), and the statement with CSV and PDF downloads.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Download, FileUp, Landmark, RefreshCw, Smartphone } from 'lucide-react';
import {
  TOPUP_METHOD_LABELS,
  TOPUP_STATUS_LABELS,
  type AgencyWalletView,
  type ManualTopupMethod,
  type TopupPurpose,
  type TopupStatus,
  type TopupView,
  type WalletStatement,
} from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { api, day, dt, fileSize, fileUrl, get, goToGateway, message, nepalToday, post, upload, type PaymentInitiation } from '../api';
import { useBusiness } from '../context';
import { Btn, cx, ErrorNote, Field, Input, Loading, Note, Panel, Select, Tag, Textarea } from '../ui';

import { tt, tx } from '../i18n';
const STATUS_TONE: Record<TopupStatus, 'neutral' | 'success' | 'warning' | 'danger' | 'info'> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
  UNPAID: 'info',
  FAILED: 'danger',
};
const DEPOSIT_METHODS: ManualTopupMethod[] = ['BANK_TRANSFER', 'CHEQUE', 'CASH'];
const daysAgo = (n: number) => new Date(Date.now() + 5.75 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);

export function WalletPage() {
  const { can } = useBusiness();
  const canPay = can('b2b.wallet.topup');
  const [params, setParams] = useSearchParams();
  const [v, setV] = useState<AgencyWalletView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<TopupPurpose | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning' | 'danger' | 'info'; text: string } | null>(null);
  const [stamp, setStamp] = useState(0);

  const load = useCallback(() => get<AgencyWalletView>('/wallet').then(setV).catch((e) => setErr(message(e))), []);
  useEffect(() => {
    void load();
  }, [load]);

  // Back from the gateway: the server has already asked the gateway; check once more if it was still pending.
  const handled = useRef(false);
  useEffect(() => {
    const ref = params.get('topup');
    const result = params.get('result');
    if (!ref || !v || handled.current) return;
    handled.current = true;
    const t = v.topups.find((x) => x.reference === ref);
    const done = (topup: TopupView | undefined) => {
      const s = topup?.status;
      if (s === 'APPROVED') setNotice({ tone: 'success', text: tt('{0} was added to your wallet ({1}).', npr(topup!.amount), ref) });
      else if (s === 'FAILED') setNotice({ tone: 'danger', text: tt('The payment for {0} didn’t go through, so nothing was charged to your wallet. You can try again.', ref) });
      else setNotice({ tone: 'info', text: tt('We’re waiting for the gateway to confirm {0}. It’s added to your wallet as soon as it does; use “Check payment” to ask again.', ref) });
      setParams({}, { replace: true });
    };
    if (t && t.status === 'UNPAID' && canPay && result !== 'error') {
      post<{ topup: TopupView }>(`/wallet/topups/${t.id}/verify`)
        .then((r) => {
          done(r.topup);
          void load();
        })
        .catch(() => done(t));
    } else done(t);
  }, [params, v, canPay, load, setParams]);

  if (err && !v) return <ErrorNote msg={err} />;
  if (!v) return <Loading rows={8} />;
  const w = v.wallet;
  const refresh = () => {
    setStamp((n) => n + 1);
    return load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{tt('Wallet')}</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-soft">{tt('Bookings are paid from here. Top up online or by bank deposit; your commission is added when a ticket is issued.')}</p>
        </div>
        {canPay && (
          <div className="flex flex-wrap gap-2">
            {w.outstanding > 0 && (
              <Btn variant="secondary" onClick={() => setForm('REPAYMENT')}>
                {tt('Repay credit')}
              </Btn>
            )}
            <Btn onClick={() => setForm('TOPUP')}>{tt('Top up')}</Btn>
          </div>
        )}
      </div>

      {notice && <Note tone={notice.tone}>{notice.text}</Note>}
      <ErrorNote msg={err} />
      {v.alerts.map((a) => (
        <Note key={a.kind} tone="warning" icon={<AlertTriangle className="h-4 w-4" aria-hidden />} title={a.message}>
          {a.kind === 'LOW_BALANCE' ? tt('Top up so bookings can be paid from your wallet.') : tt('Repay credit to free up your limit.')}
        </Note>
      ))}

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={tt('Available to spend')} value={npr(w.available)} hint={tt('Balance plus credit limit')} strong />
        <Tile label={tt('Balance')} value={npr(w.balance)} hint={w.balance < 0 ? tt('Below zero: using credit') : tt('Money held for you')} />
        <Tile label={tt('Credit limit')} value={npr(w.creditLimit)} hint={w.creditLimit ? tt('Set by YatraHyve') : tt('No credit agreed')} />
        <div className="rounded-xl border border-line bg-white p-4">
          <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{tt('Credit in use')}</dt>
          <dd className="mt-1 text-xl font-extrabold tabular-nums text-ink">{npr(w.outstanding)}</dd>
          {v.creditUsedPercent != null ? (
            <>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-mist" role="img" aria-label={tt('{0}% of your credit limit in use', v.creditUsedPercent)}>
                <div className={cx('h-full rounded-full', v.creditUsedPercent >= 80 ? 'bg-rhodo-500' : 'bg-brand-600')} style={{ width: `${v.creditUsedPercent}%` }} />
              </div>
              <p className="mt-1 text-xs text-ink-faint">{tx('{0}% of your limit', v.creditUsedPercent)}</p>
            </>
          ) : (
            <p className="text-xs text-ink-faint">{tt('What you owe YatraHyve')}</p>
          )}
          {w.subAgentCredit > 0 && <p className="mt-1 text-xs text-ink-soft">{tx('Your sub-agents are using {0} of your limit too.', npr(w.subAgentCredit))}</p>}
        </div>
      </dl>

      {form && canPay && (
        <TopupForm
          view={v}
          purpose={form}
          onClose={() => setForm(null)}
          onDone={(text) => {
            setForm(null);
            setNotice({ tone: 'success', text });
            void refresh();
          }}
        />
      )}

      <Topups view={v} canPay={canPay} onChange={refresh} />
      <Statement key={stamp} />
      {canPay && <AlertSettings view={v} onSaved={refresh} />}
    </div>
  );
}

function Tile({ label, value, hint, strong }: { label: string; value: string; hint: string; strong?: boolean }) {
  return (
    <div className={cx('rounded-xl border p-4', strong ? 'border-brand-200 bg-brand-50' : 'border-line bg-white')}>
      <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{label}</dt>
      <dd className="mt-1 text-xl font-extrabold tabular-nums text-ink">{value}</dd>
      <p className="text-xs text-ink-faint">{hint}</p>
    </div>
  );
}

// ---------------------------------------------------------------- top up / repay

function TopupForm({ view, purpose, onClose, onDone }: { view: AgencyWalletView; purpose: TopupPurpose; onClose: () => void; onDone: (text: string) => void }) {
  const online = view.gateways.length > 0;
  const [how, setHow] = useState<'online' | 'deposit'>(online ? 'online' : 'deposit');
  const [amount, setAmount] = useState(purpose === 'REPAYMENT' ? String(view.wallet.outstanding) : '');
  const [gateway, setGateway] = useState(view.gateways[0]?.code ?? '');
  const [method, setMethod] = useState<ManualTopupMethod>('BANK_TRANSFER');
  const [reference, setReference] = useState('');
  const [depositedAt, setDepositedAt] = useState(nepalToday());
  const [note, setNote] = useState('');
  const [slip, setSlip] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const n = Math.round(Number(amount) * 100) / 100;
  const g = view.gateways.find((x) => x.code === gateway);
  const title = purpose === 'REPAYMENT' ? 'Repay credit' : 'Top up your wallet';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad: Record<string, string> = {};
    if (!(n > 0)) bad.amount = 'Enter an amount';
    else if (how === 'online' && g?.minAmount != null && n < g.minAmount) bad.amount = `${g.name} takes at least ${npr(g.minAmount)}`;
    else if (how === 'online' && g?.maxAmount != null && n > g.maxAmount) bad.amount = `${g.name} takes up to ${npr(g.maxAmount)}`;
    if (how === 'deposit') {
      if (reference.trim().length < 3) bad.reference = 'Enter the reference on your deposit slip';
      if (!slip) bad.slip = 'Attach a photo or PDF of the deposit slip';
    }
    setErrors(bad);
    if (Object.keys(bad).length) return;
    setBusy(true);
    setErr(null);
    try {
      if (how === 'online') {
        const r = await post<{ reference: string; initiation: PaymentInitiation }>('/wallet/topups/online', { amount: n, gateway, purpose });
        if (!goToGateway(r.initiation)) onDone(`Top-up ${r.reference} started.`);
        return; // the gateway takes over
      }
      const r = await post<{ topup: TopupView }>('/wallet/topups', { amount: n, method, bankReference: reference.trim(), depositedAt, purpose, ...(note.trim() ? { note: note.trim() } : {}) });
      try {
        await upload(`/wallet/topups/${r.topup.id}/slip`, slip!);
      } catch (e) {
        onDone(`${r.topup.reference} was sent to YatraHyve Finance, but the slip didn’t upload (${message(e)}). Add it from the list below.`);
        return;
      }
      onDone(`${r.topup.reference} was sent to YatraHyve Finance. Your wallet is credited once they find the deposit on the bank statement.`);
    } catch (e) {
      setErr(message(e));
      setBusy(false);
    }
  };

  return (
    <Panel title={title} actions={<Btn variant="ghost" size="sm" onClick={onClose}>{tt('Cancel')}</Btn>}>
      <form className="space-y-4" onSubmit={submit} noValidate>
        {purpose === 'REPAYMENT' && <p className="text-sm text-ink-soft">{tx('You’re using {0} of credit. A repayment is added to your wallet like a top-up and shows as a repayment in your records.', npr(view.wallet.outstanding))}</p>}
        <fieldset>
          <legend className="text-sm font-semibold text-ink">{tt('How you’ll pay')}</legend>
          <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
            <Choice checked={how === 'online'} disabled={!online} onChange={() => setHow('online')} icon={<Smartphone className="h-5 w-5" aria-hidden />} title={tt('Pay online')} detail={online ? tt('{0}: added as soon as it’s paid', view.gateways.map((x) => x.name).join(' or ')) : tt('Not available yet')} />
            <Choice checked={how === 'deposit'} onChange={() => setHow('deposit')} icon={<Landmark className="h-5 w-5" aria-hidden />} title={tt('Bank deposit')} detail={tt('Checked by YatraHyve Finance, usually within a working day')} />
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tt('Amount (NPR)')} required error={errors.amount}>
            {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />}
          </Field>
          {how === 'online' ? (
            <Field label={tt('Pay with')} required>
              {(p) => (
                <Select {...p} value={gateway} onChange={(e) => setGateway(e.target.value)}>
                  {view.gateways.map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : (
            <Field label={tt('Paid by')} required>
              {(p) => (
                <Select {...p} value={method} onChange={(e) => setMethod(e.target.value as ManualTopupMethod)}>
                  {DEPOSIT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {TOPUP_METHOD_LABELS[m]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </div>

        {how === 'deposit' && (
          <>
            {view.bankInstructions ? (
              <Note title={tt('Deposit to YatraHyve')}>
                <p className="whitespace-pre-line">{view.bankInstructions}</p>
              </Note>
            ) : (
              <Note tone="warning">{tt('Ask YatraHyve for the bank account to deposit to before you pay.')}</Note>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tt('Reference on the slip')} required error={errors.reference} hint={tt('The bank’s transaction or voucher number')}>
                {(p) => <Input {...p} value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />}
              </Field>
              <Field label={tt('Deposited on')} required>
                {(p) => <Input {...p} type="date" value={depositedAt} max={nepalToday()} onChange={(e) => setDepositedAt(e.target.value)} />}
              </Field>
            </div>
            <Field label={tt('Deposit slip')} required error={errors.slip} hint={tt('A photo or scan: PDF, JPEG or PNG')}>
              {(p) => <Input {...p} type="file" accept="application/pdf,image/jpeg,image/png" className="h-auto py-2" onChange={(e) => setSlip(e.target.files?.[0] ?? null)} />}
            </Field>
            <Field label={tt('Note for Finance')}>
              {(p) => <Textarea {...p} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />}
            </Field>
          </>
        )}
        <ErrorNote msg={err} />
        <div className="flex flex-wrap gap-2">
          <Btn type="submit" loading={busy}>
            {how === 'online' ? tt('Pay {0} with {1}', n > 0 ? npr(n) : '', g?.name ?? 'the gateway') : tt('Send to Finance')}
          </Btn>
          <Btn type="button" variant="secondary" onClick={onClose}>
            {tt('Cancel')}
          </Btn>
        </div>
      </form>
    </Panel>
  );
}

function Choice({ checked, disabled, onChange, icon, title, detail }: { checked: boolean; disabled?: boolean; onChange: () => void; icon: React.ReactNode; title: string; detail: string }) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-3 rounded-xl border p-3', checked ? 'border-brand-500 bg-brand-50' : 'border-line bg-white', disabled && 'cursor-not-allowed opacity-60')}>
      <input type="radio" name="how" className="mt-1" aria-label={title} checked={checked} disabled={disabled} onChange={onChange} />
      <span className="mt-0.5 text-brand-700">{icon}</span>
      <span>
        <span className="block text-sm font-semibold text-ink">{title}</span>
        <span className="block text-xs text-ink-soft">{detail}</span>
      </span>
    </label>
  );
}

// ---------------------------------------------------------------- top-ups

function Topups({ view, canPay, onChange }: { view: AgencyWalletView; canPay: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setErr(null);
    try {
      await fn();
      onChange();
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(null);
    }
  };
  const addSlip = (t: TopupView) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,image/jpeg,image/png';
    input.onchange = () => {
      const f = input.files?.[0];
      if (f) void act(`${t.id}:slip`, () => upload(`/wallet/topups/${t.id}/slip`, f));
    };
    input.click();
  };
  return (
    <Panel title={tt('Top-ups and repayments')} flush>
      <ErrorNote msg={err} />
      {view.topups.length === 0 ? (
        <p className="p-4 text-sm text-ink-soft">{tt('None yet.')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {view.topups.map((t) => (
            <li key={t.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="font-mono text-sm font-semibold text-ink">
                  {t.reference} {t.purpose === 'REPAYMENT' && <span className="ml-1 font-sans text-xs font-semibold text-ink-soft">{tt('Repayment')}</span>}
                </p>
                <p className="text-sm text-ink-soft">
                  {t.method === 'GATEWAY' ? tt('Online, {0}', t.gateway === 'dev' ? 'test gateway' : t.gateway) : tt('{0} · {1}', TOPUP_METHOD_LABELS[t.method], t.bankReference)} · {dt(t.createdAt)}
                </p>
                {t.slip && (
                  <a className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline" href={fileUrl(`/wallet/topups/${t.id}/slip`)} target="_blank" rel="noreferrer">
                    {tx('Slip: {0} ({1})', t.slip.fileName, fileSize(t.slip.size))}
                  </a>
                )}
                {t.decisionNote && (t.status === 'REJECTED' || t.status === 'FAILED' || t.status === 'APPROVED') && <p className="mt-0.5 text-xs text-ink-soft">{t.decisionNote}</p>}
                {t.journalReference && <p className="text-xs text-ink-faint">{tx('Credited as {0}', t.journalReference)}</p>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <p className="font-bold tabular-nums">{npr(t.amount)}</p>
                <Tag tone={STATUS_TONE[t.status]}>{TOPUP_STATUS_LABELS[t.status]}</Tag>
                {canPay && t.status === 'PENDING' && (
                  <div className="flex gap-1.5">
                    <Btn size="sm" variant="secondary" loading={busy === `${t.id}:slip`} onClick={() => addSlip(t)}>
                      <FileUp className="h-3.5 w-3.5" aria-hidden /> {t.slip ? tt('Replace slip') : tt('Add slip')}
                    </Btn>
                    <Btn size="sm" variant="ghost" loading={busy === `${t.id}:cancel`} onClick={() => act(`${t.id}:cancel`, () => post(`/wallet/topups/${t.id}/cancel`))}>
                      {tt('Withdraw')}
                    </Btn>
                  </div>
                )}
                {canPay && t.status === 'UNPAID' && (
                  <Btn size="sm" variant="secondary" loading={busy === `${t.id}:verify`} onClick={() => act(`${t.id}:verify`, () => post(`/wallet/topups/${t.id}/verify`))}>
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden /> {tt('Check payment')}
                  </Btn>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- statement

function Statement() {
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(nepalToday());
  const [s, setS] = useState<WalletStatement | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!from || !to) return;
    setErr(null);
    get<{ statement: WalletStatement }>(`/wallet/statement?from=${from}&to=${to}`)
      .then((r) => setS(r.statement))
      .catch((e) => {
        setS(null);
        setErr(message(e));
      });
  }, [from, to]);
  const q = `from=${from}&to=${to}`;
  return (
    <Panel
      title={tt('Statement')}
      subtitle={tt('Every movement on your wallet, with its reference and the balance after it (Nepal time).')}
      flush
      actions={
        <div className="flex gap-2">
          <a href={fileUrl(`/wallet/statement?${q}&format=csv`)} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-ink ring-1 ring-inset ring-line-strong hover:bg-mist">
            <Download className="h-3.5 w-3.5" aria-hidden /> {tt('CSV')}
          </a>
          <a href={fileUrl(`/wallet/statement?${q}&format=pdf`)} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-ink ring-1 ring-inset ring-line-strong hover:bg-mist">
            <Download className="h-3.5 w-3.5" aria-hidden /> {tt('PDF')}
          </a>
        </div>
      }
    >
      <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-2 lg:max-w-xl">
        <Field filter label={tt('From')}>
          {(p) => <Input {...p} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />}
        </Field>
        <Field filter label={tt('To')}>
          {(p) => <Input {...p} type="date" value={to} min={from} max={nepalToday()} onChange={(e) => setTo(e.target.value)} />}
        </Field>
      </div>
      <ErrorNote msg={err} />
      {!s ? (
        !err && <Loading rows={4} />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
            {(
              [
                [tt('Opening'), s.openingBalance],
                [tt('Money in'), s.totalIn],
                [tt('Money out'), s.totalOut ? -s.totalOut : 0],
                [tt('Closing'), s.closingBalance],
              ] as const
            ).map(([l, n]) => (
              <div key={l} className="bg-white px-4 py-3">
                <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-faint">{l}</dt>
                <dd className="font-bold tabular-nums">{npr(n)}</dd>
              </div>
            ))}
          </dl>
          {s.lines.length === 0 ? (
            <p className="border-t border-line p-4 text-sm text-ink-soft">
              {tx('Nothing between {0} and {1}.', day(from), day(to))}
            </p>
          ) : (
            <>
              <ul className="divide-y divide-line border-t border-line md:hidden">
                {s.lines.map((l) => (
                  <li key={`${l.journalReference}-${l.date}`} className="flex justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <p className="text-sm text-ink">{l.description}</p>
                      <p className="text-xs text-ink-faint">
                        {dt(l.date)} · <span className="font-mono">{l.journalReference}</span>
                        {l.bookingReference && (
                          <>
                            {' '}· <Link to={`/bookings/${l.bookingReference}`} className="font-mono text-brand-700 hover:underline">{l.bookingReference}</Link>
                          </>
                        )}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className={cx('font-semibold tabular-nums', l.amount > 0 ? 'text-emerald-700' : 'text-ink')}>{l.amount > 0 ? tt('+{0}', npr(l.amount)) : tt('− {0}', npr(-l.amount))}</p>
                      <p className="text-xs tabular-nums text-ink-faint">{npr(l.balance)}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto border-t border-line md:block">
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-mist/60 text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">{tt('Date')}</th>
                      <th scope="col" className="px-4 py-2.5">{tt('Reference')}</th>
                      <th scope="col" className="px-4 py-2.5">{tt('Description')}</th>
                      <th scope="col" className="px-4 py-2.5 text-right">{tt('In')}</th>
                      <th scope="col" className="px-4 py-2.5 text-right">{tt('Out')}</th>
                      <th scope="col" className="px-4 py-2.5 text-right">{tt('Balance')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {s.lines.map((l) => (
                      <tr key={`${l.journalReference}-${l.date}`}>
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs text-ink-soft">{dt(l.date)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs">{l.journalReference}</td>
                        <td className="px-4 py-2.5">
                          {l.description}
                          {l.bookingReference && (
                            <Link to={`/bookings/${l.bookingReference}`} className="ml-1.5 font-mono text-xs text-brand-700 hover:underline">
                              {l.bookingReference}
                            </Link>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-emerald-700">{l.amount > 0 ? npr(l.amount) : ''}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{l.amount < 0 ? npr(-l.amount) : ''}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">{npr(l.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- alerts

function AlertSettings({ view, onSaved }: { view: AgencyWalletView; onSaved: () => void }) {
  const [low, setLow] = useState(view.alertSettings.lowBalanceBelow != null ? String(view.alertSettings.lowBalanceBelow) : '');
  const [pct, setPct] = useState(view.alertSettings.creditUsePercent != null ? String(view.alertSettings.creditUsePercent) : '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api('PUT', '/wallet/alerts', { lowBalanceBelow: low.trim() === '' ? null : Number(low), creditUsePercent: pct.trim() === '' ? null : Number(pct) });
      setMsg('Saved. We email your agency’s address once each time the wallet crosses a level.');
      onSaved();
    } catch (e2) {
      setErr(message(e2));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={tt('Alerts')} subtitle={tt('Emailed to your agency’s address. Leave a box empty to switch that alert off.')}>
      <form className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={save} noValidate>
        <Field label={tt('Available funds below (NPR)')}>{(p) => <Input {...p} inputMode="decimal" value={low} placeholder={tt('Off')} onChange={(e) => setLow(e.target.value.replace(/[^\d.]/g, ''))} />}</Field>
        <Field label={tt('Credit in use reaches (%)')}>{(p) => <Input {...p} inputMode="numeric" value={pct} placeholder={tt('Off')} onChange={(e) => setPct(e.target.value.replace(/\D/g, '').slice(0, 3))} />}</Field>
        <Btn type="submit" loading={busy} className="h-11">
          {tt('Save alerts')}
        </Btn>
      </form>
      <div className="mt-3 space-y-2">
        {msg && <Note tone="success">{msg}</Note>}
        <ErrorNote msg={err} />
      </div>
    </Panel>
  );
}
