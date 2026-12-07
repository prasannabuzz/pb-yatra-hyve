import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Building2, CheckCircle2, Download, FileText, Landmark, Plus, QrCode, RotateCcw } from 'lucide-react';
import { Badge, Button, Card, cx, DataTable, Field, Input, Modal, Notice, npr, Progress, Segmented, Status, useToast, type Column } from '../../ds/ui';
import { AGENCY, B_BOOKINGS, INVOICES, TXNS, type Txn } from '../../data/business';
import { BHead, Stat } from './Overview';

/* ================================================================== wallet */

export function WalletPage() {
  const [sp, setSp] = useSearchParams();
  const toast = useToast();
  const [kind, setKind] = useState<'all' | 'in' | 'out'>('all');
  const [amount, setAmount] = useState(100000);
  const [method, setMethod] = useState<'bank' | 'fonepay' | 'connectips'>('bank');
  const [step, setStep] = useState<'form' | 'done'>('form');
  const topup = sp.get('topup') === '1';
  const close = () => { sp.delete('topup'); setSp(sp, { replace: true }); setStep('form'); };
  const rows = TXNS.filter((t) => kind === 'all' || (kind === 'in' ? t.amount > 0 : t.amount < 0));
  const available = AGENCY.creditLimit - AGENCY.creditUsed;
  const cols: Column<Txn>[] = [
    { key: 'at', header: 'When', cell: (t) => <span className="text-xs text-ink-faint">{t.at}</span> },
    { key: 'kind', header: 'Type', cell: (t) => <span className="flex items-center gap-2">{t.amount > 0 ? <ArrowDownLeft className="h-4 w-4 text-leaf-600" /> : <ArrowUpRight className="h-4 w-4 text-ink-faint" />}{t.kind}</span> },
    { key: 'ref', header: 'Reference', cell: (t) => <span className="font-mono text-xs">{t.ref}</span>, hideOn: 'sm' },
    { key: 'status', header: 'Status', cell: (t) => <Status>{t.status}</Status>, hideOn: 'md' },
    { key: 'amount', header: 'Amount', align: 'right', cell: (t) => <span className={cx('font-mono', t.amount > 0 && 'text-leaf-700')}>{npr(t.amount, { sign: true })}</span>, sort: (t) => t.amount },
    { key: 'balance', header: 'Balance', align: 'right', cell: (t) => <span className="font-mono text-ink-soft">{npr(t.balance)}</span>, hideOn: 'sm' },
  ];
  return (
    <>
      <BHead title="Wallet" sub="Prepaid balance for bookings. Refunds and commission land here." actions={<><Button size="sm" onClick={() => toast({ tone: 'success', title: 'Statement downloaded (demo)', body: 'PDF for the last 30 days.' })}><Download className="h-3.5 w-3.5" />Statement</Button><Button size="sm" variant="brand" onClick={() => { sp.set('topup', '1'); setSp(sp); }}><Plus className="h-3.5 w-3.5" />Top up</Button></>} />
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr_1fr]">
        <Card className="bg-brand-900 text-white ring-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/60">Wallet balance</p>
          <p className="mt-2 font-mono text-4xl font-bold">{npr(AGENCY.wallet)}</p>
          <p className="mt-1 text-sm text-white/70">1 top-up pending verification · {npr(200000)}</p>
          <div className="mt-6 flex gap-2"><Button size="sm" variant="primary" onClick={() => { sp.set('topup', '1'); setSp(sp); }}>Top up</Button><Button size="sm" variant="ghost" className="text-white hover:bg-white/10">Low-balance alert at {npr(50000)}</Button></div>
        </Card>
        <Card>
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Credit line</p>
          <p className="mt-2 font-mono text-2xl font-bold">{npr(available)} <span className="text-sm font-normal text-ink-faint">available</span></p>
          <Progress className="mt-3" value={AGENCY.creditUsed / AGENCY.creditLimit * 100} />
          <p className="mt-2 text-xs text-ink-faint">{npr(AGENCY.creditUsed)} used of {npr(AGENCY.creditLimit)} · repayment due {AGENCY.creditDue}</p>
          <Button size="sm" className="mt-4" onClick={() => toast({ tone: 'success', title: 'Repayment started (demo)', body: 'Nothing was sent.' })}>Repay from wallet</Button>
        </Card>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-1">
          <Stat label="Spent this month" value={npr(1_284_600, { compact: true })} sub="212 bookings" />
          <Stat label="Commission credited" value={npr(38_420)} sub="+12% vs last month" tone="up" />
        </div>
      </div>
      <Card pad={false} className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4"><p className="font-bold">Ledger</p><Segmented value={kind} onChange={setKind} items={[{ value: 'all', label: 'All' }, { value: 'in', label: 'Money in' }, { value: 'out', label: 'Money out' }]} /></div>
        <DataTable rows={rows} columns={cols} rowKey={(t) => t.id} dense pageSize={12} />
      </Card>

      <Modal open={topup} onClose={close} title={step === 'done' ? 'Top-up submitted' : 'Top up wallet'} description={step === 'done' ? undefined : 'Funds are usable once the payment is verified, usually within 30 minutes.'}
        footer={step === 'done' ? <Button variant="brand" onClick={close}>Done</Button> : <><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="brand" onClick={() => setStep('done')}>Continue · {npr(amount)}</Button></>}>
        {step === 'done' ? (
          <div className="py-4 text-center"><CheckCircle2 className="mx-auto h-10 w-10 text-leaf-600" /><p className="mt-3 font-semibold">{npr(amount)} via {method === 'bank' ? 'bank transfer' : method === 'fonepay' ? 'Fonepay' : 'connectIPS'}</p><p className="mt-1 text-sm text-ink-soft">Reference WT-DEMO-{amount / 1000}. Your balance updates after verification.</p><p className="mt-4 text-xs text-ink-faint">Demo: no payment was requested.</p></div>
        ) : (
          <div className="space-y-4">
            <Field label="Amount (NPR)"><Input type="number" min={1000} step={1000} value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
            <div className="flex flex-wrap gap-2">{[50000, 100000, 200000, 500000].map((a) => <button key={a} onClick={() => setAmount(a)} className={cx('rounded-full px-3 py-1 text-xs font-semibold ring-1', amount === a ? 'bg-brand-50 text-brand-800 ring-brand-600' : 'ring-line')}>{npr(a, { compact: true })}</button>)}</div>
            <fieldset><legend className="mb-2 text-[13px] font-semibold">Method</legend><div className="grid gap-2 sm:grid-cols-3">
              {([['bank', 'Bank transfer', Landmark], ['fonepay', 'Fonepay QR', QrCode], ['connectips', 'connectIPS', Building2]] as const).map(([k, l, I]) => <label key={k} className={cx('flex cursor-pointer flex-col items-center gap-1.5 rounded-xl p-3 text-center text-sm ring-1', method === k ? 'bg-brand-50/60 ring-2 ring-brand-600' : 'ring-line')}><input type="radio" className="sr-only" checked={method === k} onChange={() => setMethod(k)} /><I className="h-5 w-5 text-ink-faint" />{l}</label>)}
            </div></fieldset>
            {method === 'bank' && <Notice tone="info">Deposit to YatraHyve’s collection account and upload the slip. Account details appear after you continue.</Notice>}
          </div>
        )}
      </Modal>
    </>
  );
}

/* ================================================================== invoices */

export function Invoices() {
  const toast = useToast();
  const due = INVOICES.find((i) => i.status === 'Due');
  return (
    <>
      <BHead title="Invoices & statements" sub="Monthly tax invoices for credit bookings, and credit notes for refunds." />
      {due && <Notice tone="warning" title={`${due.no} · ${npr(due.amount)} due ${due.due}`} className="mb-6">Paying from your wallet settles it at once. <button className="font-semibold underline" onClick={() => toast({ tone: 'success', title: 'Payment started (demo)', body: 'Nothing was sent.' })}>Pay now</button></Notice>}
      <Card pad={false}>
        <ul className="divide-y divide-line">
          {INVOICES.map((inv) => (
            <li key={inv.no} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-mist"><FileText className="h-5 w-5 text-ink-faint" /></span>
              <span className="min-w-0 flex-1"><b className="block font-mono text-sm">{inv.no}</b><span className="text-sm text-ink-soft">{inv.period}</span></span>
              <span className="text-right"><b className={cx('block font-mono', inv.amount < 0 && 'text-leaf-700')}>{npr(inv.amount, { sign: inv.amount < 0 })}</b><span className="text-xs text-ink-faint">Due {inv.due}</span></span>
              <Badge tone={inv.status === 'Due' ? 'warning' : inv.status === 'Paid' ? 'success' : 'info'}>{inv.status}</Badge>
              <span className="flex gap-1"><Button size="xs" onClick={() => toast({ tone: "info", title: `${inv.no}.pdf (demo)` })}>PDF</Button><Button size="xs" variant="ghost" onClick={() => toast({ tone: "info", title: `${inv.no}.csv (demo)` })}>CSV</Button></span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

/* ================================================================== refunds */

const STAGES = ['Requested', 'Supplier confirmed', 'Approved', 'Credited to wallet'];
export function RefundsB() {
  const list = B_BOOKINGS.filter((b) => /Cancel|Refund/.test(b.status)).slice(0, 8).map((b, i) => ({ ...b, stage: b.status === 'Refunded' ? 3 : b.status === 'Cancellation requested' ? 0 : i % 3, amount: Math.round(b.net * (b.product === 'Flight' ? 0.82 : 0.9)) }));
  return (
    <>
      <BHead title="Refunds" sub="Every cancellation from request to wallet credit. Commission on refunded bookings is reversed." />
      <div className="mb-6 grid gap-4 sm:grid-cols-3"><Stat label="In progress" value={String(list.filter((l) => l.stage < 3).length)} /><Stat label="Expected back" value={npr(list.filter((l) => l.stage < 3).reduce((s, l) => s + l.amount, 0))} /><Stat label="Average time" value="3.2 days" sub="Domestic flights" /></div>
      <div className="space-y-3">
        {list.map((r) => (
          <Card key={r.ref} className="p-4">
            <div className="flex flex-wrap items-center gap-3"><RotateCcw className="h-4 w-4 text-ink-faint" /><b className="font-mono text-sm">{r.ref}</b><span className="text-sm text-ink-soft">{r.route} · {r.customer}</span><span className="ml-auto font-mono font-semibold">{npr(r.amount)}</span></div>
            <ol className="mt-4 grid grid-cols-4 gap-1">{STAGES.map((s, i) => <li key={s}><span className={cx('block h-1.5 rounded-full', i <= r.stage ? 'bg-brand-600' : 'bg-line')} /><span className={cx('mt-1.5 block text-[11px]', i <= r.stage ? 'font-semibold text-ink' : 'text-ink-faint')}>{s}</span></li>)}</ol>
          </Card>
        ))}
      </div>
    </>
  );
}
