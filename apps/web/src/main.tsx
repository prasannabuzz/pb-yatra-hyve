import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles.css';
import { initI18n, localeBase } from './lib/i18n';
import { ADMIN_PREVIEW_BASE, CUSTOMER_PREVIEW_BASE, PREVIEW_ENABLED } from './lib/mode';

// Languages (7.1): the catalogue loads before any screen module runs, so text in module-level constants is
// translated too. Everything with text is imported after it.
async function start() {
  await initI18n();
  const { CustomerApp } = await import('./CustomerApp');
  const { PreviewBar } = await import('./preview/PreviewBar');

  const DesignPreviewPage = lazy(() => import('./preview/DesignPreview'));
  // The admin console's own source, rendered against its isolated demo transport.
  const AdminPreview = lazy(() => import('@yatrahyve/admin/src/AdminApp').then((m) => ({ default: m.AdminApp })));

  const path = window.location.pathname;
  const under = (base: string) => PREVIEW_ENABLED && (path === base || path.startsWith(`${base}/`));

  function Root() {
    if (PREVIEW_ENABLED && (path === '/design-preview' || path === '/preview' || path === '/preview/')) {
      return <DesignPreviewPage />;
    }
    if (under(ADMIN_PREVIEW_BASE)) {
      return (
        <>
          <PreviewBar current="admin" />
          <BrowserRouter basename={ADMIN_PREVIEW_BASE}>
            <AdminPreview demo />
          </BrowserRouter>
        </>
      );
    }
    if (under(CUSTOMER_PREVIEW_BASE)) {
      return (
        <>
          <PreviewBar current="customer" />
          <BrowserRouter basename={CUSTOMER_PREVIEW_BASE}>
            <CustomerApp />
          </BrowserRouter>
        </>
      );
    }
    return (
      <BrowserRouter basename={localeBase()}>
        <CustomerApp />
      </BrowserRouter>
    );
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Suspense fallback={null}>
        <Root />
      </Suspense>
    </StrictMode>,
  );
}

void start();
