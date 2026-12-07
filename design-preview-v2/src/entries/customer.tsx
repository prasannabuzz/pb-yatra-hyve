/**
 * Customer (apps/web), as production's own main.tsx starts it, under /preview-v2/customer.
 * apps/web/src/lib/mode.ts is compiled with its preview base set to /preview-v2/, so the app's built-in demo
 * transport (apps/web/src/demo) answers every API call and the demo payment page replaces the gateway.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { installTransport } from '../mock/transport';
import { mountV2Badge } from '../shell/V2Badge';
import '../css/customer.css';

installTransport();

async function start() {
  const { initI18n } = await import('@web/lib/i18n');
  const { initStorefront } = await import('@web/lib/storefront');
  const { CUSTOMER_PREVIEW_BASE } = await import('@web/lib/mode');
  await Promise.all([initI18n(), initStorefront()]);
  const { CustomerApp } = await import('@web/CustomerApp');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter basename={CUSTOMER_PREVIEW_BASE}>
        <CustomerApp />
      </BrowserRouter>
    </StrictMode>,
  );
  mountV2Badge('customer');
}

void start();
