/**
 * YatraHyve Business (apps/business) exactly as production's main.tsx starts it (language catalogue first, then the
 * app), under /preview-v2/business. Business has no demo transport of its own, so src/mock/business answers
 * /api/b2b and /api/markets in the browser.
 *
 * ?persona=owner|company|applicant signs the demo in as that persona (the landing page and the badge link to it).
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { installTransport } from '../mock/transport';
import { choosePersona, installBusinessMock, resetBusinessDemo } from '../mock/business';
import { PERSONAS, type Persona } from '../mock/business/seed';
import { mountV2Badge } from '../shell/V2Badge';
import '../css/business.css';

installTransport();
installBusinessMock();

const params = new URLSearchParams(window.location.search);
const persona = params.get('persona');
if (params.has('reset')) resetBusinessDemo();
if (persona && PERSONAS.some((p) => p.key === persona)) choosePersona(persona as Persona);
if (persona || params.has('reset')) {
  params.delete('persona');
  params.delete('reset');
  const q = params.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${q ? `?${q}` : ''}`);
}

async function start() {
  const { initI18n } = await import('@business/i18n');
  await initI18n();
  const { BusinessApp } = await import('@business/BusinessApp');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter basename="/preview-v2/business">
        <BusinessApp />
      </BrowserRouter>
    </StrictMode>,
  );
  mountV2Badge('business', PERSONAS.map((p) => ({ label: `Sign in as: ${p.label}`, href: `/preview-v2/business?persona=${p.key}` })));
}

void start();
