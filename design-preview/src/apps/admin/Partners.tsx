import { useState } from 'react';
import { Activity, Check, Download, Eye, FileCheck2, FileWarning, KeyRound, Mail, RefreshCw, Search, Wallet } from 'lucide-react';
import { Sparkline } from '../../ds/charts';
import { Avatar, Badge, Button, Card, cx, DataTable, Drawer, Input, Modal, Notice, npr, Progress, Select, Status, Tabs, Textarea, useToast, type Column } from '../../ds/ui';
import { AGENCIES, API_LOG, BOOKINGS, CUSTOMERS, SUPPLIERS } from '../../data/admin';
import { Kpi } from './Dashboard';
import { PageHeader } from './AdminApp';

/* ================================================================== customers */

type Cust = (typeof CUSTOMERS)[number];
export function Customers() {
  const [q, setQ] = useState('');
  const [seg, setSeg] = useState('All');
  const [open, setOpen] = useState<Cust | null>(null);
  const toast = useToast();
  const rows = CUSTOMERS.filter((c) => (seg === 'All' || c.segment === seg) && (!q || (c.name + c.email + c.phone).toLowerCase().includes(q.toLowerCase())));
  const cols: Column<Cust>[] = [
    { key: 'name', header: 'Customer', cell: (c) => <span className="flex items-center gap-2.5"><Avatar name={c.name} size={28} /><span><b className="block font-semibold">{c.name}</b><span className="text-xs text-ink-faint">{c.email}</span></span></span>, sort: (c) => c.name },
    { key: 'segment', header: 'Segment', cell: (c) => <Badge tone={c.segment === 'Frequent' ? 'brand' : c.segment === 'New' ? 'info' : 'neutral'}>{c.segment}</Badge>, hideOn: 'md' },
    { key: 'market', header: 'Market', cell: (c) => c.market, hideOn: 'lg' },
    { key: 'trips', header: 'Trips', align: 'right', cell: (c) => <span className="font-mono">{c.trips}</span>, sort: (c) => c.trips },
    { key: 'spend', header: 'Lifetime spend', align: 'right', cell: (c) => <span className="font-mono">{npr(c.spend)}</span>, sort: (c) => c.spend },
    { key: 'status', header: 'Status', cell: (c) => <span className="flex items-center gap-1.5"><Status>{c.status}</Status>{c.openTickets > 0 && <Badge tone="warning">1 open ticket</Badge>}</span> },
  ];
  return (
    <>
      <PageHeader title="Customers" crumbs={['Partners']} sub="Registered accounts and guests who booked, grouped by contact email." actions={<Button size="sm" onClick={() => toast({ tone: 'success', title: 'CSV exported (demo)' })}><Download className="h-3.5 w-3.5" />Export</Button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Customers" value="48,210" delta={4.2} /><Kpi label="Returning (2+ trips)" value="31%" delta={1.8} /><Kpi label="Verified phone" value="82%" hint="OTP verified" /><Kpi label="Marketing consent" value="46%" hint="Opt-in, revocable" />
      </div>
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 p-3">
          <div className="min-w-56 flex-1"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email, phone, booking ref…" icon={<Search className="h-4 w-4" />} className="h-9 rounded-lg" /></div>
          <Select value={seg} onChange={(e) => setSeg(e.target.value)} className="h-9 w-56 rounded-lg" aria-label="Segment">{['All', 'Frequent', 'Returning', 'New', 'Registered, no booking'].map((s) => <option key={s}>{s}</option>)}</Select>
        </div>
        <DataTable rows={rows} columns={cols} rowKey={(c) => c.id} onRowClick={setOpen} dense pageSize={12} />
      </Card>
      <Drawer open={!!open} onClose={() => setOpen(null)} title={open?.name} subtitle={open ? `${open.email} · ${open.phone}` : ''} footer={<><Button size="sm" variant="ghost" className="text-rhodo-600">Suspend account</Button><Button size="sm"><Mail className="h-4 w-4" />Email customer</Button></>}>
        {open && (
          <div className="space-y-6">
            <div className="grid grid-cols-3 gap-3">{[['Trips', String(open.trips)], ['Spend', npr(open.spend)], ['Since', open.since]].map(([k, v]) => <div key={k} className="rounded-xl bg-mist p-3"><p className="text-xs text-ink-faint">{k}</p><p className="font-mono font-semibold">{v}</p></div>)}</div>
            <div className="flex flex-wrap gap-2"><Badge tone={open.verified ? 'success' : 'warning'}>{open.verified ? 'Email & phone verified' : 'Phone not verified'}</Badge><Badge>{open.market}</Badge><Badge tone="brand">{open.segment}</Badge></div>
            <div><p className="mb-2 text-sm font-bold">Recent bookings</p><ul className="divide-y divide-line rounded-xl ring-1 ring-line">{BOOKINGS.slice(open.trips % 10, (open.trips % 10) + 4).map((b) => <li key={b.ref} className="flex items-center gap-3 px-3 py-2.5 text-[13px]"><span className="font-mono text-xs">{b.ref}</span><span className="flex-1 truncate">{b.route}</span><Status>{b.status}</Status></li>)}</ul></div>
            <div><p className="mb-2 text-sm font-bold">Internal note</p><Textarea placeholder="Visible to staff only. Logged in audit trail." /></div>
          </div>
        )}
      </Drawer>
    </>
  );
}

/* ================================================================== agencies */

type Ag = (typeof AGENCIES)[number];
export function Agencies() {
  const toast = useToast();
  const [tab, setTab] = useState<'all' | 'pending' | 'Approved' | 'Suspended'>('all');
  const [open, setOpen] = useState<Ag | null>(null);
  const [decision, setDecision] = useState<null | 'approve' | 'changes'>(null);
  const rows = AGENCIES.filter((a) => tab === 'all' || (tab === 'pending' ? a.status !== 'Approved' && a.status !== 'Suspended' : a.status === tab));
  const cols: Column<Ag>[] = [
    { key: 'name', header: 'Agency / company', cell: (a) => <span className="flex items-center gap-2.5"><Avatar name={a.name} size={28} /><span><b className="block font-semibold">{a.name}</b><span className="text-xs text-ink-faint">{a.city} · since {a.since}</span></span></span> },
    { key: 'tier', header: 'Tier', cell: (a) => <Badge tone={a.tier === 'Gold' ? 'warning' : a.tier === 'Company' ? 'info' : 'neutral'}>{a.tier}</Badge> },
    { key: 'status', header: 'Status', cell: (a) => <Status>{a.status}</Status> },
    { key: 'wallet', header: 'Wallet', align: 'right', cell: (a) => <span className="font-mono">{npr(a.wallet)}</span>, sort: (a) => a.wallet, hideOn: 'md' },
    { key: 'credit', header: 'Credit used', cell: (a) => a.credit ? <div className="w-28"><div className="flex justify-between text-[11px] text-ink-faint"><span>{Math.round((a.used / a.credit) * 100)}%</span><span>{npr(a.credit, { compact: true })}</span></div><Progress value={(a.used / a.credit) * 100} tone={a.used / a.credit > 0.9 ? 'rhodo' : 'brand'} className="mt-1" /></div> : <span className="text-ink-faint">—</span>, hideOn: 'lg' },
    { key: 'gmv', header: 'GMV · 30 d', align: 'right', cell: (a) => <span className="font-mono">{npr(a.gmv30, { compact: true })}</span>, sort: (a) => a.gmv30 },
  ];
  return (
    <>
      <PageHeader title="Agencies & business" crumbs={['Partners']} sub="Travel agencies, sub-agents and company accounts on YatraHyve Business." />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Active agencies" value="214" delta={6.0} /><Kpi label="B2B share of GMV" value="38%" delta={2.4} /><Kpi label="Wallet balances held" value={npr(8_420_000, { compact: true })} hint="Liability, ring-fenced" /><Kpi label="Applications to review" value="2" hint="Oldest 5 days" />
      </div>
      <Card pad={false}>
        <div className="px-3"><Tabs className="border-0" value={tab} onChange={setTab} items={[{ value: 'all', label: 'All', count: AGENCIES.length }, { value: 'pending', label: 'Applications', count: 2 }, { value: 'Approved', label: 'Approved' }, { value: 'Suspended', label: 'Suspended' }]} /></div>
        <div className="border-t border-line"><DataTable rows={rows} columns={cols} rowKey={(a) => a.id} onRowClick={setOpen} /></div>
      </Card>
      <Drawer open={!!open} onClose={() => setOpen(null)} title={open?.name} subtitle={open ? `${open.tier} · ${open.city}` : ''}
        footer={open && open.status !== 'Approved' && open.status !== 'Suspended' ? <><Button size="sm" onClick={() => setDecision('changes')}>Request changes</Button><Button size="sm" variant="brand" onClick={() => setDecision('approve')}><Check className="h-4 w-4" />Approve agency</Button></> : <><Button size="sm"><Wallet className="h-4 w-4" />Adjust wallet</Button><Button size="sm" variant="dark">Change credit limit</Button></>}>
        {open && (
          <div className="space-y-6">
            <div className="flex flex-wrap gap-2"><Status>{open.status}</Status><Badge tone={open.kyc === 'Verified' ? 'success' : 'warning'}>KYC: {open.kyc}</Badge></div>
            <div>
              <p className="mb-2 text-sm font-bold">Verification documents</p>
              <ul className="space-y-2">{[['Company registration certificate', true], ['PAN / VAT certificate', open.kyc !== 'PAN certificate unreadable'], ['Tourism licence (DoT)', true], ['Owner citizenship', true]].map(([d, ok]) => (
                <li key={d as string} className="flex items-center gap-3 rounded-xl p-3 ring-1 ring-line">{ok ? <FileCheck2 className="h-5 w-5 text-leaf-600" /> : <FileWarning className="h-5 w-5 text-marigold-600" />}<span className="flex-1 text-sm font-medium">{d as string}</span><Button size="xs" variant="ghost"><Eye className="h-3.5 w-3.5" />View</Button></li>
              ))}</ul>
            </div>
            <div className="grid grid-cols-3 gap-3">{[['Sub-agents', String(open.subAgents)], ['Staff', String(open.staff)], ['Wallet', npr(open.wallet)]].map(([k, v]) => <div key={k} className="rounded-xl bg-mist p-3"><p className="text-xs text-ink-faint">{k}</p><p className="font-mono font-semibold">{v}</p></div>)}</div>
            {open.status === 'Suspended' && <Notice tone="danger" title="Suspended for credit overdue">Credit fully used and invoice 31 days overdue. Booking is blocked until settled.</Notice>}
          </div>
        )}
      </Drawer>
      <Modal open={decision !== null} onClose={() => setDecision(null)} size="sm" title={decision === 'approve' ? 'Approve this agency?' : 'Request changes'} description={decision === 'approve' ? 'They can book immediately at the Bronze tier with a zero credit limit. A wallet is opened.' : 'The applicant sees your message and can re-upload documents.'}
        footer={<><Button variant="ghost" onClick={() => setDecision(null)}>Back</Button><Button variant="brand" onClick={() => { toast({ tone: 'success', title: decision === 'approve' ? 'Agency approved (demo)' : 'Changes requested (demo)' }); setDecision(null); setOpen(null); }}>{decision === 'approve' ? 'Approve' : 'Send request'}</Button></>}>
        {decision === 'changes' && <Textarea defaultValue="The PAN certificate image is unreadable. Please upload a clearer scan or PDF." />}
      </Modal>
    </>
  );
}

/* ================================================================== suppliers */

type Log = (typeof API_LOG)[number];
export function Suppliers() {
  const toast = useToast();
  const [tab, setTab] = useState<'health' | 'logs'>('health');
  const [creds, setCreds] = useState<string | null>(null);
  const [onlyErr, setOnlyErr] = useState(false);
  const logs = API_LOG.filter((l) => !onlyErr || l.code !== 200);
  const cols: Column<Log>[] = [
    { key: 'at', header: 'Time', cell: (l) => <span className="text-xs text-ink-faint">{l.at}</span> },
    { key: 'sup', header: 'Supplier', cell: (l) => l.sup },
    { key: 'op', header: 'Operation', cell: (l) => <span className="font-mono text-xs">{l.op}</span> },
    { key: 'code', header: 'Status', cell: (l) => <span className={cx('rounded px-1.5 py-0.5 font-mono text-xs font-semibold', l.code === 200 ? 'bg-leaf-50 text-leaf-700' : 'bg-rhodo-50 text-rhodo-700')}>{l.code}</span> },
    { key: 'ms', header: 'Latency', align: 'right', cell: (l) => <span className="font-mono">{l.ms.toLocaleString()} ms</span>, sort: (l) => l.ms },
    { key: 'ref', header: 'Booking', align: 'right', cell: (l) => <span className="font-mono text-xs">{l.ref}</span>, hideOn: 'md' },
  ];
  return (
    <>
      <PageHeader title="Suppliers & integrations" crumbs={['Partners']} sub="Airlines, aggregators, eSIM, hotels and payment gateways: health, credentials and raw calls (personal data masked)."
        actions={<Button size="sm" onClick={() => toast({ tone: 'info', title: 'Health checks re-run (demo)' })}><RefreshCw className="h-3.5 w-3.5" />Run health checks</Button>} />
      <Tabs value={tab} onChange={setTab} items={[{ value: 'health', label: 'Health' }, { value: 'logs', label: 'API log', count: API_LOG.filter((l) => l.code !== 200).length }]} />
      {tab === 'health' ? (
        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {SUPPLIERS.map((s) => (
            <Card key={s.name} className={cx('flex flex-col', s.status === 'Down' && 'ring-2 ring-rhodo-500')}>
              <div className="flex items-start justify-between gap-2"><div><p className="font-bold">{s.name}</p><p className="text-xs text-ink-faint">{s.kind}</p></div><Status>{s.status}</Status></div>
              <Sparkline data={s.spark} className="mt-4 h-12 w-full" color={s.status === 'Operational' ? '#138A85' : s.status === 'Degraded' ? '#E99A16' : '#D23B48'} />
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs"><div><dt className="text-ink-faint">p50</dt><dd className="font-mono font-semibold">{s.latency ? `${s.latency} ms` : '—'}</dd></div><div><dt className="text-ink-faint">Errors</dt><dd className={cx('font-mono font-semibold', s.errors > 2 && 'text-rhodo-600')}>{s.errors}%</dd></div><div><dt className="text-ink-faint">Calls 24 h</dt><dd className="font-mono font-semibold">{s.calls.toLocaleString()}</dd></div></dl>
              <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs"><span className="flex items-center gap-1.5 text-ink-soft"><KeyRound className="h-3.5 w-3.5" />{s.creds}</span><Badge tone={s.env === 'Mock' ? 'iris' : 'warning'}>{s.env}</Badge></div>
              <div className="mt-3 flex gap-2"><Button size="xs" onClick={() => setCreds(s.name)}>Credentials</Button><Button size="xs" variant="ghost" onClick={() => setTab('logs')}><Activity className="h-3.5 w-3.5" />Calls</Button></div>
            </Card>
          ))}
        </div>
      ) : (
        <Card pad={false} className="mt-6">
          <div className="flex items-center justify-between p-3"><p className="text-sm text-ink-soft">Last 2 hours · request and response bodies masked</p><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyErr} onChange={(e) => setOnlyErr(e.target.checked)} className="accent-brand-600" />Errors only</label></div>
          <DataTable rows={logs} columns={cols} rowKey={(l) => l.id} dense pageSize={12} />
        </Card>
      )}
      <Modal open={!!creds} onClose={() => setCreds(null)} title={`${creds} credentials`} description="Stored encrypted. Values are never shown again after saving." footer={<><Button variant="ghost" onClick={() => setCreds(null)}>Cancel</Button><Button variant="brand" onClick={() => { setCreds(null); toast({ tone: 'success', title: 'Credentials rotated (demo)', body: 'Nothing was sent anywhere.' }); }}>Test & save</Button></>}>
        <div className="space-y-3"><Input placeholder="Base URL" defaultValue="https://sandbox.example.test" /><Input placeholder="Username" defaultValue="••••••••" /><Input type="password" placeholder="Password / API key" /><Notice tone="warning">Rotating credentials interrupts in-flight holds for up to 30 seconds.</Notice></div>
      </Modal>
    </>
  );
}
