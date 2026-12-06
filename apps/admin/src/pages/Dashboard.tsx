import { PRODUCT_LABELS, type Channel, type DashboardPerformance, type ProductType, type TravelLine } from '@yatrahyve/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Armchair, BadgeCheck, Ban, CalendarClock, CheckCircle2, CircleDollarSign, Plane, PlaneTakeoff, RefreshCw, Ticket, XCircle } from 'lucide-react';
import { addDaysISO, todayNPT } from '../lib/dates';
import { ago, d, get, npr, nprCompact } from '../api';
import { AreaChart, BarChart, Donut, HBarList, SERIES, STATUS_COLORS, Sparkline } from '../components/charts';
import { Btn, DataTable, ErrorNote, Loading, PageHeader, Panel, StatCard, Status, Tabs } from '../ui';
import { useAdmin } from '../context';

export interface Dash {
  totals: Record<string, number>;
  byStatus: Record<string, number>;
  revenue: {
    today: { gross: number; count: number };
    last30Days: { gross: number; count: number };
    ticketedNetFare30d: number;
    serviceFees30d: number;
    platformRevenue30d: number;
    daily: { day: string; amount: number; count: number }[];
  };
  /** Demo extension; live falls back to verified payments per day. */
  bookingsDaily?: { day: string; count: number; ticketed: number }[];
  /** 3.2: sales, commissions and supplier performance; null without report.view. */
  performance?: DashboardPerformance | null;
}

export interface BookingRow {
  id?: string;
  reference: string;
  productType?: ProductType;
  channel?: Channel;
  status: string;
  pnr: string | null;
  contactName: string;
  totalAmount: number;
  createdAt: string;
  adults: number;
  children: number;
  tripType?: string;
  segments: { flightNumber: string; origin: string; destination: string; departureDate: string; departureTime: string | null }[];
  // Extended fields (returned by the current API; older deployments may omit them)
  airline?: string;
  contactEmail?: string;
  customerId?: string;
  paymentStatus?: string;
  ticketStatus?: string;
  holdExpiresAt?: string | null;
  ticketNumbers?: string[];
  gateway?: string | null;
  /** 3.1: product-neutral route, date and carrier (airline or bus operator). */
  travel?: TravelLine | null;
}

/** A row's route in words: "KTM → PKR", or for a stay (6.4) "Hotel, City". */
export function routeText(t: TravelLine, names = true): string {
  if (t.stay) return `${t.stay.hotel}, ${t.stay.city}`;
  if (t.tour) return `${t.tour.title}, ${t.tour.destination}`;
  if (t.insurance) return `${t.insurance.plan} insurance, ${t.insurance.zone}`;
  return names ? `${t.originName ?? t.origin} → ${t.destinationName ?? t.destination}` : `${t.origin} ${t.roundTrip ? '⇄' : '→'} ${t.destination}`;
}

/** The travel line of a row, falling back to the first flight segment for older data. */
export function travelOfRow(r: BookingRow): TravelLine | null {
  if (r.travel !== undefined) return r.travel;
  const s = r.segments[0];
  return s ? { origin: s.origin, originName: null, destination: s.destination, destinationName: null, departureDate: s.departureDate, departureTime: s.departureTime, carrier: r.airline ?? null, detail: s.flightNumber, roundTrip: r.segments.length > 1 } : null;
}

const short = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const pct = (a: number, b: number) => (b ? ((a - b) / b) * 100 : null);

export function DashboardPage() {
  const { demo } = useAdmin();
  const [dash, setDash] = useState<Dash | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [recent, setRecent] = useState<BookingRow[] | null>(null);
  const [departing, setDeparting] = useState<BookingRow[] | null>(null);
  const [depDay, setDepDay] = useState<'today' | 'tomorrow'>('today');
  const [txns, setTxns] = useState<any[] | null>(null);
  const [updated, setUpdated] = useState<Date | null>(null);

  const load = () => {
    get<Dash>('/dashboard')
      .then((x) => {
        setDash(x);
        setUpdated(new Date());
      })
      .catch((e) => setErr(e.message));
    get('/bookings?pageSize=6').then((r) => setRecent(r.bookings)).catch(() => setRecent([]));
    get('/payments?pageSize=6').then((r) => setTxns(r.payments)).catch(() => setTxns([]));
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    setDeparting(null);
    const day = depDay === 'today' ? todayNPT() : addDaysISO(todayNPT(), 1);
    get(`/bookings?status=TICKETED&travelDate=${day}&pageSize=8`).then((r) => setDeparting(r.bookings)).catch(() => setDeparting([]));
  }, [depDay]);

  if (err) return <ErrorNote msg={err} />;
  if (!dash) return <Loading rows={8} />;
  const s = dash.byStatus;
  const n = (...k: string[]) => k.reduce((a, x) => a + (s[x] ?? 0), 0);
  const t = dash.totals;
  const trend = dash.bookingsDaily ?? dash.revenue.daily.map((x) => ({ day: x.day, count: x.count, ticketed: x.count }));
  const half = Math.floor(trend.length / 2);
  const recentHalf = trend.slice(half).reduce((a, x) => a + x.count, 0);
  const prevHalf = trend.slice(0, half).reduce((a, x) => a + x.count, 0);
  const rev = dash.revenue.daily;
  const revLast7 = rev.slice(-7).reduce((a, x) => a + x.amount, 0);
  const revPrev7 = rev.slice(0, 7).reduce((a, x) => a + x.amount, 0);

  const slices = [
    { label: 'Ticketed', value: n('TICKETED'), color: STATUS_COLORS.success },
    { label: 'Awaiting payment', value: n('RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'), color: STATUS_COLORS.warning },
    { label: 'Reserving / issuing', value: n('PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING'), color: STATUS_COLORS.info },
    { label: 'Cancelled / refunded', value: n('CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'), color: '#7C5CC4' },
    { label: 'Expired', value: n('EXPIRED'), color: STATUS_COLORS.neutral },
    { label: 'Failed', value: n('FAILED', 'TICKETING_FAILED'), color: STATUS_COLORS.danger },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Operations overview"
        subtitle={`Buddha Air bookings across YatraHyve · updated ${updated ? updated.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}`}
        actions={
          <>
            <Btn variant="secondary" onClick={load}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Btn>
            <Link to="/reports">
              <Btn>
                Reports <ArrowRight className="h-4 w-4" />
              </Btn>
            </Link>
          </>
        }
      />

      {(t.failed > 0 || t.paidAwaitingTicket > 0) && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rhodo-100 bg-rhodo-50 px-4 py-3 text-sm text-rhodo-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="flex-1">
            <b>{n('TICKETING_FAILED')}</b> paid booking{n('TICKETING_FAILED') === 1 ? '' : 's'} failed ticket issuance and <b>{t.paidAwaitingTicket}</b> {t.paidAwaitingTicket === 1 ? 'is' : 'are'} waiting for the airline. Customers have paid — resolve these first.
          </span>
          <Link to="/tickets" className="font-bold underline">
            Open ticket queue
          </Link>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Total bookings" value={t.bookings.toLocaleString()} icon={<Plane className="h-4 w-4" />} delta={pct(recentHalf, prevHalf)} hint="vs prior period" to="/bookings" spark={<Sparkline values={trend.map((x) => x.count)} />} />
        <StatCard label="Today’s bookings" value={t.today} icon={<CalendarClock className="h-4 w-4" />} tone="info" hint={`${dash.revenue.today.count} paid today`} to={`/bookings`} />
        <StatCard label="Confirmed bookings" value={n('PAYMENT_SUCCESS', 'TICKET_ISSUANCE_PENDING', 'TICKETED').toLocaleString()} icon={<BadgeCheck className="h-4 w-4" />} tone="success" hint="paid & confirmed" />
        <StatCard label="Pending reservations" value={n('PASSENGER_DETAILS_SUBMITTED', 'RESERVATION_PENDING', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED')} icon={<Armchair className="h-4 w-4" />} tone="warning" hint="held, awaiting payment" to="/reservations" />
        <StatCard label="Ticketed" value={n('TICKETED').toLocaleString()} icon={<Ticket className="h-4 w-4" />} tone="success" hint={`${t.paidAwaitingTicket} issuing now`} to="/tickets" />
        <StatCard label="Cancelled" value={n('CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED')} icon={<Ban className="h-4 w-4" />} tone="neutral" hint={`${n('CANCELLATION_REQUESTED')} requests open`} to="/bookings?status=CANCELLATION_REQUESTED" />
        <StatCard label="Failed" value={t.failed} icon={<XCircle className="h-4 w-4" />} tone="danger" hint={`${t.apiFailures24h} API errors (24 h)`} to="/bookings?status=TICKETING_FAILED" />
        <StatCard label="Revenue · 30 days" value={nprCompact(dash.revenue.last30Days.gross)} icon={<CircleDollarSign className="h-4 w-4" />} tone="brand" delta={pct(revLast7, revPrev7)} hint="7-day trend" to="/reports" />
      </div>

      {dash.performance && <Performance p={dash.performance} />}

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Panel title="Booking trends" subtitle={dash.bookingsDaily ? 'Bookings created per day · last 30 days' : 'Verified payments per day · last 14 days'}>
          <AreaChart data={trend.map((x) => ({ label: short(x.day), value: x.count }))} ariaLabel="Bookings per day" format={(v) => Math.round(v).toString()} />
        </Panel>
        <Panel title="Booking status distribution" subtitle={`${t.bookings.toLocaleString()} bookings, all time`}>
          <Donut data={slices} ariaLabel="Bookings by status" center={<><span className="text-xl font-extrabold tabular text-ink">{Math.round((n('TICKETED') / Math.max(1, t.bookings)) * 100)}%</span><span className="text-[10px] text-ink-faint">ticketed</span></>} />
        </Panel>
      </div>

        <Panel title="Revenue" subtitle="Verified payments">
          <div className="grid gap-5 lg:grid-cols-[minmax(0,320px)_1fr] lg:items-center">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {[
              ['Today', npr(dash.revenue.today.gross)],
              ['30 days', npr(dash.revenue.last30Days.gross)],
              ['Net fare owed to airline (30d)', npr(dash.revenue.ticketedNetFare30d)],
              ['YatraHyve revenue (30d)', npr(dash.revenue.platformRevenue30d)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-cloud p-3 ring-1 ring-line">
                <dt className="text-[11px] font-semibold text-ink-faint">{k}</dt>
                <dd className="mt-0.5 font-extrabold tabular text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          <BarChart data={rev.map((x) => ({ label: short(x.day), value: x.amount }))} ariaLabel="Revenue per day, last 14 days" format={(v) => nprCompact(v).replace('NPR ', '')} highlightLast height={190} />
          </div>
        </Panel>

      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Recent bookings" actions={<Link to="/bookings" className="text-xs font-bold text-brand-700">View all →</Link>} flush>
          {!recent ? (
            <Loading />
          ) : (
            <DataTable
              rows={recent}
              rowKey={(r) => r.reference}
              cardTitle={(r) => r.reference}
              columns={[
                { key: 'ref', label: 'Booking', hideOnCard: true, render: (r) => <Link to={`/bookings/${r.reference}`} className="font-bold text-brand-700">{r.reference}</Link> },
                { key: 'cust', label: 'Customer', render: (r) => r.contactName },
                { key: 'route', label: 'Route', render: (r) => { const t = travelOfRow(r); return t ? routeText(t) : '—'; } },
                { key: 'amt', label: 'Amount', className: 'text-right', render: (r) => <span className="tabular">{npr(r.totalAmount)}</span> },
                { key: 'st', label: 'Status', render: (r) => <Status s={r.status} /> },
                { key: 'at', label: 'Created', render: (r) => <span className="text-ink-faint">{ago(r.createdAt)}</span> },
              ]}
            />
          )}
        </Panel>
        <Panel title="Recent transactions" actions={<Link to="/payments" className="text-xs font-bold text-brand-700">All payments →</Link>} flush>
          {!txns ? (
            <Loading />
          ) : (
            <ul className="divide-y divide-line">
              {txns.map(({ payment: p, reference }: any) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${p.status === 'SUCCESS' ? 'bg-emerald-50 text-emerald-700' : p.status === 'FAILED' ? 'bg-rhodo-50 text-rhodo-600' : 'bg-marigold-50 text-marigold-700'}`}>
                    {p.status === 'SUCCESS' ? <CheckCircle2 className="h-4 w-4" /> : p.status === 'FAILED' ? <XCircle className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <Link to={`/bookings/${reference}`} className="font-bold text-ink hover:text-brand-700">
                      {reference}
                    </Link>
                    <span className="block truncate text-xs capitalize text-ink-faint">
                      {p.gateway} · {d(p.createdAt)} · {ago(p.createdAt)}
                    </span>
                  </span>
                  <span className="font-bold tabular text-ink">{npr(p.verifiedAmount ?? p.amount)}</span>
                  <Status s={p.status} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div>
        <Panel
          title="Upcoming departures"
          subtitle="Ticketed passengers travelling soon"
          flush
          actions={<Tabs value={depDay} onChange={setDepDay} tabs={[{ value: 'today', label: 'Today' }, { value: 'tomorrow', label: 'Tomorrow' }]} />}
        >
          {!departing ? (
            <Loading />
          ) : departing.length === 0 ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-ink-faint">
              <PlaneTakeoff className="h-4 w-4" /> No ticketed departures {depDay}.
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {departing.map((b) => {
                const seg = b.segments.find((x) => x.departureDate === (depDay === 'today' ? todayNPT() : addDaysISO(todayNPT(), 1)));
                const t = travelOfRow(b);
                const sg = seg ? { departureTime: seg.departureTime, flightNumber: seg.flightNumber, origin: seg.origin, destination: seg.destination } : { departureTime: t?.departureTime, flightNumber: b.productType === 'BUS' ? 'Bus' : t?.detail, origin: t?.originName ?? t?.origin, destination: t?.destinationName ?? t?.destination, stay: t?.stay ?? null, tour: t?.tour ?? null, insurance: t?.insurance ?? null };
                return (
                  <li key={b.reference}>
                    <Link to={`/bookings/${b.reference}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-cloud">
                      <span className="w-12 text-sm font-extrabold tabular text-ink">{sg?.departureTime ?? '—'}</span>
                      <span className="rounded-md bg-brand-50 px-1.5 py-0.5 text-[11px] font-bold text-brand-800">{sg?.flightNumber}</span>
                      <span className="flex-1 truncate text-sm text-ink">
                        {'stay' in sg && sg.stay ? `${sg.stay.hotel}, ${sg.stay.city}` : 'tour' in sg && sg.tour ? `${sg.tour.title}, ${sg.tour.destination}` : 'insurance' in sg && sg.insurance ? `${sg.insurance.plan} insurance, ${sg.insurance.zone}` : `${sg?.origin} → ${sg?.destination}`} · {b.contactName}
                      </span>
                      <span className="text-xs text-ink-faint">{b.adults + b.children} pax</span>
                      <span className="hidden font-mono text-xs text-ink-faint sm:inline">{b.pnr}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
      {demo && <p className="text-center text-xs text-ink-faint">All figures on this screen are generated demo data.</p>}
    </div>
  );
}

const pctf = (n: number | null) => (n == null ? '—' : `${(n * 100).toFixed(1)}%`);

/** Sales performance for staff with report.view: today, 7 and 30 days, by product and supplier. */
function Performance({ p }: { p: DashboardPerformance }) {
  const [win, setWin] = useState<'day' | 'week' | 'month'>('week');
  const m = p[win];
  const days = { day: 1, week: 7, month: 30 }[win];
  const link = { day: `/reports?range=custom&from=${todayNPT()}&to=${todayNPT()}`, week: '/reports?range=7d', month: '/reports' }[win];
  return (
    <section className="space-y-3" aria-labelledby="perf-h">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="perf-h" className="text-base font-bold">
          Sales performance
        </h2>
        <Tabs
          value={win}
          onChange={(v) => setWin(v as typeof win)}
          tabs={[
            { value: 'day', label: 'Today' },
            { value: 'week', label: '7 days' },
            { value: 'month', label: '30 days' },
          ]}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        <StatCard label="Gross booking value" value={nprCompact(m.gbv)} icon={<CircleDollarSign className="h-4 w-4" />} tone="brand" hint={`${m.sold} sold · ${days === 1 ? 'today' : `${days} days`}`} to={link} />
        <StatCard label="Net revenue" value={nprCompact(m.netRevenue)} tone="success" hint={`margin ${pctf(m.margin)}`} to={link} />
        <StatCard label="Commissions" value={nprCompact(m.supplierCommission + m.agencyCommission)} tone="info" hint={`supplier ${nprCompact(m.supplierCommission)} · agency ${nprCompact(m.agencyCommission)}`} />
        <StatCard label="Conversion" value={pctf(m.conversion)} tone="neutral" hint={`${m.sold} of ${m.bookings} bookings`} />
        <StatCard label="Cancellation requests" value={m.cancellations} icon={<Ban className="h-4 w-4" />} tone="warning" hint={`${pctf(m.cancellationRate)} of sold`} to="/cancellations" />
        <StatCard label="Refunds pending" value={p.pendingRefunds.count} tone="danger" hint={`${nprCompact(p.pendingRefunds.amount)} awaiting Finance`} to="/refunds" />
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr_1fr]">
        <Panel title="Gross booking value" subtitle="Sold bookings per day · last 30 days">
          <BarChart data={p.monthly.map((x) => ({ label: short(x.bucket), value: x.gbv }))} ariaLabel="Gross booking value per day" format={(v) => nprCompact(v).replace('NPR ', '')} height={180} />
        </Panel>
        <Panel title="Revenue by product" subtitle="Last 30 days">
          {p.products.length ? (
            <HBarList rows={p.products.map((x) => ({ key: x.key, label: PRODUCT_LABELS[x.key as ProductType] ?? x.label, value: Math.round(x.gbv), sub: `net ${nprCompact(x.netRevenue)}` }))} format={(v) => nprCompact(v)} />
          ) : (
            <p className="text-sm text-ink-faint">No sales yet.</p>
          )}
        </Panel>
        <Panel title="Supplier performance" subtitle="Last 30 days" actions={<Link to="/reports?tab=suppliers" className="text-xs font-bold text-brand-700">All</Link>}>
          {p.suppliers.length ? (
            <ul className="space-y-2 text-sm">
              {p.suppliers.slice(0, 5).map((x, i) => (
                <li key={x.provider} className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: SERIES[i % SERIES.length] }} />
                  <span className="min-w-0 flex-1 truncate font-semibold">{x.name}</span>
                  <span className="text-xs text-ink-faint" title="Paid bookings ticketed">{pctf(x.ticketingSuccessRate)} issued</span>
                  <span className="w-20 text-right font-semibold tabular">{nprCompact(x.gbv)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-faint">No supplier activity yet.</p>
          )}
        </Panel>
      </div>
    </section>
  );
}
