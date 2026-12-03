import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import type { Env } from '../../config/env';
import { AppError } from '../../core/errors';
import { httpRequest } from '../../core/http-client';
import type { CallbackData, IPaymentGateway, PaymentInitiation, PaymentInitiationInput, VerificationInput, VerificationResult } from './types';

/**
 * connectIPS e-payment (NCHL): form POST to the gateway login page, then server-side validation.
 *
 * BUILT FROM THE PUBLISHED SPECIFICATION, NOT YET CERTIFIED against the connectIPS UAT. Confirm the token
 * strings and the validation response with NCHL before enabling it for customers. It is off until all
 * CONNECTIPS_* settings and the signing key are present.
 *
 *   TOKEN (payment)    = base64(SHA256withRSA("MERCHANTID=..,APPID=..,APPNAME=..,TXNID=..,TXNDATE=..,TXNCRNCY=NPR,
 *                         TXNAMT=..,REFERENCEID=..,REMARKS=..,PARTICULARS=..,TOKEN=TOKEN"))
 *   TOKEN (validation) = base64(SHA256withRSA("MERCHANTID=..,APPID=..,REFERENCEID=..,TXNAMT=.."))
 *   Amounts are in paisa. The success/failure URLs are fixed in the merchant registration and carry ?TXNID=…,
 *   so register https://<api>/api/payments/callback/connectips as both.
 */
const HOSTS = {
  uat: { form: 'https://uat.connectips.com/connectipswebgw/loginpage', validate: 'https://uat.connectips.com/connectipswebws/api/creditor/validatetxn' },
  live: { form: 'https://login.connectips.com/connectipswebgw/loginpage', validate: 'https://login.connectips.com/connectipswebws/api/creditor/validatetxn' },
};

export function connectipsKey(pemOrBase64: string): KeyObject {
  const pem = pemOrBase64.includes('-----BEGIN') ? pemOrBase64.replace(/\\n/g, '\n') : Buffer.from(pemOrBase64, 'base64').toString('utf8');
  return createPrivateKey(pem);
}
export const connectipsSign = (key: KeyObject, message: string) => createSign('RSA-SHA256').update(message).sign(key, 'base64');

/** DD-MM-YYYY in Nepal time. */
const ipsDate = (d: Date) => {
  const t = new Date(d.getTime() + 345 * 60_000).toISOString();
  return `${t.slice(8, 10)}-${t.slice(5, 7)}-${t.slice(0, 4)}`;
};

export class ConnectIpsGateway implements IPaymentGateway {
  readonly code = 'connectips';
  readonly displayName = 'connectIPS';
  private key: KeyObject | null = null;
  constructor(
    private readonly cfg: Env,
    private readonly opts: { formUrl?: string; validateUrl?: string; now?: () => Date } = {},
  ) {}

  isConfigured() {
    const c = this.cfg;
    if (!(c.CONNECTIPS_MERCHANT_ID && c.CONNECTIPS_APP_ID && c.CONNECTIPS_APP_NAME && c.CONNECTIPS_APP_PASSWORD && c.CONNECTIPS_PRIVATE_KEY)) return false;
    try {
      this.signingKey();
      return true;
    } catch {
      return false; // unreadable key: treat as not configured rather than failing every payment
    }
  }
  environment() {
    return this.cfg.CONNECTIPS_ENV === 'live' ? 'production' : 'uat';
  }
  private signingKey() {
    this.key ??= connectipsKey(this.cfg.CONNECTIPS_PRIVATE_KEY!);
    return this.key;
  }

  async initiate(i: PaymentInitiationInput): Promise<PaymentInitiation> {
    if (!this.isConfigured()) throw new AppError('PAYMENT_GATEWAY_NOT_CONFIGURED', 'connectIPS is not configured');
    const f: Record<string, string> = {
      MERCHANTID: this.cfg.CONNECTIPS_MERCHANT_ID!,
      APPID: this.cfg.CONNECTIPS_APP_ID!,
      APPNAME: this.cfg.CONNECTIPS_APP_NAME!,
      TXNID: i.merchantReference.slice(0, 20),
      TXNDATE: ipsDate(this.opts.now?.() ?? new Date()),
      TXNCRNCY: 'NPR',
      TXNAMT: String(Math.round(i.amount * 100)),
      REFERENCEID: i.bookingReference,
      REMARKS: `YatraHyve ${i.bookingReference}`.slice(0, 50),
      PARTICULARS: `Booking ${i.bookingReference}`.slice(0, 100),
    };
    const message = ['MERCHANTID', 'APPID', 'APPNAME', 'TXNID', 'TXNDATE', 'TXNCRNCY', 'TXNAMT', 'REFERENCEID', 'REMARKS', 'PARTICULARS'].map((k) => `${k}=${f[k]}`).join(',') + ',TOKEN=TOKEN';
    f.TOKEN = connectipsSign(this.signingKey(), message);
    return { kind: 'form', action: this.opts.formUrl ?? HOSTS[this.cfg.CONNECTIPS_ENV].form, method: 'POST', fields: f, gatewayReference: null };
  }

  parseCallback(q: Record<string, unknown>): CallbackData {
    // The redirect carries only the transaction id; status comes from validation.
    return { gatewayReference: null, claimedStatus: null, signatureValid: null, raw: { TXNID: typeof q.TXNID === 'string' ? q.TXNID : null } };
  }

  referenceFromCallback(q: Record<string, unknown>) {
    return typeof q.TXNID === 'string' ? q.TXNID : null;
  }

  async verify(v: VerificationInput): Promise<VerificationResult> {
    if (!this.isConfigured()) throw new AppError('PAYMENT_GATEWAY_NOT_CONFIGURED', 'connectIPS is not configured');
    const txnAmt = String(Math.round(v.amount * 100));
    const referenceId = v.merchantReference.slice(0, 20);
    const merchantId = this.cfg.CONNECTIPS_MERCHANT_ID!;
    const appId = this.cfg.CONNECTIPS_APP_ID!;
    const token = connectipsSign(this.signingKey(), `MERCHANTID=${merchantId},APPID=${appId},REFERENCEID=${referenceId},TXNAMT=${txnAmt}`);
    const res = await httpRequest<Record<string, unknown>>({
      provider: 'connectips',
      operation: 'payment-validate',
      method: 'POST',
      url: this.opts.validateUrl ?? HOSTS[this.cfg.CONNECTIPS_ENV].validate,
      headers: { Authorization: `Basic ${Buffer.from(`${appId}:${this.cfg.CONNECTIPS_APP_PASSWORD}`).toString('base64')}` },
      body: { merchantId: Number.isNaN(Number(merchantId)) ? merchantId : Number(merchantId), appId, referenceId, txnAmt, token },
      timeoutMs: 15000,
      bookingId: v.bookingId,
      retries: 1,
    });
    const j = res.json ?? {};
    const status = String(j.status ?? '').toUpperCase();
    const paisa = j.txnAmt != null ? Number(j.txnAmt) : null;
    const amount = paisa != null && !Number.isNaN(paisa) ? paisa / 100 : null;
    const message = typeof j.statusDesc === 'string' ? j.statusDesc : null;
    const raw = { status, statusDesc: message, txnAmt: j.txnAmt ?? null };
    if (status === 'SUCCESS') return { status: 'SUCCESS', gatewayReference: referenceId, amount, message: null, raw };
    if (status === 'FAILED') return { status: 'FAILED', gatewayReference: referenceId, amount, message: message ?? 'Failed', raw };
    // ERROR / unknown: the bank may not have settled yet; keep checking.
    return { status: 'PENDING', gatewayReference: referenceId, amount, message: message ?? (status || `HTTP ${res.status}`), raw };
  }
}
