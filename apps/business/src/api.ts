import { VISIT_HEADER, browserVisitId, type AccountType, type AgencyApplicationView, type AgencyStatus, type Permission } from '@yatrahyve/shared';

/** 7.8: the anonymous visit id for the booking funnel, unless the browser asks not to be tracked. */
const visitHeader = (): Record<string, string> => {
  const v = browserVisitId();
  return v ? { [VISIT_HEADER]: v } : {};
};

import { currentLocale, dateLocale } from './i18n';
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: any) {
    super(message);
  }
}

/** Every YatraHyve Business call goes through here (session cookie + CSRF header). */
export async function api<T = any>(method: string, url: string, body?: unknown, init: { raw?: Blob; headers?: Record<string, string> } = {}): Promise<T> {
  const res = await fetch(`/api/b2b${url}`, {
    method,
    credentials: 'include',
    headers: {
      'X-Requested-With': 'yatrahyve',
      'X-YatraHyve-Lang': currentLocale(),
      ...visitHeader(),
      ...(init.raw ? { 'Content-Type': init.raw.type || 'application/octet-stream' } : body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
    body: init.raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/auth/')) window.dispatchEvent(new Event('b2b:unauthorized'));
    throw new ApiError(res.status, json?.error?.code ?? 'ERROR', json?.error?.message ?? 'Something went wrong. Please try again.', json?.error?.details);
  }
  return json as T;
}

export const get = <T = any>(u: string) => api<T>('GET', u);
export const post = <T = any>(u: string, b: unknown = {}) => api<T>('POST', u, b);
export const patch = <T = any>(u: string, b: unknown = {}) => api<T>('PATCH', u, b);
export const put = <T = any>(u: string, b: unknown = {}) => api<T>('PUT', u, b);
export const del = <T = any>(u: string) => api<T>('DELETE', u);

/** Upload a file's bytes; the name travels in a header. */
export const upload = <T = any>(u: string, file: File) => api<T>('POST', u, undefined, { raw: file, headers: { 'X-File-Name': encodeURIComponent(file.name) } });

export const message = (e: unknown, fallback = 'Something went wrong. Please try again.') => (e instanceof ApiError ? e.message : fallback);

export interface AgencyUser {
  id: string;
  email: string;
  fullName: string;
  /** 7.1: the portal's language for this user (and of the emails sent to them). */
  language?: string;
  /** 7.4: the agency has a distribution agreement (net rates for YatraHyve's own tours and rentals). */
  distributor?: boolean;
  roles: { code: string; name: string }[];
  permissions: Permission[];
  agency: { id: string; code: string; name: string; status: AgencyStatus; parentAgencyId: string | null; accountType?: AccountType };
}

export type Application = AgencyApplicationView;

export const dt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kathmandu' }) : '—';
export const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** A fresh key for a booking request, so a retry never books twice. */
export const idempotencyKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);

/** POST with an Idempotency-Key header (bookings). */
export const postOnce = <T = any>(u: string, b: unknown, key: string) => api<T>('POST', u, b, { headers: { 'Idempotency-Key': key } });

/** A file the API serves to the signed-in agency user (e-ticket, invoice). GET needs no extra header. */
export const fileUrl = (u: string) => `/api/b2b${u}`;

export type PaymentInitiation =
  | { kind: 'redirect'; url: string }
  | { kind: 'form'; action: string; method: 'POST'; fields: Record<string, string> }
  | { kind: 'instructions'; instructions: string; reference: string; amount: number }
  | { kind: 'completed' };

/** Send the browser to a payment gateway. False when there is nowhere to go (instructions, or already paid). */
export function goToGateway(i: PaymentInitiation): boolean {
  if (i.kind === 'instructions' || i.kind === 'completed') return false;
  if (i.kind === 'redirect') {
    window.location.assign(i.url);
    return true;
  }
  const form = document.createElement('form');
  form.method = i.method;
  form.action = i.action;
  for (const [k, v] of Object.entries(i.fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = k;
    input.value = v;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
  return true;
}

/** Nepal-time date only, e.g. "12 Jan 2027". */
export const day = (ymd: string | null | undefined) =>
  ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';

/** Today in Nepal, YYYY-MM-DD. */
export const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);
