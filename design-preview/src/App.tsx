import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from './ds/ui';

const Hub = lazy(() => import('./hub/Hub'));
const Compare = lazy(() => import('./hub/Compare'));
const Device = lazy(() => import('./hub/Device'));
const System = lazy(() => import('./hub/System'));
const Coverage = lazy(() => import('./hub/Coverage'));
const CustomerApp = lazy(() => import('./apps/customer/CustomerApp'));
const AdminApp = lazy(() => import('./apps/admin/AdminApp'));
const CmsApp = lazy(() => import('./apps/cms/CmsApp'));
const BusinessApp = lazy(() => import('./apps/business/BusinessApp'));

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

function Loading() {
  return <div className="flex min-h-screen items-center justify-center bg-cloud"><span className="skeleton h-3 w-40 rounded-full" /></div>;
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <ScrollTop />
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Navigate to="/design-preview" replace />} />
            <Route path="/design-preview" element={<Hub />} />
            <Route path="/design-preview/compare" element={<Compare />} />
            <Route path="/design-preview/device" element={<Device />} />
            <Route path="/design-preview/system" element={<System />} />
            <Route path="/design-preview/coverage" element={<Coverage />} />
            <Route path="/preview/customer/*" element={<CustomerApp />} />
            <Route path="/preview/admin/*" element={<AdminApp />} />
            <Route path="/preview/cms/*" element={<CmsApp />} />
            <Route path="/preview/business/*" element={<BusinessApp />} />
            <Route path="*" element={<Navigate to="/design-preview" replace />} />
          </Routes>
        </Suspense>
      </ToastProvider>
    </BrowserRouter>
  );
}
