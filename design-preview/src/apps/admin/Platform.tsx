import { useState } from 'react';
import { CalendarClock, Check, Download, Globe2, Mail, Plus, Search, ShieldCheck, Wrench, X } from 'lucide-react';
import { AreaChart, BarChart, Funnel } from '../../ds/charts';
import { Avatar, Badge, Button, Card, cx, DataTable, Drawer, Field, Input, Modal, Notice, npr, Progress, SectionHead, Segmented, Select, Status, Switch, Tabs, useToast, type Column } from '../../ds/ui';
import { AUDIT, COUPONS, DAYS30, KPI, PERMISSIONS, ROLES, STAFF } from '../../data/admin';
import { series } from '../../data/seed';
import { Kpi } from './Dashboard';
import { PageHeader } from './AdminApp';

/* ================================================================== promotions */

type Coupon = (typeof COUPONS)[number];
export function Promotions() {
  const toast = useToast();
  const [create, setCreate] = useState(false);
  const cols: Column<Coupon>[] = [
    { key: 'code', header: 'Code', cell: (c) => <span className="rounded-md border border-dashed border-line-strong px-1.5 py-0.5 font-mono text-xs font-semibold">{c.code}</span> },
    { key: 'name', header: 'Promotion', cell: (c) => <><b className="block font-semibold">{c.name}</b><span className="text-xs text-ink-faint">{c.product} · {c.discount}</span></> },
    { key: 'used', header: 'Redemptions', align: 'right', cell: (c) => <span className="font-mono">{c.used.toLocaleString()}{c.limit ? ` / ${c.limit.toLocaleString()}` : ''}</span>, hideOn: 'md' },
    { key: 'budget', header: 'Budget used', cell: (c) => <div className="w-36"><div className="flex justify-between text-[11px] text-ink-faint"><span>{npr(c.spent, { compact: true })}</span><span>{npr(c.budget, { compact: true })}</span></div><Progress value={(c.spent / c.budget) * 100} tone={c.spent / c.budget > 0.85 ? 'rhodo' : 'marigold'} className="mt-1" /></div>, hideOn: 'lg' },
    { key: 'ends', header: 'Ends', cell: (c) => <span className="text-ink-soft">{c.ends}</span>, hideOn: 'sm' },
    { key: 'status', header: 'Status', cell: (c) => <Status>{c.status}</Status> },
  ];
  return (
    <>
      <PageHeader title="Promotions & offers" crumbs={['Money']} sub="Coupons are enforced by the pricing engine with budgets and per-customer limits. Offer content lives in the CMS." actions={<Button size="sm" variant="brand" onClick={() => setCreate(true)}><Plus className="h-3.5 w-3.5" />New coupon</Button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Discount given · 30 d" value={npr(1_517_000, { compact: true })} delta={14.1} /><Kpi label="Bookings with a coupon" value="18%" delta={2.2} /><Kpi label="Incremental GMV (est.)" value={npr(6_900_000, { compact: true })} hint="Holdout comparison" /><Kpi label="Blocked abuse attempts" value="37" hint="Velocity & device rules" />
      </div>
      <Card pad={false}><DataTable rows={COUPONS} columns={cols} rowKey={(c) => c.code} /></Card>
      <Drawer open={create} onClose={() => setCreate(false)} title="New coupon" subtitle="Pricing engine rule" footer={<><Button variant="ghost" onClick={() => setCreate(false)}>Cancel</Button><Button variant="brand" onClick={() => { setCreate(false); toast({ tone: 'success', title: 'Coupon saved as draft (demo)' }); }}>Save draft</Button></>}>
        <div className="space-y-4">
          <Field label="Code" hint="Uppercase letters and numbers"><Input defaultValue="LOSAR15" className="font-mono" /></Field>
          <Field label="Internal name"><Input defaultValue="Losar mountain flights" /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Discount type"><Select><option>Percent of base fare</option><option>Fixed amount</option></Select></Field><Field label="Value"><Input defaultValue="15" /></Field></div>
          <Field label="Products"><Select><option>Domestic flights</option><option>All products</option><option>Bus</option><option>Hotels</option></Select></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Total budget (NPR)"><Input defaultValue="1,000,000" /></Field><Field label="Per customer"><Input defaultValue="1" /></Field></div>
          <div className="grid grid-cols-2 gap-3"><Field label="Starts"><Input type="date" /></Field><Field label="Ends"><Input type="date" /></Field></div>
          <Notice tone="info">The pricing engine never lets a coupon push a fare below the supplier net fare.</Notice>
        </div>
      </Drawer>
    </>
  );
}

/* ================================================================== reports */

export function Reports() {
  const toast = useToast();
  const [tab, setTab] = useState<'sales' | 'funnel' | 'products' | 'scheduled'>('sales');
  const [range, setRange] = useState('30');
  return (
    <>
      <PageHeader title="Reports & analytics" crumbs={['Overview']} sub="Sales, conversion, product and margin reporting. First-party analytics only, respecting opt-outs."
        actions={<><Segmented size="sm" value={range} onChange={setRange} items={[{ value: '7', label: '7 d' }, { value: '30', label: '30 d' }, { value: '90', label: '90 d' }]} /><Button size="sm" variant="dark" onClick={() => toast({ tone: 'success', title: 'Report CSV exported (demo)' })}><Download className="h-3.5 w-3.5" />CSV</Button></>} />
      <Tabs value={tab} onChange={setTab} items={[{ value: 'sales', label: 'Sales' }, { value: 'funnel', label: 'Funnel' }, { value: 'products', label: 'Products & margin' }, { value: 'scheduled', label: 'Scheduled reports' }]} />
      <div className="mt-6">
        {tab === 'sales' && (
          <div className="grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2"><SectionHead title="Bookings by channel" sub="Daily" /><div className="mt-4"><AreaChart label="Bookings by channel" labels={DAYS30} series={[{ name: 'Consumer', data: KPI.bookings.map((b) => Math.round(b * 0.58)) }, { name: 'B2B', data: KPI.bookings.map((b) => Math.round(b * 0.32)) }, { name: 'API & storefronts', data: KPI.bookings.map((b) => Math.round(b * 0.1)) }]} height={260} /></div></Card>
            <Card><SectionHead title="By market" /><div className="mt-4"><BarChart horizontal label="GMV by market" data={[{ label: 'Nepal', value: 71_200_000 }, { label: 'India', value: 9_800_000, color: '#E99A16' }, { label: 'UK', value: 2_100_000, color: '#2F8FC4' }, { label: 'Germany', value: 1_600_000, color: '#5A52D5' }]} format={(v) => npr(v, { compact: true })} /></div></Card>
          </div>
        )}
        {tab === 'funnel' && (
          <div className="grid gap-6 xl:grid-cols-2">
            <Card><SectionHead title="Consumer funnel" sub="Anonymous first-party events, opted-out visitors excluded" /><div className="mt-5"><Funnel steps={[{ label: 'Searches', value: 182400 }, { label: 'Results viewed', value: 141900 }, { label: 'Product selected', value: 38200 }, { label: 'Checkout started', value: 14100 }, { label: 'Payment started', value: 8420 }, { label: 'Paid', value: 6190 }]} /></div></Card>
            <Card><SectionHead title="Biggest drop-off" sub="Product selected → checkout" /><div className="mt-4"><BarChart label="Drop-off reason" horizontal data={[{ label: 'Fare changed on revalidation', value: 31, color: '#D23B48' }, { label: 'Left at traveller details', value: 27, color: '#E99A16' }, { label: 'Payment method unavailable', value: 14 }, { label: 'Session expired', value: 9, color: '#6B7784' }]} format={(v) => `${v}%`} /></div><Notice tone="info" className="mt-5">Fonepay downtime accounts for most “payment method unavailable” today.</Notice></Card>
          </div>
        )}
        {tab === 'products' && (
          <Card pad={false}>
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint">{['Product', 'Bookings', 'GMV', 'Margin', 'Margin %', 'Trend'].map((h, i) => <th key={h} className={cx('px-4 py-3', i > 0 && 'text-right')}>{h}</th>)}</tr></thead>
              <tbody>{[['Domestic flights', 5420, 28_100_000, 0.031], ['International flights', 1180, 46_900_000, 0.018], ['Bus', 3904, 7_200_000, 0.06], ['Hotels', 1288, 12_400_000, 0.11], ['eSIM', 1022, 2_300_000, 0.184], ['Tours & activities', 214, 6_800_000, 0.09], ['Rentals', 102, 1_900_000, 0.1], ['Insurance', 890, 1_400_000, 0.22]].map(([p, b, g, m], i) => (
                <tr key={p as string} className="border-b border-line last:border-0 hover:bg-cloud"><td className="px-4 py-3 font-semibold">{p as string}</td><td className="px-4 py-3 text-right font-mono">{(b as number).toLocaleString()}</td><td className="px-4 py-3 text-right font-mono">{npr(g as number, { compact: true })}</td><td className="px-4 py-3 text-right font-mono">{npr((g as number) * (m as number), { compact: true })}</td><td className="px-4 py-3 text-right font-mono">{((m as number) * 100).toFixed(1)}%</td><td className="px-4 py-3"><div className="ml-auto w-20"><svg viewBox="0 0 100 24" className="h-6 w-20"><polyline fill="none" stroke="#138A85" strokeWidth="2" points={series(i + 20, 12, 10, 0.4).map((v, j) => `${(j / 11) * 100},${24 - v}`).join(' ')} /></svg></div></td></tr>
              ))}</tbody>
            </table>
          </Card>
        )}
        {tab === 'scheduled' && (
          <div className="space-y-3">
            {[['Daily sales by product', 'Daily 07:00 · finance@yatrahyve.test', 'Active'], ['Weekly agency performance', 'Mondays · ops-leads@yatrahyve.test', 'Active'], ['Monthly margin by supplier', '1st of month · cfo@yatrahyve.test', 'Paused']].map(([t, s, st]) => (
              <Card key={t} className="flex flex-wrap items-center gap-4"><CalendarClock className="h-5 w-5 text-brand-600" /><div className="flex-1"><b className="block">{t}</b><span className="text-sm text-ink-faint">{s}</span></div><Status>{st}</Status><Button size="sm" variant="ghost"><Mail className="h-4 w-4" />Send now</Button></Card>
            ))}
            <Notice tone="info">Scheduled reports can only be sent to people inside the organisation.</Notice>
          </div>
        )}
      </div>
    </>
  );
}

/* ================================================================== access */

export function Access() {
  const toast = useToast();
  const [tab, setTab] = useState<'staff' | 'roles'>('staff');
  const [role, setRole] = useState<(typeof ROLES)[number]>('Operations Manager');
  const [invite, setInvite] = useState(false);
  const granted = (r: string, perm: string) => r === 'Super Admin' || (r === 'Read-only Auditor' ? perm === 'View' : r === 'Finance' ? /Payments|Refunds|Pricing|Reports|Agencies/.test(perm) || perm === 'View' : r === 'Operations Manager' ? !/Configure|Manage roles|Manage credentials/.test(perm) : r === 'Operations Agent' ? /View|Operate/.test(perm) : /View/.test(perm));
  return (
    <>
      <PageHeader title="Users, roles & permissions" crumbs={['Platform']} sub="Least privilege by default. Sensitive actions also need a second approver." actions={<Button size="sm" variant="brand" onClick={() => setInvite(true)}><Plus className="h-3.5 w-3.5" />Invite staff</Button>} />
      <Tabs value={tab} onChange={setTab} items={[{ value: 'staff', label: 'Staff', count: STAFF.length }, { value: 'roles', label: 'Roles & permissions', count: ROLES.length }]} />
      {tab === 'staff' ? (
        <Card pad={false} className="mt-6">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-line text-left text-[11px] font-bold uppercase tracking-wider text-ink-faint"><th className="px-4 py-3">Person</th><th className="px-4 py-3">Role</th><th className="hidden px-4 py-3 md:table-cell">MFA</th><th className="hidden px-4 py-3 sm:table-cell">Last active</th><th className="px-4 py-3">Status</th></tr></thead>
            <tbody>{STAFF.map((s) => (
              <tr key={s.email} className="border-b border-line last:border-0"><td className="px-4 py-3"><span className="flex items-center gap-2.5"><Avatar name={s.name} size={28} /><span><b className="block">{s.name}</b><span className="text-xs text-ink-faint">{s.email}</span></span></span></td><td className="px-4 py-3"><Select defaultValue={s.role} className="h-8 w-48 rounded-lg text-[13px]" aria-label={`Role for ${s.name}`}>{ROLES.map((r) => <option key={r}>{r}</option>)}</Select></td><td className="hidden px-4 py-3 md:table-cell">{s.mfa ? <Badge tone="success"><ShieldCheck className="h-3 w-3" />On</Badge> : <Badge tone="warning">Off</Badge>}</td><td className="hidden px-4 py-3 text-ink-soft sm:table-cell">{s.last}</td><td className="px-4 py-3"><Status>{s.status}</Status></td></tr>
            ))}</tbody>
          </table>
        </Card>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[240px_1fr]">
          <ul className="space-y-1">{ROLES.map((r) => <li key={r}><button onClick={() => setRole(r)} className={cx('flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-semibold', role === r ? 'bg-white ring-1 ring-line' : 'text-ink-soft hover:bg-white/60')}>{r}<span className="text-xs font-normal text-ink-faint">{STAFF.filter((s) => s.role === r).length}</span></button></li>)}</ul>
          <Card pad={false}>
            <div className="flex items-center justify-between border-b border-line p-4"><div><b>{role}</b><p className="text-xs text-ink-faint">{role === 'Super Admin' ? 'Everything. Keep to two people.' : 'Changes apply at the user’s next request.'}</p></div><Button size="sm" variant="brand" disabled={role === 'Super Admin'} onClick={() => toast({ tone: 'success', title: 'Role saved (demo)' })}>Save role</Button></div>
            <div className="divide-y divide-line">
              {PERMISSIONS.map(([area, perms]) => (
                <div key={area} className="grid gap-3 p-4 sm:grid-cols-[160px_1fr]">
                  <p className="text-sm font-bold">{area}</p>
                  <div className="flex flex-wrap gap-2">{perms.map((p) => { const on = granted(role, p); return <span key={p} className={cx('inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-semibold ring-1', on ? 'bg-brand-50 text-brand-800 ring-brand-200' : 'bg-white text-ink-faint ring-line')}>{on ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}{p}</span>; })}</div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
      <Modal open={invite} onClose={() => setInvite(false)} title="Invite staff" footer={<><Button variant="ghost" onClick={() => setInvite(false)}>Cancel</Button><Button variant="brand" onClick={() => { setInvite(false); toast({ tone: 'success', title: 'Invitation created (demo)', body: 'No email was sent.' }); }}>Send invite</Button></>}>
        <div className="space-y-4"><Field label="Work email"><Input placeholder="name@yatrahyve.test" /></Field><Field label="Role"><Select>{ROLES.map((r) => <option key={r}>{r}</option>)}</Select></Field><Notice tone="info">MFA is required on first sign-in for every staff role.</Notice></div>
      </Modal>
    </>
  );
}

/* ================================================================== audit */

export function Audit() {
  const [q, setQ] = useState('');
  const [area, setArea] = useState('All');
  const rows = AUDIT.filter((a) => (area === 'All' || a.area === area) && (!q || (a.who + a.what).toLowerCase().includes(q.toLowerCase())));
  return (
    <>
      <PageHeader title="Audit log" crumbs={['Platform']} sub="Append-only record of every staff and system action. Retained for 7 years." />
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 p-3"><div className="min-w-56 flex-1"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Who or what…" icon={<Search className="h-4 w-4" />} className="h-9 rounded-lg" /></div><Select value={area} onChange={(e) => setArea(e.target.value)} className="h-9 w-44 rounded-lg" aria-label="Area">{['All', 'booking', 'refund', 'finance', 'pricing', 'agency', 'supplier', 'access', 'job'].map((x) => <option key={x}>{x}</option>)}</Select></div>
        <ol className="divide-y divide-line border-t border-line">
          {rows.map((a) => (
            <li key={a.id} className="flex items-center gap-4 px-4 py-3 text-[13px]">
              {a.who === 'System' ? <span className="flex h-7 w-7 items-center justify-center rounded-full bg-night text-[10px] font-bold text-white">SYS</span> : <Avatar name={a.who} size={28} />}
              <span className="min-w-0 flex-1"><b>{a.who}</b> <span className="text-ink-soft">{a.what.charAt(0).toLowerCase() + a.what.slice(1)}</span></span>
              <Badge>{a.area}</Badge>
              <span className="hidden font-mono text-[11px] text-ink-faint md:block">{a.ip}</span>
              <span className="w-32 text-right text-xs text-ink-faint">{a.at}</span>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}

/* ================================================================== system */

export function SystemConfig() {
  const toast = useToast();
  const [sec, setSec] = useState('general');
  const [flags, setFlags] = useState({ intl: true, esim: true, rides: false, storefronts: true, nepali: true, maintenance: false, holdRelease: true });
  const sections = [['general', 'General', Wrench], ['markets', 'Markets & currencies', Globe2], ['payments', 'Payment methods', ShieldCheck], ['notifications', 'Notifications', Mail], ['flags', 'Feature flags', Check]] as const;
  const row = (label: string, sub: string, k: keyof typeof flags) => (
    <div className="flex items-center justify-between gap-6 py-4"><div><p className="text-sm font-semibold">{label}</p><p className="text-xs text-ink-faint">{sub}</p></div><Switch label={label} checked={flags[k]} onChange={(v) => setFlags({ ...flags, [k]: v })} /></div>
  );
  return (
    <>
      <PageHeader title="System configuration" crumbs={['Platform']} sub="Platform-wide settings. Each save is versioned and audited." actions={<Button size="sm" variant="brand" onClick={() => toast({ tone: 'success', title: 'Configuration saved (demo)' })}>Save changes</Button>} />
      {flags.maintenance && <Notice tone="warning" title="Maintenance mode is on" className="mb-6">Customers see a maintenance page; agencies and the API get 503. Staff can still sign in.</Notice>}
      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <nav className="flex gap-1 overflow-x-auto lg:flex-col">{sections.map(([k, l, I]) => <button key={k} onClick={() => setSec(k)} className={cx('flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-semibold', sec === k ? 'bg-white ring-1 ring-line' : 'text-ink-soft hover:bg-white/60')}><I className="h-4 w-4" />{l}</button>)}</nav>
        <Card>
          {sec === 'general' && <div className="grid max-w-2xl gap-5 sm:grid-cols-2"><Field label="Platform name"><Input defaultValue="YatraHyve" /></Field><Field label="Support email"><Input defaultValue="support@yatrahyve.test" /></Field><Field label="Default time zone"><Select><option>Asia/Kathmandu (UTC+05:45)</option></Select></Field><Field label="Hold timeout (minutes)"><Input defaultValue="20" /></Field><div className="sm:col-span-2 divide-y divide-line">{row('Maintenance mode', 'Pause bookings everywhere', 'maintenance')}{row('Auto-release expired holds', 'Background job every minute', 'holdRelease')}</div></div>}
          {sec === 'markets' && <div className="space-y-3">{[['Nepal', 'NPR', 'English, नेपाली', 'eSewa, Khalti, Fonepay, cards, bank'], ['India', 'INR', 'English', 'UPI, cards'], ['Rest of world', 'USD', 'English', 'Cards']].map(([m, c, l, p]) => <div key={m} className="flex flex-wrap items-center gap-4 rounded-xl p-4 ring-1 ring-line"><Globe2 className="h-5 w-5 text-brand-600" /><div className="flex-1"><b className="block">{m}</b><span className="text-xs text-ink-faint">{c} · {l} · {p}</span></div><Status>Active</Status><Button size="xs">Edit</Button></div>)}</div>}
          {sec === 'payments' && <div className="divide-y divide-line">{[['eSewa', 'Operational'], ['Khalti', 'Operational'], ['Fonepay QR', 'Down'], ['Cards · NIC Asia', 'Operational'], ['Bank transfer', 'Operational'], ['Agency wallet', 'Operational']].map(([n, s]) => <div key={n} className="flex items-center justify-between py-4"><span className="flex items-center gap-3"><b className="text-sm">{n}</b><Status>{s}</Status></span><Switch label={n} checked={s !== 'Down'} onChange={() => toast({ tone: 'info', title: `${n} toggled (demo)` })} /></div>)}</div>}
          {sec === 'notifications' && <div className="space-y-3">{['Booking confirmed', 'Ticket issued', 'Schedule change', 'Refund processed', 'Agency approved', 'Password reset code'].map((t) => <div key={t} className="flex items-center gap-4 rounded-xl p-4 ring-1 ring-line"><Mail className="h-4 w-4 text-ink-faint" /><span className="flex-1 text-sm font-semibold">{t}</span><Badge tone="brand">Email</Badge><Badge tone="info">SMS</Badge><Button size="xs" variant="ghost">Edit template</Button></div>)}</div>}
          {sec === 'flags' && <div className="max-w-2xl divide-y divide-line">{row('International flights', 'Search and booking on web, app and B2B', 'intl')}{row('Travel eSIM', 'Airalo catalogue', 'esim')}{row('Agency storefronts', 'White-label B2B2C sites', 'storefronts')}{row('Nepali language', 'नेपाली UI on consumer and Business', 'nepali')}{row('Rides (concept)', 'No supplier integrated — keep off', 'rides')}</div>}
        </Card>
      </div>
    </>
  );
}
