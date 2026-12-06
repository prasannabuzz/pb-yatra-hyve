import { useState } from 'react';
import { CheckCircle2, Clock, Columns3, Download, List, Plus, Scale } from 'lucide-react';
import { Donut } from '../../ds/charts';
import { Badge, Button, Card, cx, DataTable, Field, Input, Modal, npr, num, Progress, SectionHead, Segmented, Select, Status, Tabs, useToast, type Column } from '../../ds/ui';
import { AGENCIES, COMMISSION_RULES, PAYMENTS, REFUNDS } from '../../data/admin';
import { Kpi } from './Dashboard';
import { PageHeader } from './AdminApp';

/* ================================================================== refunds */

type Refund = (typeof REFUNDS)[number];
const STAGES = ['Requested', 'Supplier confirmed', 'Approved', 'Paid out'] as const;

export function Refunds() {
  const toast = useToast();
  const [view, setView] = useState<'board' | 'list'>('board');
  const [items, setItems] = useState(REFUNDS);
  const [open, setOpen] = useState<Refund | null>(null);
  const advance = (r: Refund) => {
    const i = STAGES.indexOf(r.stage);
    if (i >= STAGES.length - 1) return;
    setItems((s) => s.map((x) => (x.id === r.id ? { ...x, stage: STAGES[i + 1] } : x)));
    toast({ tone: 'success', title: `${r.id} → ${STAGES[i + 1]} (demo)`, body: 'No money moved. In production this needs refund.approve.' });
    setOpen(null);
  };
  const late = (r: Refund) => r.age > r.sla && r.stage !== 'Paid out';
  const cols: Column<Refund>[] = [
    { key: 'id', header: 'Case', cell: (r) => <span className="font-mono text-xs font-semibold">{r.id}</span> },
    { key: 'ref', header: 'Booking', cell: (r) => <><span className="block font-mono text-xs">{r.ref}</span><span className="text-xs text-ink-faint">{r.customer}</span></> },
    { key: 'reason', header: 'Reason', cell: (r) => r.reason, hideOn: 'lg' },
    { key: 'stage', header: 'Stage', cell: (r) => <Status>{r.stage === 'Paid out' ? 'Completed' : r.stage === 'Approved' ? 'Approved' : 'Pending ' + r.stage.toLowerCase()}</Status> },
    { key: 'age', header: 'Age', align: 'right', cell: (r) => <span className={cx('font-mono', late(r) && 'font-semibold text-rhodo-600')}>{r.age} h</span>, sort: (r) => r.age },
    { key: 'amount', header: 'Refund', align: 'right', cell: (r) => <span className="font-mono">{npr(r.amount)}</span>, sort: (r) => r.amount },
  ];
  return (
    <>
      <PageHeader title="Refunds & cancellations" crumbs={['Operations']} sub="Request → supplier confirms the amount → finance approves → money back to the original method."
        actions={<Segmented size="sm" value={view} onChange={setView} items={[{ value: 'board', label: <span className="flex items-center gap-1"><Columns3 className="h-3.5 w-3.5" />Board</span> }, { value: 'list', label: <span className="flex items-center gap-1"><List className="h-3.5 w-3.5" />List</span> }]} />} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Open cases" value={String(items.filter((r) => r.stage !== 'Paid out').length)} hint="Across every product" />
        <Kpi label="Past SLA" value={String(items.filter(late).length)} hint="Older than the stage target" />
        <Kpi label="To approve (finance)" value={npr(items.filter((r) => r.stage === 'Supplier confirmed').reduce((a, r) => a + r.amount, 0))} hint="Waiting on refund.approve" />
        <Kpi label="Median time to refund" value="2.8 days" delta={-12.5} />
      </div>
      {view === 'board' ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {STAGES.map((st) => {
            const col = items.filter((r) => r.stage === st);
            return (
              <div key={st} className="rounded-2xl bg-white/60 p-3 ring-1 ring-line">
                <p className="mb-3 flex items-center justify-between px-1 text-[13px] font-bold">{st}<span className="rounded-md bg-mist px-1.5 font-mono text-[11px] text-ink-faint">{col.length}</span></p>
                <div className="space-y-2">
                  {col.map((r) => (
                    <button key={r.id} onClick={() => setOpen(r)} className="w-full rounded-xl bg-white p-3 text-left shadow-[var(--shadow-card)] ring-1 ring-line transition hover:ring-brand-300">
                      <div className="flex items-center justify-between"><span className="font-mono text-[11px] font-semibold text-ink-soft">{r.id}</span><span className={cx('flex items-center gap-1 text-[11px] font-semibold', late(r) ? 'text-rhodo-600' : 'text-ink-faint')}><Clock className="h-3 w-3" />{r.age} h</span></div>
                      <p className="mt-1 text-sm font-semibold">{r.customer}</p>
                      <p className="text-xs text-ink-faint">{r.product} · {r.reason}</p>
                      <div className="mt-2 flex items-center justify-between"><span className="font-mono text-sm font-semibold">{npr(r.amount)}</span><span className="text-[11px] text-ink-faint">{r.gateway}</span></div>
                      {late(r) && <Progress value={100} tone="rhodo" className="mt-2" />}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card pad={false}><DataTable rows={items} columns={cols} rowKey={(r) => r.id} onRowClick={setOpen} dense /></Card>
      )}
      <Modal open={!!open} onClose={() => setOpen(null)} title={open ? `${open.id} · ${open.customer}` : ''} description={open ? `${open.product} booking ${open.ref} · ${open.reason}` : ''}
        footer={open && open.stage !== 'Paid out' ? <><Button variant="ghost" onClick={() => setOpen(null)}>Close</Button><Button variant="danger" onClick={() => { setOpen(null); toast({ tone: 'danger', title: 'Refund rejected (demo)' }); }}>Reject</Button><Button variant="brand" onClick={() => advance(open)}>{open.stage === 'Requested' ? 'Mark supplier confirmed' : open.stage === 'Supplier confirmed' ? 'Approve refund' : 'Mark paid out'}</Button></> : <Button onClick={() => setOpen(null)}>Close</Button>}>
        {open && (
          <>
            <ol className="mb-5 flex items-center gap-1">{STAGES.map((s, i) => <li key={s} className="flex flex-1 flex-col gap-1.5"><span className={cx('h-1.5 rounded-full', i <= STAGES.indexOf(open.stage) ? 'bg-brand-500' : 'bg-mist')} /><span className="text-[10.5px] font-semibold text-ink-faint">{s}</span></li>)}</ol>
            <dl className="space-y-2 rounded-xl bg-mist p-4 text-sm">
              <div className="flex justify-between"><dt>Paid</dt><dd className="font-mono">{npr(Math.round(open.amount / 0.82))}</dd></div>
              <div className="flex justify-between"><dt>Supplier cancellation fee</dt><dd className="font-mono">−{npr(Math.round(open.amount / 0.82 - open.amount - 300))}</dd></div>
              <div className="flex justify-between"><dt>Service fee retained</dt><dd className="font-mono">−{npr(300)}</dd></div>
              <div className="flex justify-between border-t border-line pt-2 font-bold"><dt>Refund to {open.gateway}</dt><dd className="font-mono">{npr(open.amount)}</dd></div>
            </dl>
          </>
        )}
      </Modal>
    </>
  );
}

/* ================================================================== payments */

type Pay = (typeof PAYMENTS)[number];
export function Payments() {
  const toast = useToast();
  const [tab, setTab] = useState<'all' | 'Settled' | 'Pending' | 'Failed' | 'Refunded'>('all');
  const [recon, setRecon] = useState('All');
  const rows = PAYMENTS.filter((p) => (tab === 'all' || p.status === tab) && (recon === 'All' || p.recon === recon));
  const by = (g: string) => PAYMENTS.filter((p) => p.gateway === g).reduce((a, p) => a + p.amount, 0);
  const gws = ['eSewa', 'Khalti', 'Fonepay', 'Card (NIC Asia)', 'Bank transfer', 'Agency wallet'];
  const cols: Column<Pay>[] = [
    { key: 'id', header: 'Transaction', cell: (p) => <span className="font-mono text-xs font-semibold">{p.id}</span> },
    { key: 'ref', header: 'Booking', cell: (p) => <span className="font-mono text-xs">{p.ref}</span>, hideOn: 'md' },
    { key: 'gw', header: 'Method', cell: (p) => p.gateway },
    { key: 'status', header: 'Status', cell: (p) => <Status>{p.status}</Status> },
    { key: 'recon', header: 'Reconciliation', cell: (p) => <Badge tone={p.recon === 'Matched' ? 'success' : p.recon === 'Mismatch' ? 'danger' : 'warning'}>{p.recon}</Badge>, hideOn: 'lg' },
    { key: 'fee', header: 'Fee', align: 'right', cell: (p) => <span className="font-mono text-ink-soft">{npr(p.fee)}</span>, hideOn: 'lg' },
    { key: 'amount', header: 'Amount', align: 'right', cell: (p) => <span className="font-mono">{npr(p.amount)}</span>, sort: (p) => p.amount },
    { key: 'at', header: 'Time', align: 'right', cell: (p) => <span className="text-xs text-ink-faint">{p.at}</span>, hideOn: 'sm' },
  ];
  return (
    <>
      <PageHeader title="Payments & transactions" crumbs={['Money']} sub="Collections from every gateway, settlement and reconciliation against bank statements."
        actions={<><Button size="sm" onClick={() => toast({ tone: 'info', title: 'Statement import (demo)', body: 'Drop a bank CSV to auto-match.' })}><Scale className="h-3.5 w-3.5" />Reconcile statement</Button><Button size="sm" variant="dark" onClick={() => toast({ tone: 'success', title: 'CSV exported (demo)' })}><Download className="h-3.5 w-3.5" />Export</Button></>} />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="grid gap-4 sm:grid-cols-3">
          {gws.map((g) => (
            <Card key={g} className="p-4">
              <div className="flex items-center justify-between"><p className="text-[13px] font-semibold">{g}</p><span className={cx('h-2 w-2 rounded-full', g === 'Fonepay' ? 'bg-rhodo-500' : 'bg-leaf-500')} /></div>
              <p className="mt-2 font-mono text-lg font-semibold">{npr(by(g), { compact: true })}</p>
              <p className="text-xs text-ink-faint">{PAYMENTS.filter((p) => p.gateway === g).length} transactions · 30 d</p>
            </Card>
          ))}
        </div>
        <Card>
          <SectionHead title="Reconciliation" sub="This month" />
          <div className="mt-4"><Donut size={120} thickness={14} label="Reconciliation status" data={[{ label: 'Matched', value: PAYMENTS.filter((p) => p.recon === 'Matched').length, color: '#23935B' }, { label: 'Unmatched', value: PAYMENTS.filter((p) => p.recon === 'Unmatched').length, color: '#E99A16' }, { label: 'Mismatch', value: PAYMENTS.filter((p) => p.recon === 'Mismatch').length, color: '#D23B48' }]} /></div>
        </Card>
      </div>
      <Card pad={false} className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3">
          <Tabs className="border-0" value={tab} onChange={setTab} items={[{ value: 'all', label: 'All' }, { value: 'Settled', label: 'Settled' }, { value: 'Pending', label: 'Pending' }, { value: 'Failed', label: 'Failed' }, { value: 'Refunded', label: 'Refunded' }]} />
          <Select value={recon} onChange={(e) => setRecon(e.target.value)} className="h-9 w-48 rounded-lg" aria-label="Reconciliation">{['All', 'Matched', 'Unmatched', 'Mismatch'].map((x) => <option key={x}>{x}</option>)}</Select>
        </div>
        <div className="border-t border-line"><DataTable rows={rows} columns={cols} rowKey={(p) => p.id} dense pageSize={12} /></div>
      </Card>
    </>
  );
}

/* ================================================================== commissions */

type Rule = (typeof COMMISSION_RULES)[number];
export function Commissions() {
  const toast = useToast();
  const [create, setCreate] = useState(false);
  const cols: Column<Rule>[] = [
    { key: 'product', header: 'Product', cell: (r) => <b className="font-semibold">{r.product}</b> },
    { key: 'scope', header: 'Applies to', cell: (r) => r.scope },
    { key: 'basis', header: 'Basis', cell: (r) => r.basis, hideOn: 'lg' },
    { key: 'value', header: 'Commission', cell: (r) => <span className="font-mono">{r.value}</span> },
    { key: 'cap', header: 'Cap', cell: (r) => <span className="text-ink-soft">{r.cap}</span>, hideOn: 'md' },
    { key: 'status', header: 'Status', cell: (r) => <Status>{r.status}</Status> },
    { key: 'updated', header: 'Updated', align: 'right', cell: (r) => <span className="text-xs text-ink-faint">{r.updated}</span>, hideOn: 'sm' },
  ];
  return (
    <>
      <PageHeader title="Commissions" crumbs={['Money']} sub="What agencies earn on each product. Changes go through maker–checker approval." actions={<Button size="sm" variant="brand" onClick={() => setCreate(true)}><Plus className="h-3.5 w-3.5" />New rule</Button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Commission earned by agencies · 30 d" value={npr(1_284_000, { compact: true })} delta={9.8} />
        <Kpi label="Avg. effective rate" value="3.2%" hint="Weighted by GMV" />
        <Kpi label="Pending approval" value="1 rule" hint="Tours 7.5% · proposed by R. Karki" />
        <Kpi label="Clawed back on refunds" value={npr(48_200)} hint="Reversed automatically" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card pad={false}><div className="p-4"><SectionHead title="Commission rules" sub="Most specific rule wins: agency → tier → all agencies" /></div><DataTable rows={COMMISSION_RULES} columns={cols} rowKey={(r) => r.id} dense /></Card>
        <Card>
          <SectionHead title="Top earning agencies" sub="Last 30 days" />
          <ul className="mt-4 space-y-3">
            {AGENCIES.filter((a) => a.gmv30 > 0).sort((a, b) => b.gmv30 - a.gmv30).slice(0, 5).map((a) => (
              <li key={a.id}>
                <div className="flex justify-between text-[13px]"><span className="truncate font-semibold">{a.name}</span><span className="font-mono">{npr(a.gmv30 * 0.032)}</span></div>
                <Progress value={(a.gmv30 / 4_820_000) * 100} className="mt-1.5" />
              </li>
            ))}
          </ul>
          <p className="mt-5 flex items-center gap-2 text-xs text-ink-faint"><CheckCircle2 className="h-4 w-4 text-leaf-600" />Credited to agency wallets when tickets issue.</p>
        </Card>
      </div>
      <Modal open={create} onClose={() => setCreate(false)} title="New commission rule" description="Saved as a proposal. A second person with pricing.manage must approve it."
        footer={<><Button variant="ghost" onClick={() => setCreate(false)}>Cancel</Button><Button variant="brand" onClick={() => { setCreate(false); toast({ tone: 'success', title: 'Rule proposed (demo)', body: 'Waiting for a second approver.' }); }}>Propose rule</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Product"><Select><option>Domestic flights</option><option>International flights</option><option>Bus</option><option>Hotels</option><option>eSIM</option><option>Tours</option><option>Rentals</option></Select></Field>
          <Field label="Applies to"><Select><option>All agencies</option><option>Gold tier</option><option>Silver tier</option><option>One agency…</option></Select></Field>
          <Field label="Type"><Select><option>Percent</option><option>Fixed per unit</option></Select></Field>
          <Field label="Value"><Input defaultValue="3.0" /></Field>
          <Field label="Cap per unit" optional><Input placeholder="e.g. 600" /></Field>
          <Field label="Starts"><Input type="date" /></Field>
        </div>
        <p className="mt-4 text-xs text-ink-faint">Affects about {num(412)} bookings a month based on the last 30 days.</p>
      </Modal>
    </>
  );
}
