/**
 * Buddha Air Net Fare (Flight Booking API Documentation §8):
 *   VAT = 13% × (FareCharge + Surcharge − Commission)   unless GST applies
 *   GST =  5% × (FareCharge + Surcharge − Commission)   only GST sectors, never on AVT fares
 *   Net = FareCharge + Surcharge − Commission + VAT + GST + PSC
 * All arithmetic in integer paisa to avoid float drift.
 *
 * Markup, fees, discounts and the commission amount come from pricing rules: see modules/pricing/engine.ts.
 */
const toPaisa = (npr: number) => Math.round(npr * 100);
const toNpr = (paisa: number) => Math.round(paisa) / 100;

export interface NetFareInput {
  fareCharge: number;
  surcharge: number;
  commission: number;
  psc: number;
  taxRegime: 'VAT' | 'GST';
  isAvtFare: boolean;
}

export interface NetFare {
  fareCharge: number;
  surcharge: number;
  commission: number;
  vat: number;
  gst: number;
  psc: number;
  netFare: number;
}

export function calculateNetFare(i: NetFareInput): NetFare {
  if ([i.fareCharge, i.surcharge, i.commission, i.psc].some((v) => !Number.isFinite(v) || v < 0)) {
    throw new Error('Fare components must be non-negative numbers');
  }
  const gross = toPaisa(i.fareCharge) + toPaisa(i.surcharge);
  // Commission cannot exceed the taxable fare.
  const commission = Math.min(toPaisa(i.commission), gross);
  const taxable = gross - commission;
  const vat = i.taxRegime === 'VAT' ? Math.round(taxable * 0.13) : 0;
  const gst = i.taxRegime === 'GST' && !i.isAvtFare ? Math.round(taxable * 0.05) : 0;
  const psc = toPaisa(i.psc);
  return {
    fareCharge: i.fareCharge,
    surcharge: i.surcharge,
    commission: toNpr(commission),
    vat: toNpr(vat),
    gst: toNpr(gst),
    psc: i.psc,
    netFare: toNpr(taxable + vat + gst + psc),
  };
}

export function taxRegimeFor(origin: string, destination: string, stated: 'VAT' | 'GST' | null, gstSectors: string[]): 'VAT' | 'GST' {
  if (stated) return stated;
  return gstSectors.includes(`${origin}-${destination}`) ? 'GST' : 'VAT';
}

export const sumMoney = (...v: number[]) => toNpr(v.reduce((s, x) => s + toPaisa(x), 0));
