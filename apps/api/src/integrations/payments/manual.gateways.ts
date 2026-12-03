import { AppError } from '../../core/errors';
import type { CallbackData, IPaymentGateway, PaymentInitiation, PaymentInitiationInput, VerificationResult } from './types';

/**
 * Bank transfer (1.7): the payer transfers to our account using the payment reference, reports it, and finance
 * confirms against the bank statement (Operations → Bank transfers). Nothing here talks to a bank; "verify"
 * only ever answers PENDING, and the payment settles when finance confirms it.
 */
export class BankTransferMethod implements IPaymentGateway {
  readonly code = 'bank_transfer';
  readonly displayName = 'Bank transfer';
  isConfigured() {
    return true; // availability is decided by the method settings (enabled + instructions)
  }
  environment() {
    return 'manual';
  }
  async initiate(i: PaymentInitiationInput): Promise<PaymentInitiation> {
    if (!i.instructions?.trim()) throw new AppError('PAYMENT_GATEWAY_NOT_CONFIGURED', 'Bank transfer details have not been set up');
    return { kind: 'instructions', instructions: i.instructions, reference: i.merchantReference, amount: i.amount, gatewayReference: null };
  }
  parseCallback(q: Record<string, unknown>): CallbackData {
    return { gatewayReference: null, claimedStatus: null, signatureValid: null, raw: q };
  }
  async verify(): Promise<VerificationResult> {
    return { status: 'PENDING', gatewayReference: null, amount: null, message: 'Waiting for finance to confirm the transfer', raw: null };
  }
}

/**
 * Agency wallet (1.7): settled at once inside the booking transaction (`payFromWallet`), so it never goes
 * through initiate/verify.
 */
export class AgencyWalletMethod implements IPaymentGateway {
  readonly code = 'wallet';
  readonly displayName = 'Agency wallet';
  isConfigured() {
    return true;
  }
  environment() {
    return 'internal';
  }
  async initiate(): Promise<PaymentInitiation> {
    throw new AppError('VALIDATION_ERROR', 'Wallet payments are made by the agency from the Business portal');
  }
  parseCallback(q: Record<string, unknown>): CallbackData {
    return { gatewayReference: null, claimedStatus: null, signatureValid: null, raw: q };
  }
  async verify(): Promise<VerificationResult> {
    return { status: 'PENDING', gatewayReference: null, amount: null, message: 'Wallet payments settle at once', raw: null };
  }
}
