import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

/*
 * Isolation guard. The preview has no backend: every screen reads from src/data. To make that a guarantee
 * rather than a convention, any fetch/XHR/beacon to something other than this dev server's own static
 * files is refused, so a stray call can never reach the YatraHyve API, a supplier or a payment gateway.
 */
const allowed = (u: string) => {
  try {
    const url = new URL(u, location.href);
    if (url.origin !== location.origin) return url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com');
    return !url.pathname.startsWith('/api');
  } catch { return false; }
};
const realFetch = window.fetch.bind(window);
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!allowed(u)) {
    console.warn('[design-preview] blocked network request:', u);
    return Promise.reject(new Error(`Design preview: network request to ${u} blocked (demo data only)`));
  }
  return realFetch(input, init);
};
const realOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
  if (!allowed(String(url))) throw new Error(`Design preview: XHR to ${String(url)} blocked`);
  return (realOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
} as typeof XMLHttpRequest.prototype.open;
navigator.sendBeacon = () => false;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
