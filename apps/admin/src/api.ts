export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** Design preview (/preview/admin) is served by an isolated in-browser mock — never the real API. */
export const isDemo = () => (import.meta.env.DEV || import.meta.env.VITE_DESIGN_PREVIEW === 'true') && typeof window !== 'undefined' && window.location.pathname.startsWith('/preview/');

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  if (isDemo()) {
    const { handleAdminDemo } = await import('./demo/admin-mock');
    return handleAdminDemo<T>(method, url, body);
  }
  const res = await fetch(`/api/admin${url}`, {
    method,
    credentials: 'include',
    headers: { 'X-Requested-With': 'yatrahyve', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/auth/')) window.dispatchEvent(new Event('admin:unauthorized'));
    throw new ApiError(res.status, json?.error?.code ?? 'ERROR', json?.error?.message ?? 'Request failed');
  }
  return json as T;
}

/** Download a file the API serves (CSV exports). The design preview builds the same file in the browser. */
export async function download(url: string, fallbackName: string) {
  let blob: Blob;
  let name = fallbackName;
  if (isDemo()) {
    const r = await api<{ csv: string; filename: string }>('GET', url);
    blob = new Blob([r.csv], { type: 'text/csv' });
    name = r.filename;
  } else {
    const res = await fetch(`/api/admin${url}`, { credentials: 'include', headers: { 'X-Requested-With': 'yatrahyve' } });
    if (!res.ok) {
      const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
      throw new ApiError(res.status, json?.error?.code ?? 'ERROR', json?.error?.message ?? 'Download failed');
    }
    blob = await res.blob();
    name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? name;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const get = <T = any>(u: string) => api<T>('GET', u);
export const post = <T = any>(u: string, b: unknown = {}) => api<T>('POST', u, b);
export const put = <T = any>(u: string, b: unknown) => api<T>('PUT', u, b);
export const patch = <T = any>(u: string, b: unknown) => api<T>('PATCH', u, b);

export const npr = (n: number | null | undefined) => (n == null ? '—' : `NPR ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
/** An amount in a foreign currency (6.1), e.g. "USD 1,250.50". */
export const fx = (currency: string, n: number | null | undefined) => (n == null ? '—' : `${currency} ${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const nprCompact = (n: number | null | undefined) => {
  if (n == null) return '—';
  if (Math.abs(n) >= 1e7) return `NPR ${(n / 1e7).toFixed(2)} Cr`;
  if (Math.abs(n) >= 1e5) return `NPR ${(n / 1e5).toFixed(1)} L`;
  return npr(n);
};
export const dt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const d = (s: string | null | undefined) => (s ? new Date(s.length === 10 ? `${s}T00:00:00` : s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const ago = (s: string) => {
  const m = Math.round((Date.now() - Date.parse(s)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
};

/** Endpoints the YatraHyve API doesn't provide yet return 404 in live mode; pages show a clear notice. */
