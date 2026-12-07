/**
 * CMS (apps/cms) exactly as production's main.tsx starts it, under /preview-v2/cms instead of /cms.
 * The CMS has no demo transport of its own, so src/mock/cms.ts answers /api/cms/admin in the browser.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { installTransport } from '../mock/transport';
import { installCmsMock } from '../mock/cms';
import { mountV2Badge } from '../shell/V2Badge';
import '../css/cms.css';

installTransport();
installCmsMock();

async function start() {
  const { CmsApp } = await import('@cms/CmsApp');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter basename="/preview-v2/cms">
        <CmsApp />
      </BrowserRouter>
    </StrictMode>,
  );
  mountV2Badge('cms');
}

void start();
