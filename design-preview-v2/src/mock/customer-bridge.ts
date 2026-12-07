/**
 * Customer app, V2 only: production's own demo transport (apps/web/src/demo/customer-mock.ts) covers domestic flights,
 * buses, accounts and support. It has no demo data for international flights, eSIM, hotels, tours, insurance or
 * rentals, so those searches would fail. serve.mjs points apps/web/src/lib/api.ts's import of customer-mock at this
 * module (in memory, for this server only): product requests are answered from the V2 catalogue and booked into the
 * same demo booking store, and everything else goes to the production demo module unchanged.
 */
import * as real from '@web/demo/customer-mock';
import { ApiError } from '@web/lib/api';
import { COUPON_REFUSALS, OFFERINGS, normalizeCouponCode, statusLabel, type BookingSummary } from '@yatrahyve/shared';
import { MockError } from './transport';
import * as P from './products';

export const { DEMO_OTP, completeDemoPayment, resetCustomerDemo } = real;

const st = P.productStore('customer');
/** Production's demo store key (apps/web/src/demo/customer-mock.ts): bookings made here join the same list. */
const CUSTOMER_KEY = 'yatrahyve.demo.customer.v2';

type H = (body: any, m: RegExpMatchArray, q: URLSearchParams) => unknown;
async function addBooking(b: BookingSummary) {
  await real.handleDemoRequest('GET', '/auth/me'); // makes sure the production demo store is seeded
  const s = JSON.parse(sessionStorage.getItem(CUSTOMER_KEY) ?? '{}');
  s.bookings = { ...(s.bookings ?? {}), [b.reference]: b };
  s.recent = [b.reference, ...((s.recent as string[]) ?? []).filter((r) => r !== b.reference)].slice(0, 10);
  sessionStorage.setItem(CUSTOMER_KEY, JSON.stringify(s));
  return b;
}
function holdAsReserved(ref: string): (() => void) | null {
  const s = JSON.parse(sessionStorage.getItem(CUSTOMER_KEY) ?? '{}');
  const b = s.bookings?.[ref];
  if (!b || b.status !== 'PASSENGER_DETAILS_SUBMITTED') return null;
  b.status = 'RESERVED';
  sessionStorage.setItem(CUSTOMER_KEY, JSON.stringify(s));
  return () => {
    const s2 = JSON.parse(sessionStorage.getItem(CUSTOMER_KEY) ?? '{}');
    if (s2.bookings?.[ref]?.status === 'RESERVED') (s2.bookings[ref].status = 'PASSENGER_DETAILS_SUBMITTED'), sessionStorage.setItem(CUSTOMER_KEY, JSON.stringify(s2));
  };
}
const routes: [string, RegExp, H][] = [
  ['GET', /^\/intl-flights\/places$/, () => P.intlPlaces()],
  ['POST', /^\/intl-flights\/search$/, (b) => P.intlSearch(st, b)],
  ['POST', /^\/intl-flights\/offers\/([^/]+)\/price$/, (_b, m) => P.intlPrice(st, decodeURIComponent(m[1]))],
  ['POST', /^\/intl-flights\/bookings$/, async (b) => ({ booking: await addBooking(P.bookIntl(st, b)), reservationError: null })],
  ['GET', /^\/esim\/destinations$/, () => P.esimDestinations()],
  ['GET', /^\/esim\/packages$/, (_b, _m, q) => P.esimSearch(q.get('destination') ?? '')],
  ['GET', /^\/esim\/packages\/([^/]+)$/, (_b, m) => ({ package: P.esimPackage(decodeURIComponent(m[1])) })],
  ['POST', /^\/esim\/bookings$/, async (b) => ({ booking: await addBooking(P.bookEsim(b)) })],
  ['GET', /^\/hotels\/destinations$/, () => P.hotelDestinations()],
  ['POST', /^\/hotels\/search$/, (b) => P.hotelSearch(b)],
  ['POST', /^\/hotels\/rates\/([^/]+)\/check$/, (_b, m) => P.hotelCheck(st, decodeURIComponent(m[1]))],
  ['POST', /^\/hotels\/([^/]+)\/rates$/, (b, m) => P.hotelRates(st, decodeURIComponent(m[1]), b)],
  ['POST', /^\/hotels\/bookings$/, async (b) => ({ booking: await addBooking(P.bookHotel(st, b)) })],
  ['GET', /^\/tours$/, (_b, _m, q) => P.toursList(Object.fromEntries(q))],
  ['GET', /^\/tours\/featured$/, () => P.featuredTours()],
  ['POST', /^\/tours\/quote$/, (b) => ({ quote: P.tourQuote(b) })],
  ['POST', /^\/tours\/bookings$/, async (b) => ({ booking: await addBooking(P.bookTour(b)) })],
  ['GET', /^\/tours\/([^/]+)$/, (_b, m) => P.tourBySlug(decodeURIComponent(m[1]))],
  ['GET', /^\/insurance\/countries$/, () => P.insuranceCountries()],
  ['POST', /^\/insurance\/quote$/, (b) => P.insuranceQuote(st, b)],
  ['GET', /^\/insurance\/offers\/([^/]+)$/, (_b, m) => P.insuranceOffer(st, decodeURIComponent(m[1]))],
  ['POST', /^\/insurance\/offers\/([^/]+)\/price$/, (b, m) => P.insurancePrice(st, decodeURIComponent(m[1]), b.options ?? [])],
  ['GET', /^\/insurance\/trip\/([^/]+)$/, () => ({ trip: null })],
  ['POST', /^\/insurance\/bookings$/, async (b) => ({ booking: await addBooking(P.bookInsurance(st, b)) })],
  ['POST', /^\/rentals\/search$/, (b) => P.rentalSearch(st, b)],
  ['GET', /^\/rentals\/offers\/([^/]+)$/, (_b, m) => P.rentalOffer(st, decodeURIComponent(m[1]))],
  ['POST', /^\/rentals\/offers\/([^/]+)\/check$/, (_b, m) => P.rentalCheck(st, decodeURIComponent(m[1]))],
  ['POST', /^\/rentals\/bookings$/, async (b) => ({ booking: await addBooking(P.bookRental(st, b)) })],
  [
    'POST',
    /^\/coupons\/check$/,
    (b) => {
      // The demo codes (DEMO10, DEMOBUS) are for flights and buses only, as their offers say.
      if (b.flight || b.bus) return undefined;
      const known = ['DEMO10', 'DEMOBUS'].includes(normalizeCouponCode(String(b.code ?? '')));
      const reason = known ? 'PRODUCT' : 'UNKNOWN';
      throw new ApiError(422, 'COUPON_NOT_VALID', COUPON_REFUSALS[reason], { reason });
    },
  ],
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function handleDemoRequest<T>(method: string, url: string, body?: unknown): Promise<T> {
  const [path, query] = url.split('?');
  for (const [m, re, h] of routes) {
    const match = m === method ? path.match(re) : null;
    if (!match) continue;
    await sleep(path.endsWith('/search') || path.endsWith('/quote') ? 700 : 250);
    try {
      const out = await h(body ?? {}, match, new URLSearchParams(query ?? ''));
      if (out === undefined) break; // let the production demo answer
      return structuredClone(out) as T;
    } catch (e) {
      if (e instanceof MockError) throw new ApiError(e.status, e.code, e.message, e.details);
      throw e;
    }
  }
  // Hotels, eSIM, insurance and rentals start at PASSENGER_DETAILS_SUBMITTED, as production creates them. Production's
  // demo payment handler only takes flight-style holds (RESERVED), so the booking is handed to it as one; the
  // handler moves it to PAYMENT_PENDING, and the product's own labels apply again below.
  const pay = method === 'POST' ? path.match(/^\/bookings\/(\w+)\/payments$/) : null;
  const restore = pay ? holdAsReserved(pay[1]) : null;
  let out: any;
  try {
    out = await real.handleDemoRequest<any>(method, url, body);
  } catch (e) {
    restore?.();
    throw e;
  }
  // Production's demo metadata lists no offerings, so the site treats only flights and buses as on. V2 has demo
  // inventory for every product, so every offering is on, as Operations → Products would show it in production.
  if (method === 'GET' && path === '/meta') return { ...out, products: OFFERINGS.map((o) => ({ code: o.code, productType: o.productType, label: o.label, available: true, reasonCode: null, reason: null })) } as T;
  // Bookings from the V2 catalogue: once production's demo timeline marks them issued, add the supplier details.
  // The API labels each status for its product ("Ticket confirmed" for a bus, "Room confirmed" for a hotel).
  const finish = (b: BookingSummary) => (P.issueDetails(b), (b.statusLabel = statusLabel(b.status, b.productType)));
  if (out?.booking?.reference) finish(out.booking);
  if (Array.isArray(out?.bookings)) out.bookings.forEach(finish);
  return out as T;
}
