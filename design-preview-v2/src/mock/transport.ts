/**
 * The V2 network boundary. Installed before any production module loads.
 *
 * - Requests to /api/<prefix> that a mock adapter claims are answered in the browser from demo data.
 * - Every other /api request, and any request to another origin (fonts excepted), is refused here. Nothing leaves
 *   the page, so no booking, payment, refund, ticket, eSIM, wallet movement or CMS publish can reach YatraHyve.
 * - XHR and sendBeacon are disabled for the same reason (the funnel beacon, for example).
 */

export class MockError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

export type MockRequest = { method: string; path: string; query: URLSearchParams; body: any; headers: Headers; raw: BodyInit | null | undefined };
export type MockResult = unknown | { __raw: true; status?: number; contentType: string; body: BodyInit; filename?: string };
export type Handler = (req: MockRequest, match: RegExpMatchArray) => MockResult | Promise<MockResult>;
export type Route = [method: string, pattern: RegExp, handler: Handler];

const adapters: { prefix: string; routes: Route[]; name: string }[] = [];
export const misses: string[] = [];

export function registerAdapter(name: string, prefix: string, routes: Route[]) {
  adapters.push({ name, prefix, routes });
  adapters.sort((a, b) => b.prefix.length - a.prefix.length);
}

export const raw = (contentType: string, body: BodyInit, filename?: string): MockResult => ({ __raw: true, contentType, body, filename });

const json = (status: number, body: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const latency = () => new Promise((r) => setTimeout(r, 90 + Math.random() * 160));

async function answer(method: string, url: URL, init: RequestInit | undefined, req: Request | null): Promise<Response> {
  const full = url.pathname;
  const adapter = adapters.find((a) => full === a.prefix || full.startsWith(`${a.prefix}/`) || full.startsWith(`${a.prefix}?`));
  if (!adapter) {
    misses.push(`${method} ${full}`);
    console.warn(`[Preview V2] blocked ${method} ${full}: no demo adapter (the real API is never called)`);
    return json(503, { error: { code: 'DEMO_ONLY', message: 'Not available in the design preview.' } });
  }
  const path = full.slice(adapter.prefix.length) || '/';
  const headers = new Headers(init?.headers ?? req?.headers);
  const rawBody = init?.body ?? (req ? await req.clone().text() : undefined);
  let body: any = {};
  if (typeof rawBody === 'string' && rawBody) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      body = rawBody;
    }
  } else if (rawBody && typeof rawBody !== 'string') body = rawBody;
  await latency();
  for (const [m, re, h] of adapter.routes) {
    if (m !== method) continue;
    const match = path.match(re);
    if (!match) continue;
    try {
      const out = await h({ method, path, query: url.searchParams, body, headers, raw: rawBody }, match);
      if (out && typeof out === 'object' && (out as any).__raw) {
        const r = out as { status?: number; contentType: string; body: BodyInit; filename?: string };
        const h2: Record<string, string> = { 'Content-Type': r.contentType };
        if (r.filename) h2['Content-Disposition'] = `attachment; filename="${r.filename}"`;
        return new Response(r.body, { status: r.status ?? 200, headers: h2 });
      }
      return json(200, structuredClone(out ?? {}));
    } catch (e) {
      if (e instanceof MockError) return json(e.status, { error: { code: e.code, message: e.message, details: e.details } });
      console.error('[Preview V2] mock handler failed', method, full, e);
      return json(500, { error: { code: 'DEMO_ERROR', message: 'The demo data could not answer this request.' } });
    }
  }
  misses.push(`${method} ${full}`);
  console.warn(`[Preview V2] ${adapter.name}: no demo handler for ${method} ${path}`);
  return json(404, { error: { code: 'NOT_IN_PREVIEW', message: 'This action has no demo data in the design preview.' } });
}

const ALLOWED_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

export function installTransport() {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input), window.location.href);
    const method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
    if (url.origin === window.location.origin) {
      if (url.pathname.startsWith('/api/') || url.pathname === '/api') return answer(method, url, init, req);
      return real(input, init);
    }
    if (ALLOWED_HOSTS.includes(url.hostname)) return real(input, init);
    console.warn(`[Preview V2] blocked request to ${url.origin}`);
    return json(503, { error: { code: 'DEMO_ONLY', message: 'External requests are disabled in the design preview.' } });
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    const u = new URL(String(url), window.location.href);
    if (u.pathname.startsWith('/api') || u.origin !== window.location.origin) throw new Error('[Preview V2] XHR to the API is disabled');
    return (open as any).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;
  if (navigator.sendBeacon) navigator.sendBeacon = () => true;
}
