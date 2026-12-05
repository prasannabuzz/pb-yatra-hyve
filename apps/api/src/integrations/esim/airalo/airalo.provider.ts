import type { EsimCapabilities, SupplierMode } from '@yatrahyve/shared';
import { AppError, isAppError } from '../../../core/errors';
import { httpRequest, recordInvalidResponse, type HttpRequest } from '../../../core/http-client';
import { logger } from '../../../core/logger';
import type { HealthCheckResult } from '../../suppliers/types';
import type { EsimCatalogue, EsimOrderRequest, EsimOrderResult, EsimUsage, IEsimSupplier } from '../types';
import { mapInstructions, mapOrder, mapOrderRefusal, mapPackages, mapUsage, nextPage } from './airalo.mapper';

/**
 * Airalo partner API v2 (6.2). Built from Airalo's published documentation; NOT yet confirmed against Airalo's
 * sandbox, so it is off by default (AIRALO_ENABLED=false) and the test supplier is used. See docs/esim.md for the
 * checks to run with sandbox credentials before switching it on.
 *
 * Airalo has one host for sandbox and production: which one a partner account is in is set on Airalo's side.
 * `AIRALO_MODE` records which it is, so Operations labels it correctly and production refuses a sandbox.
 */

export const AIRALO_PATHS = {
  token: '/v2/token',
  packages: '/v2/packages',
  orders: '/v2/orders',
  instructions: (iccid: string) => `/v2/sims/${encodeURIComponent(iccid)}/instructions`,
  usage: (iccid: string) => `/v2/sims/${encodeURIComponent(iccid)}/usage`,
};

export interface AiraloConfig {
  enabled: boolean;
  mode: 'sandbox' | 'production';
  baseUrl: string;
  clientId?: string;
  clientSecret?: string;
  timeoutMs: number;
  orderTimeoutMs: number;
}

/** Airalo says a token lasts 24 hours; refresh well before that, and before `expires_in` if it is shorter. */
const TOKEN_MAX_MS = 23 * 3600_000;

export class AiraloEsimSupplier implements IEsimSupplier {
  readonly code = 'airalo';
  readonly name = 'Airalo';
  readonly productType = 'ESIM' as const;
  readonly capabilities: EsimCapabilities = { orderLookup: true, usage: true, topUp: false };
  private token: { value: string; until: number } | null = null;
  private tokenPromise: Promise<string> | null = null;

  constructor(private readonly cfg: AiraloConfig) {}

  mode(): SupplierMode {
    return this.cfg.mode;
  }

  isConfigured(): boolean {
    return Boolean(this.cfg.enabled && this.cfg.baseUrl && this.cfg.clientId && this.cfg.clientSecret);
  }

  private url(path: string) {
    return `${this.cfg.baseUrl.replace(/\/$/, '')}${path}`;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    // One request at a time: Airalo allows 3 token requests a minute.
    this.tokenPromise ??= (async () => {
      try {
        const res = await httpRequest<{ data?: { access_token?: string; expires_in?: number } }>({
          provider: this.code,
          operation: 'token',
          method: 'POST',
          url: this.url(AIRALO_PATHS.token),
          form: { client_id: this.cfg.clientId ?? '', client_secret: this.cfg.clientSecret ?? '', grant_type: 'client_credentials' },
          timeoutMs: this.cfg.timeoutMs,
        });
        const value = res.json?.data?.access_token;
        if (res.status !== 200 || !value) throw new AppError('PROVIDER_REJECTED', 'Airalo rejected our credentials');
        const lifetime = Math.min(TOKEN_MAX_MS, Math.max(60_000, ((res.json?.data?.expires_in ?? 0) - 300) * 1000));
        this.token = { value, until: Date.now() + lifetime };
        return value;
      } finally {
        this.tokenPromise = null;
      }
    })();
    return this.tokenPromise;
  }

  /** An authenticated call; a rejected token is renewed once. */
  private async call<T>(req: Omit<HttpRequest, 'provider' | 'url' | 'timeoutMs'> & { path: string; timeoutMs?: number }) {
    const send = async () =>
      httpRequest<T>({
        provider: this.code,
        operation: req.operation,
        method: req.method,
        url: this.url(req.path),
        headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Accept-Language': 'en', ...req.headers },
        body: req.body,
        timeoutMs: req.timeoutMs ?? this.cfg.timeoutMs,
        bookingId: req.bookingId,
        retries: req.retries,
      });
    try {
      return await send();
    } catch (e) {
      if (isAppError(e) && e.code === 'PROVIDER_REJECTED' && (e.details as { status?: number } | undefined)?.status === 401 && this.token) {
        this.token = null;
        return send();
      }
      throw e;
    }
  }

  async healthCheck(): Promise<HealthCheckResult> {
    const started = Date.now();
    try {
      const res = await this.call({ operation: 'health', method: 'GET', path: `${AIRALO_PATHS.packages}?limit=1&filter[type]=local` });
      const ok = res.status === 200;
      return { ok, latencyMs: Date.now() - started, message: ok ? 'Packages reachable' : `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - started, message: (e as Error).message };
    }
  }

  async listPackages(): Promise<EsimCatalogue> {
    const all: EsimCatalogue = { packages: [], droppedItems: 0, warnings: [] };
    for (let page: number | null = 1, guard = 0; page !== null && guard < 50; guard++) {
      const res = await this.call({ operation: 'packages', method: 'GET', path: `${AIRALO_PATHS.packages}?limit=1000&page=${page}`, retries: 2 });
      if (res.status !== 200) throw new AppError('PROVIDER_REJECTED', `Airalo refused the package list (HTTP ${res.status})`);
      const mapped = mapPackages(res.json);
      if (!mapped.packages.length && page === 1 && mapped.droppedItems) {
        await recordInvalidResponse(this.code, 'packages', `No package could be read (${mapped.droppedItems} dropped)`);
      }
      all.packages.push(...mapped.packages);
      all.droppedItems += mapped.droppedItems;
      all.warnings.push(...mapped.warnings);
      page = nextPage(res.json);
    }
    return all;
  }

  /** Installation steps for a delivered eSIM; the order's own steps are kept if this call fails. */
  private async withInstructions(r: EsimOrderResult, bookingId: string): Promise<EsimOrderResult> {
    const iccid = r.sims[0]?.iccid;
    if (r.outcome !== 'DELIVERED' || !iccid) return r;
    try {
      const res = await this.call({ operation: 'instructions', method: 'GET', path: AIRALO_PATHS.instructions(iccid), bookingId, retries: 1 });
      const ins = res.status === 200 ? mapInstructions(res.json) : null;
      if (ins && (ins.qrSteps.length || ins.manualSteps.length)) return { ...r, installation: { ...ins, guideUrl: r.installation?.guideUrl ?? null } };
    } catch (e) {
      logger.warn({ err: e, bookingId }, 'Airalo instructions failed; using the order’s own steps');
    }
    return r;
  }

  async order(r: EsimOrderRequest): Promise<EsimOrderResult> {
    let res;
    try {
      res = await this.call<{ data?: Record<string, unknown> }>({
        operation: 'order',
        method: 'POST',
        path: AIRALO_PATHS.orders,
        body: { quantity: r.quantity, package_id: r.packageId, type: 'sim', description: r.reference },
        timeoutMs: this.cfg.orderTimeoutMs,
        bookingId: r.bookingId,
      });
    } catch (e) {
      // Timeout or no answer: the order may exist. Never order again blindly; look it up.
      if (isAppError(e) && (e.code === 'PROVIDER_TIMEOUT' || e.code === 'PROVIDER_UNAVAILABLE')) {
        return { outcome: 'PENDING', orderId: null, orderCode: null, sims: [], installation: null, charged: null, currency: null, message: e.message };
      }
      throw e;
    }
    if (res.status === 200 && res.json?.data) return this.withInstructions(mapOrder(res.json.data, r.quantity), r.bookingId);
    // Code 83: an identical request within a second. The first may have gone through: look it up.
    if (res.status === 429 || /\b83\b|same parameters/i.test(JSON.stringify(res.json ?? ''))) {
      return { outcome: 'PENDING', orderId: null, orderCode: null, sims: [], installation: null, charged: null, currency: null, message: 'Airalo throttled the order; checking whether it went through' };
    }
    if (res.status >= 400 && res.status < 500) return mapOrderRefusal(res.status, res.json);
    await recordInvalidResponse(this.code, 'order', `Unexpected order response (HTTP ${res.status})`, r.bookingId);
    return { outcome: 'PENDING', orderId: null, orderCode: null, sims: [], installation: null, charged: null, currency: null, message: `Unexpected response (HTTP ${res.status})` };
  }

  async lookupOrder(reference: string, bookingId: string): Promise<EsimOrderResult | null> {
    const q = new URLSearchParams({ 'filter[description]': reference, include: 'sims,status', limit: '10' });
    const res = await this.call<{ data?: Record<string, unknown>[] }>({ operation: 'order-lookup', method: 'GET', path: `${AIRALO_PATHS.orders}?${q}`, bookingId, retries: 2 });
    if (res.status !== 200) throw new AppError('PROVIDER_UNAVAILABLE', `Airalo order lookup failed (HTTP ${res.status})`);
    // The filter is a LIKE match: only an exact description is ours.
    const order = (res.json?.data ?? []).find((o) => o && o.description === reference);
    if (!order) return null;
    const status = String((order.status as { slug?: string } | undefined)?.slug ?? '').toLowerCase();
    if (status === 'failed' || status === 'refunded') {
      return { outcome: 'FAILED', retryable: false, orderId: String(order.id ?? ''), orderCode: String(order.code ?? ''), sims: [], installation: null, charged: null, currency: null, message: `Airalo order ${status}` };
    }
    return this.withInstructions(mapOrder(order, Number(order.quantity) || 1), bookingId);
  }

  async usage(iccid: string): Promise<EsimUsage> {
    const res = await this.call({ operation: 'usage', method: 'GET', path: AIRALO_PATHS.usage(iccid) });
    if (res.status === 404) throw new AppError('NOT_FOUND', 'Airalo doesn’t know this eSIM');
    if (res.status !== 200) throw new AppError('PROVIDER_UNAVAILABLE', `Airalo usage check failed (HTTP ${res.status})`);
    return mapUsage(res.json);
  }
}
