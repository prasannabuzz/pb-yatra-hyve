import { AuditLogPage } from './pages/Audit';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Lock, ShieldCheck } from 'lucide-react';
import { Logo } from '@yatrahyve/ui';
import { ApiError, get, post } from './api';
import type { Permission } from '@yatrahyve/shared';
import { ApprovalsPage, RolesPage, StaffPage } from './pages/Access';
import { AdminCtx, type Admin } from './context';
import { Shell } from './components/Shell';
import { Btn, ErrorNote } from './ui';
import { DashboardPage } from './pages/Dashboard';
import { BookingsPage } from './pages/Bookings';
import { BookingDetailPage } from './pages/BookingDetail';
import { ReservationsPage, TicketsPage } from './pages/Queues';
import { PaymentsPage } from './pages/Payments';
import { CustomerDetailPage, CustomersPage } from './pages/Customers';
import { AgenciesPage, AgencyDetailPage } from './pages/Agencies';
import { SuppliersPage } from './pages/Suppliers';
import { PricingPage } from './pages/Pricing';
import { CouponsPage } from './pages/Coupons';
import { LedgerPage, TopupsPage, WalletDetailPage, WalletsPage } from './pages/Finance';
import { BankTransfersPage, PaymentMethodsPage } from './pages/PaymentMethods';
import { ReportsPage } from './pages/Reports';
import { AnalyticsPage } from './pages/Analytics';
import { JobsPage, NotificationsPage } from './pages/Notifications';
import { SystemPage } from './pages/Other';
import { InvoicesPage, PayablesPage, ReconciliationPage, RefundsPage } from './pages/FinanceOps';
import { ProductsPage } from './pages/Products';
import { MarketsPage } from './pages/Markets';
import { ApiClientsPage } from './pages/ApiClients';
import { DistributionPage } from './pages/Distribution';
import { StorefrontsPage } from './pages/Storefronts';
import { AgencyGroupsPage } from './pages/AgencyHierarchy';
import { EsimPage } from './pages/Esim';
import { TourPackagePage, ToursPage } from './pages/Tours';
import { RentalsPage } from './pages/Rentals';
import { ExchangeRatesPage } from './pages/ExchangeRates';
import { SupportQueuePage, SupportSlaPage, SupportTicketPage } from './pages/Support';
import { CancellationsPage } from './pages/BookingOps';

function Login({ onDone }: { onDone: (a: Admin) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      onDone((await post<{ admin: Admin }>('/auth/login', { email, password })).admin);
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid min-h-screen bg-brand-950 lg:grid-cols-[1fr_480px]">
      <div className="relative hidden overflow-hidden lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(244,180,60,0.18),transparent_45%),radial-gradient(circle_at_80%_80%,rgba(19,138,133,0.35),transparent_50%)]" />
        <div className="relative flex h-full flex-col justify-between p-12 text-white">
          <Logo light suffix={<span className="ml-1 text-xs font-bold uppercase tracking-[0.2em] text-brand-300">Operations</span>} />
          <div className="max-w-md">
            <p className="text-3xl font-extrabold leading-tight">Every reservation, payment and ticket — in one console.</p>
            <p className="mt-3 text-brand-200">Monitor Buddha Air bookings in real time, resolve ticketing issues and reconcile payments.</p>
          </div>
          <p className="text-xs text-brand-300">Authorised YatraHyve staff only.</p>
        </div>
      </div>
      <div className="flex items-center justify-center bg-white px-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <div className="lg:hidden">
            <Logo />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-ink">Staff sign-in</h1>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-soft">
              <ShieldCheck className="h-4 w-4 text-emerald-600" /> All actions are audited.
            </p>
          </div>
          <label className="block text-sm font-semibold text-ink-soft">
            Work email
            <input className="mt-1.5 h-11 w-full rounded-xl border border-line-strong px-3 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="block text-sm font-semibold text-ink-soft">
            Password
            <input className="mt-1.5 h-11 w-full rounded-xl border border-line-strong px-3 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <ErrorNote msg={err} />
          <Btn type="submit" loading={busy} className="h-11 w-full">
            <Lock className="h-4 w-4" /> Sign in
          </Btn>
        </form>
      </div>
    </div>
  );
}

/** The operations console. Rendered live by apps/admin and against demo data at /preview/admin. */
export function AdminApp({ demo = false }: { demo?: boolean }) {
  const [admin, setAdmin] = useState<Admin | null | undefined>(undefined);
  useEffect(() => {
    get<{ admin: Admin }>('/auth/me')
      .then((r) => setAdmin(r.admin))
      .catch(() => setAdmin(null));
    const onUnauth = () => setAdmin(null);
    window.addEventListener('admin:unauthorized', onUnauth);
    return () => window.removeEventListener('admin:unauthorized', onUnauth);
  }, []);
  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    if (!demo) setAdmin(null);
  }, [demo]);
  if (admin === undefined) return null;
  if (!admin) return <Login onDone={setAdmin} />;
  const can = (...perms: Permission[]) => perms.some((p) => admin.permissions.includes(p));
  return (
    <AdminCtx.Provider value={{ admin, can, demo }}>
      <Shell admin={admin} onLogout={logout}>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/bookings" element={<BookingsPage />} />
          <Route path="/bookings/:ref" element={<BookingDetailPage />} />
          <Route path="/reservations" element={<ReservationsPage />} />
          <Route path="/tickets" element={<TicketsPage />} />
          <Route path="/payments" element={<PaymentsPage />} />
          <Route path="/refunds" element={<RefundsPage />} />
          <Route path="/reconciliation" element={<ReconciliationPage />} />
          <Route path="/payables" element={<PayablesPage />} />
          <Route path="/exchange-rates" element={<ExchangeRatesPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/markets" element={<MarketsPage />} />
          <Route path="/esim" element={<EsimPage />} />
          <Route path="/tours" element={<ToursPage />} />
          <Route path="/tours/:id" element={<TourPackagePage />} />
          <Route path="/rentals" element={<RentalsPage />} />
          <Route path="/invoices" element={<InvoicesPage />} />
          <Route path="/cancellations" element={<CancellationsPage />} />
          <Route path="/support" element={<SupportQueuePage />} />
          <Route path="/support/sla" element={<SupportSlaPage />} />
          <Route path="/support/:ref" element={<SupportTicketPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/customers/:id" element={<CustomerDetailPage />} />
          <Route path="/agencies" element={<AgenciesPage />} />
          <Route path="/agencies/:id" element={<AgencyDetailPage />} />
          <Route path="/agency-groups" element={<AgencyGroupsPage />} />
          <Route path="/api-clients" element={<ApiClientsPage />} />
          <Route path="/distribution" element={<DistributionPage />} />
          <Route path="/storefronts" element={<StorefrontsPage />} />
          <Route path="/suppliers" element={<SuppliersPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/coupons" element={<CouponsPage />} />
          <Route path="/ledger" element={<LedgerPage />} />
          <Route path="/wallets" element={<WalletsPage />} />
          <Route path="/wallets/:agencyId" element={<WalletDetailPage />} />
          <Route path="/topups" element={<TopupsPage />} />
          <Route path="/bank-transfers" element={<BankTransfersPage />} />
          <Route path="/payment-methods" element={<PaymentMethodsPage />} />
          <Route path="/airlines" element={<Navigate to="/suppliers" replace />} />
          <Route path="/api-logs" element={<Navigate to="/suppliers?tab=logs" replace />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/jobs" element={<JobsPage />} />
          <Route path="/system" element={<SystemPage />} />
          <Route path="/users" element={<StaffPage />} />
          <Route path="/roles" element={<RolesPage />} />
          <Route path="/approvals" element={<ApprovalsPage />} />
          <Route path="/audit" element={<AuditLogPage />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </Shell>
    </AdminCtx.Provider>
  );
}
