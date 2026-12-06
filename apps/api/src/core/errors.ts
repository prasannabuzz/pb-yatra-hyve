export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'INVALID_STATE_TRANSITION'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_INVALID_RESPONSE'
  | 'PROVIDER_REJECTED'
  | 'CAPABILITY_NOT_SUPPORTED'
  | 'FLIGHT_UNAVAILABLE'
  | 'SEAT_UNAVAILABLE'
  | 'ROOM_UNAVAILABLE'
  | 'FARE_CHANGED'
  | 'OFFER_EXPIRED'
  | 'HOLD_EXPIRED'
  | 'PAYMENT_GATEWAY_NOT_CONFIGURED'
  | 'PAYMENT_VERIFICATION_FAILED'
  | 'COUPON_NOT_VALID'
  | 'PRODUCT_UNAVAILABLE'
  | 'FX_RATE_UNAVAILABLE'
  | 'SANDBOX_LIVE_SUPPLIER'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'IDEMPOTENCY_IN_PROGRESS'
  | 'STOREFRONT_UNAVAILABLE'
  | 'INTERNAL_ERROR';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INVALID_STATE_TRANSITION: 409,
  PROVIDER_NOT_CONFIGURED: 503,
  PROVIDER_UNAVAILABLE: 502,
  PROVIDER_TIMEOUT: 504,
  PROVIDER_INVALID_RESPONSE: 502,
  PROVIDER_REJECTED: 422,
  CAPABILITY_NOT_SUPPORTED: 422,
  FLIGHT_UNAVAILABLE: 409,
  SEAT_UNAVAILABLE: 409,
  ROOM_UNAVAILABLE: 409,
  FARE_CHANGED: 409,
  OFFER_EXPIRED: 410,
  HOLD_EXPIRED: 410,
  PAYMENT_GATEWAY_NOT_CONFIGURED: 503,
  PAYMENT_VERIFICATION_FAILED: 402,
  COUPON_NOT_VALID: 422,
  PRODUCT_UNAVAILABLE: 503,
  FX_RATE_UNAVAILABLE: 503,
  SANDBOX_LIVE_SUPPLIER: 403,
  IDEMPOTENCY_KEY_REUSED: 422,
  IDEMPOTENCY_IN_PROGRESS: 409,
  STOREFRONT_UNAVAILABLE: 404,
  INTERNAL_ERROR: 500,
};

/** A product type whose fulfilment isn't built yet (6.1): new types never fall into the flight path. */
export function productNotSupported(productType: string, what: string): AppError {
  return new AppError('CAPABILITY_NOT_SUPPORTED', `${what} isn't available for ${productType.toLowerCase()} bookings yet`);
}

export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.status = STATUS[code];
  }
}

export const isAppError = (e: unknown): e is AppError => e instanceof AppError;

/** A Postgres unique-constraint violation, possibly wrapped by the driver or Drizzle. */
export function isUniqueViolation(e: unknown): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (let x: any = e, i = 0; x && i < 4; x = x.cause, i++) {
    if (x.code === '23505' || /duplicate key|unique constraint/i.test(String(x.message ?? ''))) return true;
  }
  return false;
}
