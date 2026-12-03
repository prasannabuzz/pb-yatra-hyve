import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from '../../config/env';
import { AppError } from '../../core/errors';
import { httpRequest } from '../../core/http-client';
import type { CallbackData, IPaymentGateway, PaymentInitiation, PaymentInitiationInput, VerificationInput, VerificationResult } from './types';

/**
 * Fonepay web payment (merchant redirect + server-side verification).
 *
 * BUILT FROM THE PUBLISHED SPECIFICATION, NOT YET CERTIFIED against the Fonepay dev environment: field names,
 * the DV signature order and the verification response must be confirmed with a merchant account before the
 * method is enabled for customers. It is off until FONEPAY_MERCHANT_CODE and FONEPAY_SECRET_KEY are set.
 *
 *   redirect  GET {base}/api/merchantRequest?PID&MD=P&PRN&AMT&CRN=NPR&DT=MM/DD/YYYY&R1&R2&RU&DV
 *   return    RU?PRN&PID&PS&RC&UID&BC&INI&P_AMT&R_AMT&DV
 *   verify    GET {base}/api/merchantRequest/verificationMerchant?PRN&PID&BID&AMT&UID&DV   (XML response)
 *
 * DV = hex HMAC-SHA512(secret, values joined with ","). Verification needs the UID and bank code from the
 * return redirect, so a payer who never comes back can't be verified automatically (Operations follows up).
 */
const BASE = { dev: 'https://dev-clientapi.fonepay.com', live: 'https://clientapi.fonepay.com' };

export const fonepayDv = (secret: string, values: (string | number)[]) => createHmac('sha512', secret).update(values.map(String).join(',')).digest('hex');

/** MM/DD/YYYY in Nepal time. */
const fonepayDate = (d: Date) => {
  const t = new Date(d.getTime() + 345 * 60_000).toISOString();
  return `${t.slice(5, 7)}/${t.slice(8, 10)}/${t.slice(0, 4)}`;
};
const amountText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const xmlValue = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i'))?.[1]?.trim() ?? null;

export class FonepayGateway implements IPaymentGateway {
  readonly code = 'fonepay';
  readonly displayName = 'Fonepay';
  constructor(
    private readonly cfg: Env,
    private readonly opts: { baseUrl?: string; now?: () => Date } = {},
  ) {}

  isConfigured() {
    return Boolean(this.cfg.FONEPAY_MERCHANT_CODE && this.cfg.FONEPAY_SECRET_KEY);
  }
  environment() {
    return this.cfg.FONEPAY_ENV === 'live' ? 'production' : 'dev';
  }
  private base() {
    return this.opts.baseUrl ?? BASE[this.cfg.FONEPAY_ENV];
  }

  async initiate(i: PaymentInitiationInput): Promise<PaymentInitiation> {
    if (!this.isConfigured()) throw new AppError('PAYMENT_GATEWAY_NOT_CONFIGURED', 'Fonepay is not configured');
    const p = {
      PID: this.cfg.FONEPAY_MERCHANT_CODE!,
      MD: 'P',
      PRN: i.merchantReference,
      AMT: amountText(i.amount),
      CRN: 'NPR',
      DT: fonepayDate(this.opts.now?.() ?? new Date()),
      R1: `YatraHyve ${i.bookingReference}`.slice(0, 160),
      R2: 'N/A',
      RU: i.successUrl,
    };
    const DV = fonepayDv(this.cfg.FONEPAY_SECRET_KEY!, [p.PID, p.MD, p.PRN, p.AMT, p.CRN, p.DT, p.R1, p.R2, p.RU]);
    const url = new URL(`${this.base()}/api/merchantRequest`);
    for (const [k, v] of Object.entries({ ...p, DV })) url.searchParams.set(k, v);
    return { kind: 'redirect', url: url.toString(), gatewayReference: null };
  }

  /** Our gateway reference is "UID|BC": verification needs both. Only trusted when the DV matches. */
  parseCallback(q: Record<string, unknown>): CallbackData {
    const s = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : '');
    if (!s('PRN') || !s('DV')) return { gatewayReference: null, claimedStatus: s('PS') || null, signatureValid: null, raw: q };
    let signatureValid: boolean | null = null;
    if (this.cfg.FONEPAY_SECRET_KEY) {
      const expected = Buffer.from(fonepayDv(this.cfg.FONEPAY_SECRET_KEY, ['PRN', 'PID', 'PS', 'RC', 'UID', 'BC', 'INI', 'P_AMT', 'R_AMT'].map(s)).toLowerCase());
      const got = Buffer.from(s('DV').toLowerCase());
      signatureValid = expected.length === got.length && timingSafeEqual(expected, got);
    }
    return {
      gatewayReference: s('UID') ? `${s('UID')}|${s('BC')}` : null,
      claimedStatus: s('PS') === 'true' ? 'success' : s('PS') || null,
      signatureValid,
      raw: { PRN: s('PRN'), PS: s('PS'), RC: s('RC'), UID: s('UID'), BC: s('BC'), P_AMT: s('P_AMT') },
    };
  }

  referenceFromCallback(q: Record<string, unknown>) {
    return typeof q.PRN === 'string' ? q.PRN : null;
  }

  async verify(v: VerificationInput): Promise<VerificationResult> {
    if (!this.isConfigured()) throw new AppError('PAYMENT_GATEWAY_NOT_CONFIGURED', 'Fonepay is not configured');
    if (!v.gatewayReference) return { status: 'PENDING', gatewayReference: null, amount: null, message: 'Waiting for the payer to return from Fonepay', raw: null };
    const [uid, bid = ''] = v.gatewayReference.split('|');
    const pid = this.cfg.FONEPAY_MERCHANT_CODE!;
    const amt = amountText(v.amount);
    const url = new URL(`${this.base()}/api/merchantRequest/verificationMerchant`);
    for (const [k, val] of Object.entries({ PRN: v.merchantReference, PID: pid, BID: bid, AMT: amt, UID: uid, DV: fonepayDv(this.cfg.FONEPAY_SECRET_KEY!, [pid, amt, v.merchantReference, bid, uid]) })) url.searchParams.set(k, val);
    const res = await httpRequest({ provider: 'fonepay', operation: 'payment-verify', method: 'GET', url: url.toString(), timeoutMs: 15000, bookingId: v.bookingId, retries: 1, textResponse: true });
    const xml = res.text ?? '';
    const code = (xmlValue(xml, 'response_code') ?? '').toLowerCase();
    const success = (xmlValue(xml, 'success') ?? '').toLowerCase() === 'true';
    const amountRaw = xmlValue(xml, 'txnAmount') ?? xmlValue(xml, 'amount');
    const amount = amountRaw != null && amountRaw !== '' && !Number.isNaN(Number(amountRaw)) ? Number(amountRaw) : null;
    const message = xmlValue(xml, 'message');
    const raw = { response_code: code, success, amount, message };
    if (res.status < 400 && code === 'successful' && success) return { status: 'SUCCESS', gatewayReference: v.gatewayReference, amount, message: null, raw };
    if (res.status >= 400 || !code) return { status: 'PENDING', gatewayReference: v.gatewayReference, amount, message: message ?? `HTTP ${res.status}`, raw };
    return { status: 'FAILED', gatewayReference: v.gatewayReference, amount, message: message ?? code, raw };
  }
}
