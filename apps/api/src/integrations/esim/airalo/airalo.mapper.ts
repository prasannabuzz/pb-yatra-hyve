import type { EsimInstallation, EsimNetwork, EsimPackageKind } from '@yatrahyve/shared';
import { esimDataLabel } from '@yatrahyve/shared';
import type { DeliveredSim, EsimCatalogue, EsimOrderResult, EsimUsage, SupplierEsimPackage } from '../types';

/**
 * Airalo partner API v2 → our eSIM contract. Field names follow Airalo's published OpenAPI documents
 * (developers.partners.airalo.com, read 2026-12). Unknown fields are ignored; anything we can't map safely is
 * dropped and counted, never guessed. Checked against Airalo's sandbox before anything is called live.
 */

type J = Record<string, unknown>;
const obj = (v: unknown): J | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as J) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const int = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && Number.isInteger(n) ? n : null;
};

/** Airalo lists global packages under "world"; other slugs without a country are regions (asia, europe…). */
export function packageKind(countryCode: string | null, slug: string): EsimPackageKind {
  if (countryCode) return 'LOCAL';
  return /^(world|global)/i.test(slug) ? 'GLOBAL' : 'REGIONAL';
}

/** Price in a currency from Airalo's `{ net_price: { USD: 4.5 } }` maps. */
const priceIn = (prices: unknown, kind: 'net_price' | 'recommended_retail_price', currency: string) => num(obj(obj(prices)?.[kind])?.[currency]);

export function mapPackages(json: unknown, currency = 'USD'): EsimCatalogue {
  const out: SupplierEsimPackage[] = [];
  const warnings: string[] = [];
  let dropped = 0;
  for (const item of arr(obj(json)?.data)) {
    const d = obj(item);
    const slug = str(d?.slug);
    if (!d || !slug) {
      dropped++;
      continue;
    }
    const countryCode = str(d.country_code)?.toUpperCase() ?? null;
    const kind = packageKind(countryCode, slug);
    const destination = countryCode ?? slug.toLowerCase();
    const destinationName = str(d.title) ?? destination;
    for (const opItem of arr(d.operators)) {
      const op = obj(opItem);
      if (!op) {
        dropped++;
        continue;
      }
      const countries = countryCode
        ? [countryCode]
        : arr(op.countries)
            .map((c) => str(obj(c)?.country_code)?.toUpperCase())
            .filter((c): c is string => !!c && /^[A-Z]{2}$/.test(c));
      if (!countries.length) {
        dropped += arr(op.packages).length;
        warnings.push(`Packages for ${destinationName} list no countries; skipped`);
        continue;
      }
      const networks: EsimNetwork[] = arr(op.coverages).flatMap((c) => {
        const cov = obj(c);
        const country = str(cov?.code ?? cov?.name)?.toUpperCase() ?? '';
        return arr(cov?.networks).map((n) => ({ country, name: str(obj(n)?.name) ?? '', types: arr(obj(n)?.types).map(String) })).filter((n) => n.name);
      });
      for (const pItem of arr(op.packages)) {
        const p = obj(pItem);
        const id = str(p?.id);
        const type = str(p?.type) ?? 'sim';
        // Top-ups need the eSIM they top up; not sold yet.
        if (type !== 'sim') continue;
        const days = int(p?.day);
        const unlimited = p?.is_unlimited === true;
        const mb = unlimited ? null : int(p?.amount);
        const price = priceIn(p?.prices, 'net_price', currency) ?? (currency === 'USD' ? num(p?.net_price) : null);
        if (!p || !id || !days || days <= 0 || price === null || price <= 0 || (!unlimited && (mb === null || mb <= 0))) {
          dropped++;
          continue;
        }
        const dataLabel = str(p.data) ?? esimDataLabel(mb, unlimited);
        out.push({
          packageId: id,
          title: str(p.title) ?? `${destinationName} ${dataLabel} · ${days} days`,
          kind,
          destination,
          destinationName,
          countries,
          operatorName: str(op.title) ?? 'Airalo',
          dataMb: mb,
          unlimited,
          dataLabel,
          validityDays: days,
          voiceMinutes: int(p.voice),
          sms: int(p.text),
          networks,
          fairUsage: p.is_fair_usage_policy === true ? (str(p.fair_usage_policy) ?? 'Fair usage policy applies') : null,
          kyc: op.is_kyc_verify === true,
          rechargeable: op.rechargeability === true,
          price,
          currency,
          retailPrice: priceIn(p.prices, 'recommended_retail_price', currency),
        });
      }
    }
  }
  return { packages: out, droppedItems: dropped, warnings: [...new Set(warnings)] };
}

/** Next page number from Airalo's `meta` / `links`, or null on the last page. */
export function nextPage(json: unknown): number | null {
  const meta = obj(obj(json)?.meta);
  const current = int(meta?.current_page);
  const last = int(meta?.last_page);
  if (current !== null && last !== null) return current < last ? current + 1 : null;
  return obj(obj(json)?.links)?.next ? (current ?? 1) + 1 : null;
}

/** Airalo's installation HTML (`<ol><li>…`) as plain steps. */
export function htmlSteps(html: unknown): string[] {
  const s = str(html);
  if (!s) return [];
  const items = [...s.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => m[1]);
  const parts = items.length ? items : s.split(/<br\s*\/?>|\n/i);
  return parts
    .map((t) =>
      t
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#39;|&rsquo;/g, '’')
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .slice(0, 20);
}

/** `{ "1": "…", "2": "…" }` → ordered steps. */
const numberedSteps = (v: unknown): string[] =>
  Object.entries(obj(v) ?? {})
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, t]) => str(t))
    .filter((t): t is string => !!t);

/** GET /v2/sims/{iccid}/instructions → installation steps (iOS first; Android when there is no iOS entry). */
export function mapInstructions(json: unknown): EsimInstallation | null {
  const ins = obj(obj(obj(json)?.data)?.instructions);
  const item = obj(arr(ins?.ios)[0]) ?? obj(arr(ins?.android)[0]);
  if (!item) return null;
  const qr = obj(item.installation_via_qr_code);
  const manual = obj(item.installation_manual);
  const net = obj(item.network_setup);
  return {
    qrSteps: numberedSteps(qr?.steps),
    manualSteps: numberedSteps(manual?.steps),
    networkSteps: numberedSteps(net?.steps),
    apn: str(net?.apn_value),
    roaming: net?.is_roaming !== false,
    guideUrl: null,
  };
}

/** The installation steps carried on an order itself, when the instructions call isn't available. */
export function orderInstallation(order: J): EsimInstallation {
  const sim = obj(arr(order.sims)[0]);
  return {
    qrSteps: htmlSteps(order.qrcode_installation),
    manualSteps: htmlSteps(order.manual_installation),
    networkSteps: [],
    apn: str(sim?.apn_value),
    roaming: sim?.is_roaming !== false,
    guideUrl: str(obj(order.installation_guides)?.en),
  };
}

export function mapSims(order: J): DeliveredSim[] {
  return arr(order.sims)
    .map((s) => {
      const sim = obj(s);
      const iccid = str(sim?.iccid);
      // `qrcode` is the full "LPA:1$smdp$code"; build it from lpa + matching_id when absent.
      const lpa = str(sim?.qrcode) ?? (str(sim?.lpa) && str(sim?.matching_id) ? `LPA:1$${str(sim?.lpa)}$${str(sim?.matching_id)}` : null);
      if (!iccid || !lpa) return null;
      return { iccid, lpa, appleInstallUrl: str(sim?.direct_apple_installation_url), androidInstallUrl: str(sim?.direct_android_installation_url) };
    })
    .filter((s): s is DeliveredSim => !!s);
}

/** A completed order (POST /v2/orders data, or one order from GET /v2/orders). */
export function mapOrder(order: J, quantity: number): EsimOrderResult {
  const sims = mapSims(order);
  const base = {
    orderId: str(order.id),
    orderCode: str(order.code),
    sims,
    installation: orderInstallation(order),
    charged: num(order.price),
    currency: str(order.currency),
  };
  if (sims.length !== quantity) {
    // An order without all its eSIMs isn't delivered; find out what happened rather than order again.
    return { ...base, outcome: 'PENDING', message: `The supplier returned ${sims.length} of ${quantity} eSIMs` };
  }
  return { ...base, outcome: 'DELIVERED', message: null };
}

/** Airalo's 422 body → refused order. `retryable` for stock, maintenance and credit problems. */
export function mapOrderRefusal(status: number, json: unknown): EsimOrderResult {
  const body = obj(json);
  const data = obj(body?.data);
  const fields = data ? Object.values(data).map((v) => (Array.isArray(v) ? v.join(' ') : String(v))) : [];
  const message = [str(obj(body?.meta)?.message), ...fields, str(body?.reason), str(body?.message)].filter(Boolean).join(': ') || `HTTP ${status}`;
  const retryable = status === 429 || /quantity is not available|stock|maintenance|credit|insufficient|try again|unexpected/i.test(message);
  return { outcome: 'FAILED', retryable, orderId: null, orderCode: null, sims: [], installation: null, charged: null, currency: null, message };
}

export function mapUsage(json: unknown): EsimUsage {
  const d = obj(obj(json)?.data) ?? {};
  const unlimited = d.is_unlimited === true;
  const raw = str(d.status)?.toUpperCase() ?? 'UNKNOWN';
  const status = (['NOT_ACTIVE', 'ACTIVE', 'FINISHED', 'EXPIRED'].includes(raw) ? raw : 'UNKNOWN') as EsimUsage['status'];
  const expired = str(d.expired_at);
  const at = expired ? Date.parse(`${expired.replace(' ', 'T')}Z`) : NaN;
  return {
    status,
    totalMb: unlimited ? null : int(d.total),
    remainingMb: unlimited ? null : int(d.remaining),
    unlimited,
    expiresAt: Number.isNaN(at) ? null : new Date(at).toISOString(),
  };
}
