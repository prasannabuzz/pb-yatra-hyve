/**
 * A promo code picked on the Offers page (4.2), carried to the next checkout in this tab. Nothing is held:
 * checkout checks the code against the trip, and the booking checks it again.
 */
const KEY = 'yh.promo';

export function pendingPromo(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setPendingPromo(code: string | null) {
  try {
    if (code) sessionStorage.setItem(KEY, code);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private mode: the customer can type the code */
  }
}
