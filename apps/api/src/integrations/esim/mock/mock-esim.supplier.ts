import { createHash } from 'node:crypto';
import type { EsimCapabilities, EsimInstallation, EsimPackageKind, SupplierMode } from '@yatrahyve/shared';
import { esimDataLabel } from '@yatrahyve/shared';
import { AppError } from '../../../core/errors';
import { recordInProcessCall } from '../../../core/http-client';
import type { HealthCheckResult } from '../../suppliers/types';
import type { EsimCatalogue, EsimOrderRequest, EsimOrderResult, EsimUsage, IEsimSupplier, SupplierEsimPackage } from '../types';

/**
 * TEST INVENTORY — not a real eSIM supplier.
 *
 * Airalo's sandbox hasn't been confirmed yet (see docs/esim.md), so this supplier serves a fixed catalogue priced
 * in US dollars (so the exchange-rate path is exercised) and "delivers" eSIMs whose activation codes point at a
 * `.invalid` host: they can't be installed. Its mode is `mock`: Operations shows it as "Test inventory", every
 * package and booking carries `testInventory: true`, and the API refuses to run it in production.
 *
 * Orders live in this process only (shared by all instances of the class). A restart forgets them, which a
 * real supplier wouldn't; fine for test inventory.
 */

type Row = [destination: string, name: string, kind: EsimPackageKind, countries: string[], operator: string, mb: number | null, days: number, usd: number];

const ASIA = ['TH', 'IN', 'JP', 'SG', 'MY', 'CN', 'HK', 'ID', 'VN', 'KR', 'LK', 'BD'];
const EUROPE = ['GB', 'FR', 'DE', 'IT', 'ES', 'CH', 'NL', 'AT', 'BE', 'PT'];
const WORLD = [...ASIA, ...EUROPE, 'US', 'CA', 'AU', 'AE', 'QA', 'SA', 'TR'];

const ROWS: Row[] = [
  ['TH', 'Thailand', 'LOCAL', ['TH'], 'Test Siam Mobile', 1024, 7, 4.5],
  ['TH', 'Thailand', 'LOCAL', ['TH'], 'Test Siam Mobile', 3072, 15, 9],
  ['TH', 'Thailand', 'LOCAL', ['TH'], 'Test Siam Mobile', 10240, 30, 20],
  ['TH', 'Thailand', 'LOCAL', ['TH'], 'Test Siam Mobile', null, 10, 25],
  ['IN', 'India', 'LOCAL', ['IN'], 'Test Bharat Data', 1024, 7, 5],
  ['IN', 'India', 'LOCAL', ['IN'], 'Test Bharat Data', 5120, 30, 15],
  ['AE', 'United Arab Emirates', 'LOCAL', ['AE'], 'Test Gulf Connect', 1024, 7, 6],
  ['AE', 'United Arab Emirates', 'LOCAL', ['AE'], 'Test Gulf Connect', 3072, 30, 14],
  ['QA', 'Qatar', 'LOCAL', ['QA'], 'Test Gulf Connect', 1024, 7, 6],
  ['MY', 'Malaysia', 'LOCAL', ['MY'], 'Test Malaya Net', 1024, 7, 4],
  ['MY', 'Malaysia', 'LOCAL', ['MY'], 'Test Malaya Net', 5120, 30, 11],
  ['JP', 'Japan', 'LOCAL', ['JP'], 'Test Sakura Mobile', 1024, 7, 4.5],
  ['JP', 'Japan', 'LOCAL', ['JP'], 'Test Sakura Mobile', 5120, 30, 13],
  ['SG', 'Singapore', 'LOCAL', ['SG'], 'Test Lion City Data', 1024, 7, 4.5],
  ['SG', 'Singapore', 'LOCAL', ['SG'], 'Test Lion City Data', 3072, 30, 9],
  ['CN', 'China', 'LOCAL', ['CN'], 'Test Dragon Roam', 1024, 7, 6],
  ['CN', 'China', 'LOCAL', ['CN'], 'Test Dragon Roam', 3072, 15, 12],
  ['US', 'United States', 'LOCAL', ['US'], 'Test Liberty Wireless', 1024, 7, 4.5],
  ['US', 'United States', 'LOCAL', ['US'], 'Test Liberty Wireless', 5120, 30, 13],
  ['GB', 'United Kingdom', 'LOCAL', ['GB'], 'Test Albion Mobile', 1024, 7, 4.5],
  ['GB', 'United Kingdom', 'LOCAL', ['GB'], 'Test Albion Mobile', 5120, 30, 13],
  ['asia', 'Asia', 'REGIONAL', ASIA, 'Test Asia Link', 3072, 30, 17],
  ['asia', 'Asia', 'REGIONAL', ASIA, 'Test Asia Link', 10240, 30, 38],
  ['europe', 'Europe', 'REGIONAL', EUROPE, 'Test Euro Roam', 3072, 30, 15],
  ['world', 'Global', 'GLOBAL', WORLD, 'Test Global Roam', 1024, 7, 9],
  ['world', 'Global', 'GLOBAL', WORLD, 'Test Global Roam', 5120, 30, 35],
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export const MOCK_ESIM_PACKAGES: SupplierEsimPackage[] = ROWS.map(([destination, name, kind, countries, operator, mb, days, usd]) => {
  const unlimited = mb === null;
  const dataLabel = esimDataLabel(mb, unlimited);
  return {
    packageId: `test-${slug(destination)}-${days}days-${unlimited ? 'unlimited' : slug(dataLabel)}`,
    title: `${name} ${dataLabel} · ${days} days`,
    kind,
    destination,
    destinationName: name,
    countries,
    operatorName: operator,
    dataMb: mb,
    unlimited,
    dataLabel,
    validityDays: days,
    voiceMinutes: null,
    sms: null,
    networks: countries.slice(0, 3).map((c) => ({ country: c, name: `${operator} (test)`, types: ['4G', '5G'] })),
    fairUsage: unlimited ? 'Speed may be reduced after 2 GB a day' : null,
    kyc: false,
    rechargeable: true,
    price: usd,
    currency: 'USD',
    retailPrice: Math.round(usd * 1.6 * 100) / 100,
  };
});

const INSTALLATION: EsimInstallation = {
  qrSteps: [
    'Make sure your phone is connected to Wi-Fi and supports eSIM.',
    'Open Settings › Mobile data (iPhone: Cellular) › Add eSIM, then choose to use a QR code.',
    'Scan the QR code. Don’t delete the eSIM afterwards: it can be installed only once.',
    'Label it “Travel”, and keep your home SIM as the line for calls and texts if you like.',
  ],
  manualSteps: [
    'Open Settings › Mobile data › Add eSIM › Enter details manually.',
    'Enter the SM-DP+ address and the activation code shown on your booking.',
  ],
  networkSteps: [
    'When you arrive, choose the travel eSIM for mobile data.',
    'Turn on data roaming for the travel eSIM.',
    'If data doesn’t start within a few minutes, restart your phone.',
  ],
  apn: null,
  roaming: true,
  guideUrl: null,
};

/** Orders by our reference, shared by every instance (an Ops change rebuilds the adapter). */
const orders = new Map<string, { bookingId: string; packageId: string; result: EsimOrderResult }>();

export class MockEsimSupplier implements IEsimSupplier {
  readonly code = 'mock-esim';
  readonly name = 'Test eSIM supplier (mock)';
  readonly productType = 'ESIM' as const;
  readonly capabilities: EsimCapabilities = { orderLookup: true, usage: true, topUp: false };

  mode(): SupplierMode {
    return 'mock';
  }
  isConfigured(): boolean {
    return true;
  }

  private async call<T>(operation: string, request: unknown, fn: () => Promise<T> | T, bookingId?: string): Promise<T> {
    const t0 = Date.now();
    try {
      const out = await fn();
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: out, durationMs: Date.now() - t0 });
      return out;
    } catch (e) {
      await recordInProcessCall({ provider: this.code, operation, bookingId, request, response: null, durationMs: Date.now() - t0, error: e as Error });
      throw e;
    }
  }

  async healthCheck(): Promise<HealthCheckResult> {
    return { ok: true, latencyMs: 0, message: 'Test inventory: fixed catalogue, eSIMs that cannot be installed' };
  }

  async listPackages(): Promise<EsimCatalogue> {
    return this.call('packages', { all: true }, () => ({ packages: MOCK_ESIM_PACKAGES.map((p) => ({ ...p })), droppedItems: 0, warnings: [] }));
  }

  async order(r: EsimOrderRequest): Promise<EsimOrderResult> {
    return this.call(
      'order',
      r,
      () => {
        const pkg = MOCK_ESIM_PACKAGES.find((p) => p.packageId === r.packageId);
        if (!pkg) return { outcome: 'FAILED' as const, retryable: false, orderId: null, orderCode: null, sims: [], installation: null, charged: null, currency: null, message: 'The selected package is invalid.' };
        // The supplier refuses an identical second order; ours returns the first one, as a lookup would.
        const existing = orders.get(r.reference);
        if (existing) return existing.result;
        const h = createHash('sha256').update(r.reference).digest('hex');
        const sims = Array.from({ length: r.quantity }, (_, i) => {
          const code = createHash('sha256').update(`${r.reference}:${i}`).digest('hex').slice(0, 20).toUpperCase();
          return {
            iccid: `8999${BigInt(`0x${code.slice(0, 15)}`).toString().padStart(15, '0').slice(0, 15)}`,
            lpa: `LPA:1$smdp.test-esim.invalid$TEST-${code}`,
            appleInstallUrl: null,
            androidInstallUrl: null,
          };
        });
        const out: EsimOrderResult = {
          outcome: 'DELIVERED' as const,
          orderId: String(parseInt(h.slice(0, 8), 16)),
          orderCode: `TEST-${h.slice(0, 10).toUpperCase()}`,
          sims,
          installation: INSTALLATION,
          charged: Math.round(pkg.price * r.quantity * 100) / 100,
          currency: pkg.currency,
          message: null,
        };
        orders.set(r.reference, { bookingId: r.bookingId, packageId: pkg.packageId, result: out });
        return out;
      },
      r.bookingId,
    );
  }

  async lookupOrder(reference: string, bookingId: string): Promise<EsimOrderResult | null> {
    return this.call(
      'order-lookup',
      { reference },
      () => {
        return orders.get(reference)?.result ?? null;
      },
      bookingId,
    );
  }

  async usage(iccid: string): Promise<EsimUsage> {
    return this.call('usage', { iccid }, () => {
      const order = [...orders.values()].find((o) => o.result.sims.some((s) => s.iccid === iccid));
      if (!order) throw new AppError('NOT_FOUND', 'This eSIM is not known to the supplier');
      const pkg = MOCK_ESIM_PACKAGES.find((p) => p.packageId === order.packageId) ?? null;
      return { status: 'NOT_ACTIVE' as const, totalMb: pkg?.dataMb ?? null, remainingMb: pkg?.dataMb ?? null, unlimited: !!pkg?.unlimited, expiresAt: null };
    });
  }
}
