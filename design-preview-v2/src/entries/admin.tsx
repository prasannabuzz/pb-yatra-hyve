/**
 * Admin (apps/admin) with its own stylesheet, mounted the way production's design preview mounts it
 * (<AdminApp demo />). apps/admin/src/api.ts is compiled with its preview switch set to /preview-v2/, so the
 * console's built-in demo transport (apps/admin/src/demo) answers its calls, and src/mock/admin-bridge.ts adds the
 * agency-network and Step 7 pages that demo has no data for (see serve.mjs, demo bridges).
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { installTransport } from '../mock/transport';
import { installAdminUploads } from '../mock/admin-bridge';
import { mountV2Badge } from '../shell/V2Badge';
import '../css/admin.css';

installTransport();
installAdminUploads();

async function start() {
  const { AdminApp } = await import('@admin/AdminApp');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter basename="/preview-v2/admin">
        <AdminApp demo />
      </BrowserRouter>
    </StrictMode>,
  );
  mountV2Badge('admin');
}

void start();
