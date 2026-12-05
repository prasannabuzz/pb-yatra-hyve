export interface PaymentInitiationInput {
  merchantReference: string;
  amount: number; // NPR
  bookingReference: string;
  contact: { name: string; email: string; phone: string };
  successUrl: string;
  failureUrl: string;
  /** For provider call logs; null for an agency wallet top-up (5.5). */
  bookingId: string | null;
  /** What the payer sees at the gateway, when not a booking ("YatraHyve wallet top-up TU…"). */
  description?: string;
  /** Bank transfer: account details from the method's settings. */
  instructions?: string | null;
}

export type PaymentInitiation =
  | { kind: 'redirect'; url: string; gatewayReference: string | null }
  | { kind: 'form'; action: string; method: 'POST'; fields: Record<string, string>; gatewayReference: string | null }
  /** Manual bank transfer: show the instructions; finance confirms later. */
  | { kind: 'instructions'; instructions: string; reference: string; amount: number; gatewayReference: null }
  /** Settled at once (agency wallet). */
  | { kind: 'completed'; gatewayReference: string | null };

export interface CallbackData {
  /** Gateway reference carried on the callback (e.g. Khalti pidx). Never trusted for status. */
  gatewayReference: string | null;
  /** What the browser claims — logged only. */
  claimedStatus: string | null;
  /** Signature on callback payload, when the gateway signs it. */
  signatureValid: boolean | null;
  raw: unknown;
}

export interface VerificationInput {
  merchantReference: string;
  gatewayReference: string | null;
  amount: number;
  bookingId: string | null;
}

export interface VerificationResult {
  status: 'SUCCESS' | 'PENDING' | 'FAILED';
  gatewayReference: string | null;
  amount: number | null; // verified amount in NPR
  message: string | null;
  raw: unknown;
}

export interface IPaymentGateway {
  readonly code: string;
  readonly displayName: string;
  isConfigured(): boolean;
  environment(): string;
  initiate(input: PaymentInitiationInput): Promise<PaymentInitiation>;
  parseCallback(query: Record<string, unknown>): CallbackData;
  /**
   * For gateways whose return URL is fixed at merchant registration (connectIPS), our merchant reference is
   * read from the callback query instead of the URL path.
   */
  referenceFromCallback?(query: Record<string, unknown>): string | null;
  /** Server-to-server status check — the only source of truth for payment status. */
  verify(input: VerificationInput): Promise<VerificationResult>;
}
