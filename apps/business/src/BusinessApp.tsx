import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { get, post, type AgencyUser } from './api';
import { BusinessProvider, useBusiness } from './context';
import { Shell } from './Shell';
import { ForgotPassword, Register, SignIn } from './pages/Auth';
import { ApplicationPage } from './pages/Application';
import { OverviewPage } from './pages/Overview';
import { BookPage } from './pages/book/Book';
import { BookingsPage } from './pages/Bookings';
import { BookingDetailPage } from './pages/BookingDetail';
import { CustomersPage } from './pages/Customers';
import { CustomerDetailPage } from './pages/CustomerDetail';
import { PricingPage } from './pages/Pricing';
import { CommissionsPage } from './pages/Commissions';
import { WalletPage } from './pages/Wallet';
import { InvoicesPage } from './pages/Invoices';
import { SubAgentsPage } from './pages/SubAgents';
import { SubAgentDetailPage } from './pages/SubAgentDetail';
import { BranchPage } from './pages/Branch';
import { ReportsPage } from './pages/Reports';
import { AnalyticsPage } from './pages/Analytics';
import { StaffPage } from './pages/Staff';
import { DevelopersPage } from './pages/Developers';
import { DistributionPage } from './pages/Distribution';
import { StorefrontPage } from './pages/Storefront';
import { TripsPage } from './pages/company/Trips';
import { EmployeesPage } from './pages/company/Employees';
import { PoliciesPage } from './pages/company/Policies';
import { CompanySetupPage } from './pages/company/Setup';
import { CompanyInvoicesPage, CompanyReportsPage } from './pages/company/Reports';
import { ErrorNote } from './ui';
import { adoptLocale } from './i18n';

function SignedIn() {
  const { approved, can, user } = useBusiness();
  const company = user.agency.accountType === 'CORPORATE';
  return (
    <Shell>
      <Routes>
        {/* Until it is approved, the agency sees its application and nothing else. */}
        <Route path="/" element={approved ? <OverviewPage /> : <ApplicationPage />} />
        <Route path="/agency" element={approved ? <ApplicationPage /> : <Navigate to="/" replace />} />
        {approved && can('b2b.booking.create') && <Route path="/book/:product?" element={<BookPage />} />}
        {approved && can('b2b.booking.view') && <Route path="/bookings" element={<BookingsPage />} />}
        {approved && can('b2b.booking.view') && <Route path="/bookings/:reference" element={<BookingDetailPage />} />}
        {approved && can('b2b.customer.manage') && <Route path="/customers" element={<CustomersPage />} />}
        {approved && can('b2b.customer.manage') && <Route path="/customers/:id" element={<CustomerDetailPage />} />}
        {approved && !company && (can('b2b.booking.create') || can('b2b.markup.manage') || can('b2b.report.view')) && <Route path="/pricing" element={<PricingPage />} />}
        {approved && can('b2b.report.view') && <Route path="/commissions" element={<CommissionsPage />} />}
        {approved && can('b2b.report.view') && <Route path="/reports" element={<ReportsPage />} />}
        {approved && !company && can('b2b.report.view') && <Route path="/analytics" element={<AnalyticsPage />} />}
        {approved && can('b2b.wallet.view') && <Route path="/wallet" element={<WalletPage />} />}
        {approved && can('b2b.users.manage') && <Route path="/staff" element={<StaffPage />} />}
        {approved && can('b2b.api.manage') && <Route path="/developers" element={<DevelopersPage />} />}
        {approved && !user.agency.parentAgencyId && can('b2b.storefront.manage') && <Route path="/storefront" element={<StorefrontPage />} />}
        {approved && user.distributor && can('b2b.booking.create') && <Route path="/distribution" element={<DistributionPage />} />}
        {approved && can('b2b.subagent.manage') && <Route path="/subagents" element={<SubAgentsPage />} />}
        {approved && can('b2b.subagent.manage') && <Route path="/subagents/:id" element={<SubAgentDetailPage />} />}
        {approved && can('b2b.subagent.manage') && <Route path="/branch" element={<BranchPage />} />}
        {approved && (can('b2b.wallet.view') || can('b2b.report.view')) && <Route path="/invoices" element={<InvoicesPage />} />}
        {approved && company && can('b2b.trip.approve') && <Route path="/approvals" element={<TripsPage approvals />} />}
        {approved && company && (can('b2b.booking.view') || can('b2b.trip.approve')) && <Route path="/trips" element={<TripsPage />} />}
        {approved && company && (can('b2b.corporate.manage') || can('b2b.booking.create')) && <Route path="/company/employees" element={<EmployeesPage />} />}
        {approved && company && (can('b2b.corporate.manage') || can('b2b.booking.create') || can('b2b.trip.approve')) && <Route path="/company/policies" element={<PoliciesPage />} />}
        {approved && company && can('b2b.corporate.manage') && <Route path="/company/setup" element={<CompanySetupPage />} />}
        {approved && company && can('b2b.report.view') && <Route path="/company/reports" element={<CompanyReportsPage />} />}
        {approved && company && (can('b2b.wallet.view') || can('b2b.report.view')) && <Route path="/company/invoices" element={<CompanyInvoicesPage />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}

export function BusinessApp() {
  const [user, setUserState] = useState<AgencyUser | null | undefined>(undefined);
  // 7.1: the portal follows the signed-in user's saved language (one reload if this browser had another).
  const setUser = useCallback((u: AgencyUser | null) => {
    if (u) adoptLocale(u.language);
    setUserState(u);
  }, []);
  const [blocked, setBlocked] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      setUser((await get<{ user: AgencyUser }>('/auth/me')).user);
      setBlocked(null);
    } catch (e) {
      // 403: signed in, but the agency is suspended or closed. Show why rather than a sign-in form.
      setBlocked((e as { status?: number }).status === 403 ? (e as Error).message : null);
      setUser(null);
    }
  }, [setUser]);
  useEffect(() => {
    void refresh();
    const on = () => setUser(null);
    window.addEventListener('b2b:unauthorized', on);
    return () => window.removeEventListener('b2b:unauthorized', on);
  }, [refresh, setUser]);
  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    setBlocked(null);
    setUser(null);
  }, [setUser]);
  if (user === undefined) return null;
  if (!user)
    return (
      <Routes>
        <Route path="/register" element={<Register onDone={setUser} />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route
          path="*"
          element={
            <>
              {blocked && (
                <div className="fixed inset-x-0 top-0 z-50 p-3">
                  <div className="mx-auto max-w-lg">
                    <ErrorNote msg={blocked} />
                  </div>
                </div>
              )}
              <SignIn onDone={() => (setBlocked(null), void refresh())} />
            </>
          }
        />
      </Routes>
    );
  return (
    <BusinessProvider user={user} logout={logout} refresh={refresh}>
      <SignedIn />
    </BusinessProvider>
  );
}
