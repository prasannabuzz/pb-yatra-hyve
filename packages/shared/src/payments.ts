/**
 * Payment methods (milestone 1.7).
 *
 * Every way to pay is a "method": online gateways (eSewa, Khalti, Fonepay, ConnectIPS), a manual bank
 * transfer that finance confirms, and the agency wallet. Which methods each channel offers, in what order and
 * within what limits, is set in Operations (`payment_gateway_configs`). A method is offered only when it is
 * enabled for the channel AND the server has working credentials for it.
 */
export const PAYMENT_CHANNELS = ['B2C', 'B2B'] as const;
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];
export const PAYMENT_CHANNEL_LABELS: Record<PaymentChannel, string> = { B2C: 'Customers (website & app)', B2B: 'Agencies (Business portal)' };

export type PaymentMethodKind = 'gateway' | 'bank_transfer' | 'wallet';

export interface PaymentMethodInfo {
  name: string;
  kind: PaymentMethodKind;
  /** Channels this method can ever be offered on. */
  channels: readonly PaymentChannel[];
  /** One line for staff: what it is and what it needs. */
  about: string;
}

export const PAYMENT_METHOD_INFO: Record<string, PaymentMethodInfo> = {
  esewa: { name: 'eSewa', kind: 'gateway', channels: ['B2C', 'B2B'], about: 'eSewa ePay v2. Needs ESEWA_PRODUCT_CODE and ESEWA_SECRET_KEY.' },
  khalti: { name: 'Khalti', kind: 'gateway', channels: ['B2C', 'B2B'], about: 'Khalti ePayment (KPG-2). Needs KHALTI_SECRET_KEY.' },
  fonepay: { name: 'Fonepay', kind: 'gateway', channels: ['B2C', 'B2B'], about: 'Fonepay web payment. Needs FONEPAY_MERCHANT_CODE and FONEPAY_SECRET_KEY. Built from the published spec; not yet certified on the Fonepay sandbox.' },
  connectips: { name: 'connectIPS', kind: 'gateway', channels: ['B2C', 'B2B'], about: 'connectIPS e-payment (bank account). Needs CONNECTIPS_* and the merchant signing key. Built from the published spec; not yet certified on the connectIPS UAT.' },
  bank_transfer: { name: 'Bank transfer', kind: 'bank_transfer', channels: ['B2C'], about: 'The customer transfers to your bank account and reports it; finance confirms against the bank statement.' },
  wallet: { name: 'Agency wallet', kind: 'wallet', channels: ['B2B'], about: 'Paid instantly from the agency’s prepaid wallet and credit limit.' },
  dev: { name: 'Test payment', kind: 'gateway', channels: ['B2C', 'B2B'], about: 'Simulated gateway for development. Never available in production.' },
};
export const paymentMethodName = (code: string) => PAYMENT_METHOD_INFO[code]?.name ?? code;

/** Operations → Payment methods: one row per method × channel. */
export interface PaymentMethodConfigView {
  id: string;
  method: string;
  name: string;
  kind: PaymentMethodKind;
  channel: PaymentChannel;
  enabled: boolean;
  sortOrder: number;
  /** Customer-facing name override. */
  label: string | null;
  minAmount: number | null;
  maxAmount: number | null;
  /** Only offer when the booking's hold lasts at least this long (bank transfer: finance needs time). */
  minHoldMinutes: number | null;
  /** Bank transfer: account details and steps shown to the customer. */
  instructions: string | null;
  version: number;
  updatedAt: string;
  updatedByName: string | null;
  /** Does this server have working credentials? */
  configured: boolean;
  environment: string | null;
  /** Actually offered: enabled and configured. */
  live: boolean;
  about: string;
}

/** What a payer sees for one booking. */
export interface PaymentMethodOption {
  code: string;
  name: string;
  kind: PaymentMethodKind;
  environment: string;
  available: boolean;
  /** Why it can't be used for this booking, in plain words. */
  reason: string | null;
}

/** Bank transfer details on a pending payment (customer view). */
export interface BankTransferDetails {
  instructions: string;
  /** Put this in the transfer remarks so finance can match it. */
  reference: string;
  amount: number;
  reportedReference: string | null;
  reportedAt: string | null;
}

/** Operations → Bank transfers. */
export interface BankTransferView {
  paymentId: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'REFUNDED';
  reference: string;
  amount: number;
  bookingReference: string;
  bookingStatus: string;
  customer: string;
  holdExpiresAt: string | null;
  reportedReference: string | null;
  reportedDepositDate: string | null;
  reportedNote: string | null;
  reportedAt: string | null;
  verifiedAmount: number | null;
  failureReason: string | null;
  decidedByName: string | null;
  createdAt: string;
  verifiedAt: string | null;
}
