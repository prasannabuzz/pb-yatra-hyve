import type {
  MarketingPreferences, StorefrontPageSlug, Airport, BookingSummary, CouponCheck, BusCity, BusSearchResponse, BusSeatLayout, BusCapabilities, OfferingView, CancellationQuote, CustomerPaymentRow, CustomerProfile, CustomerRefundRow, PaymentMethodOption, ProviderCapabilities, SavedTraveller, SavedTravellerInput, SearchResponse, LiveChatConfig, SupportCategory, SupportTicketListItem, SupportTicketView, EsimDestination, EsimPackageView, EsimSearchResponse, IntlPriceCheck, IntlSearchRequest, IntlSearchResponse, HotelDestination, HotelSearchRequest, HotelSearchResponse, HotelRatesResponse, HotelRateCheck, HotelGuestInput, TourCard, TourPackageView, TourQuote, TourCategory, TourTravellerInput, InsuranceQuoteRequest, InsuranceQuoteResponse, InsurancePlanView, InsurancePriceView, InsuranceTripPrefill, InsuranceZone, RentalSearchRequest, RentalSearchResponse, RentalOfferView, RentalTripView } from '@yatrahyve/shared';
import { VISIT_HEADER, browserVisitId, type ProductType } from '@yatrahyve/shared';
import { customerBasename, isDemo } from './mode';

/** 7.8: the anonymous visit id for the booking funnel, unless the visitor opted out or the browser asks not to be tracked. */
const visitHeader = (): Record<string, string> => {
  const v = browserVisitId();
  return v ? { [VISIT_HEADER]: v } : {};
};

import { currentLocale } from './i18n';
import { currentMarketCode } from './market';
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  // Design preview: served by the isolated in-browser mock, never the real API.
  if (isDemo()) {
    const { handleDemoRequest } = await import('../demo/customer-mock');
    return handleDemoRequest<T>(method, url, body);
  }
  let res: Response;
  try {
    res = await fetch(`/api${url}`, {
      method,
      credentials: 'include',
      headers: { 'X-Requested-With': 'yatrahyve', 'X-YatraHyve-Lang': currentLocale(), 'X-YatraHyve-Market': currentMarketCode(), ...visitHeader(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'We could not reach YatraHyve. Check your connection and try again.');
  }
  const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? 'Something went wrong', e?.details);
  }
  return json as T;
}

export interface Meta {
  airlines: { code: string; airlineCode: string; name: string; configured: boolean; environment: string; capabilities: ProviderCapabilities }[];
  /** Bus suppliers (2.2+). `testInventory` = mock operator: trips aren't real. */
  buses?: { code: string; name: string; configured: boolean; testInventory: boolean; capabilities: BusCapabilities }[];
  /** What the site sells now (6.1). A product Operations switched off shows as unavailable. */
  products?: OfferingView[];
  paymentMethods: { code: string; name: string; environment: string }[];
  nonProduction: boolean;
  /** Live chat (2.4): null until a chat provider is connected. */
  liveChat?: LiveChatConfig | null;
}

export interface NewSupportTicket {
  category: SupportCategory;
  subject: string;
  message: string;
  bookingReference?: string | null;
  contact?: { name: string; email: string; phone?: string | null } | null;
}

export interface BusBookingRequest {
  tripId: string;
  boardingPointId: string;
  droppingPointId: string;
  passengers: { seatNumber: string; title: string; firstName: string; lastName: string; gender: 'MALE' | 'FEMALE'; age: number; nationality: string }[];
  contact: { name: string; email: string; phone: string };
  saveTravellers?: boolean;
  couponCode?: string | null;
}

export interface IntlPassengerInput {
  paxType: 'ADULT' | 'CHILD';
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  nationality: string;
  dateOfBirth: string;
  document: { type: 'PASSPORT'; number: string; country: string; expiry: string };
}

export interface HotelBookingRequest {
  offerId: string;
  rooms: { leadGuest: HotelGuestInput }[];
  nationality: string;
  specialRequests?: string | null;
  contact: { name: string; email: string; phone: string };
  couponCode?: string | null;
}

export interface InsuranceTravellerInput {
  title: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  nationality: string;
  document?: { type: 'PASSPORT'; number: string; country: string; expiry: string } | null;
}
export interface InsuranceBookingRequest {
  offerId: string;
  options: string[];
  travellers: InsuranceTravellerInput[];
  declaration: true;
  contact: { name: string; email: string; phone: string };
  couponCode?: string | null;
  linkedReference?: string | null;
}
export interface RentalBookingRequest {
  offerId: string;
  lead: { title: string; firstName: string; lastName: string };
  pickupAddress: string;
  dropoffAddress: string | null;
  flightNumber: string | null;
  notes: string | null;
  contact: { name: string; email: string; phone: string };
  couponCode?: string;
}

export interface InsuranceOfferResponse {
  plan: InsurancePlanView;
  query: InsuranceQuoteRequest;
  zone: InsuranceZone;
  zoneLabel: string;
  days: number;
  countries: { code: string; name: string }[];
}

export interface TourBookingRequest {
  departureId: string;
  travellers: TourTravellerInput[];
  guide: boolean;
  contact: { name: string; email: string; phone: string };
  couponCode?: string | null;
}

export interface IntlBookingRequest {
  offerId: string;
  passengers: IntlPassengerInput[];
  contact: { name: string; email: string; phone: string };
  couponCode?: string | null;
  saveTravellers?: boolean;
}

export interface SearchParams {
  origin: string;
  destination: string;
  departureDate: string;
  returnDate?: string | null;
  tripType: 'ONE_WAY' | 'ROUND_TRIP';
  nationality: string;
  adults: number;
  children: number;
  infants: number;
}

export type PaymentInitiation =
  | { kind: 'redirect'; url: string }
  | { kind: 'form'; action: string; method: 'POST'; fields: Record<string, string> }
  /** Bank transfer: nothing to open; the booking page shows the account details. */
  | { kind: 'instructions'; instructions: string; reference: string; amount: number }
  /** Paid on the spot (agency wallet). */
  | { kind: 'completed'; gatewayReference: string };

export const api = {
  meta: () => request<Meta>('GET', '/meta'),
  /** 7.6: one of the storefront's own pages. */
  storefrontPage: (slug: StorefrontPageSlug) => request<{ page: { slug: StorefrontPageSlug; title: string; body: string; updatedAt: string } }>('GET', `/storefront/pages/${slug}`),
  airports: () => request<{ airports: Airport[] }>('GET', '/airports'),
  /** 7.8: a flight was chosen (the funnel step the server can't see). Never fails the caller. */
  analyticsOffer: (product: ProductType, route?: string) => (browserVisitId() ? request<void>('POST', '/analytics/offer', { product, route }).catch(() => undefined) : Promise.resolve(undefined)),
  search: (p: SearchParams) => request<SearchResponse>('POST', '/flights/search', p),
  flightStatus: (from: string, to: string) =>
    request<{ results: { airline: string; flights: { flightNumber: string | null; status: string | null; scheduledDeparture: string | null; estimatedDeparture: string | null; remarks: string | null }[] }[] }>(
      'GET',
      `/flights/status/${from}/${to}`,
    ),
  createBooking: (body: unknown, idempotencyKey: string) =>
    request<{ booking: BookingSummary; reservationError: { code: string; message: string; details?: any } | null }>('POST', '/bookings', body, {
      'Idempotency-Key': idempotencyKey,
    }),
  busCities: () => request<{ cities: BusCity[] }>('GET', '/bus/cities'),
  busSearch: (p: { origin: string; destination: string; date: string }) =>
    request<BusSearchResponse>('GET', `/bus/search?${new URLSearchParams({ origin: p.origin, destination: p.destination, date: p.date })}`),
  busSeats: (tripId: string) => request<BusSeatLayout>('GET', `/bus/trips/${encodeURIComponent(tripId)}/seats`),
  /** Checks a promo code against the trip about to be booked (4.1/4.2). Holds nothing. */
  checkCoupon: (body: { code: string; email?: string; flight?: { outboundOfferId: string; inboundOfferId?: string | null }; bus?: { tripId: string; seatNumbers: string[] }; esim?: { packageId: string; quantity: number }; intl?: { offerId: string }; hotel?: { offerId: string }; tour?: { departureId: string; adults: number; children: number; guide: boolean }; insurance?: { offerId: string; options: string[] }; rental?: { offerId: string } }) =>
    request<{ coupon: CouponCheck }>('POST', '/coupons/check', body),
  createBusBooking: (body: BusBookingRequest, idempotencyKey: string) => request<{ booking: BookingSummary }>('POST', '/bus/bookings', body, { 'Idempotency-Key': idempotencyKey }),
  // Travel eSIM (6.2).
  esimDestinations: () => request<{ destinations: EsimDestination[] }>('GET', '/esim/destinations'),
  esimPackages: (destination: string) => request<EsimSearchResponse>('GET', `/esim/packages?${new URLSearchParams({ destination })}`),
  esimPackage: (id: string) => request<{ package: EsimPackageView }>('GET', `/esim/packages/${encodeURIComponent(id)}`),
  createEsimBooking: (body: { packageId: string; quantity: number; contact: { name: string; email: string; phone: string }; couponCode?: string | null }, idempotencyKey: string) =>
    request<{ booking: BookingSummary }>('POST', '/esim/bookings', body, { 'Idempotency-Key': idempotencyKey }),
  // International flights (6.3).
  hotelDestinations: () => request<{ destinations: HotelDestination[] }>('GET', '/hotels/destinations'),
  hotelSearch: (q: HotelSearchRequest) => request<HotelSearchResponse>('POST', '/hotels/search', q),
  hotelRates: (hotelId: string, q: HotelSearchRequest) => request<HotelRatesResponse>('POST', `/hotels/${encodeURIComponent(hotelId)}/rates`, q),
  hotelCheck: (offerId: string) => request<HotelRateCheck>('POST', `/hotels/rates/${encodeURIComponent(offerId)}/check`, {}),
  createHotelBooking: (body: HotelBookingRequest, idempotencyKey: string) => request<{ booking: BookingSummary }>('POST', '/hotels/bookings', body, { 'Idempotency-Key': idempotencyKey }),
  // Tours and activities (6.5).
  tours: (q: { category?: TourCategory; destination?: string; q?: string } = {}) =>
    request<{ tours: TourCard[]; destinations: string[]; categories: { code: TourCategory; label: string }[] }>('GET', `/tours?${new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][])}`),
  featuredTours: () => request<{ tours: TourCard[] }>('GET', '/tours/featured'),
  tour: (slug: string) => request<{ tour: TourPackageView }>('GET', `/tours/${encodeURIComponent(slug)}`),
  tourQuote: (q: { departureId: string; adults: number; children: number; guide: boolean }) => request<{ quote: TourQuote }>('POST', '/tours/quote', q),
  createTourBooking: (body: TourBookingRequest, idempotencyKey: string) => request<{ booking: BookingSummary }>('POST', '/tours/bookings', body, { 'Idempotency-Key': idempotencyKey }),
  // Travel insurance (6.6).
  insuranceCountries: () => request<{ countries: { code: string; name: string }[] }>('GET', '/insurance/countries'),
  insuranceQuote: (q: InsuranceQuoteRequest) => request<InsuranceQuoteResponse>('POST', '/insurance/quote', q),
  insuranceOffer: (offerId: string) => request<InsuranceOfferResponse>('GET', `/insurance/offers/${encodeURIComponent(offerId)}`),
  insurancePrice: (offerId: string, options: string[]) => request<{ price: InsurancePriceView }>('POST', `/insurance/offers/${encodeURIComponent(offerId)}/price`, { options }),
  insuranceTrip: (ref: string) => request<{ trip: InsuranceTripPrefill | null }>('GET', `/insurance/trip/${encodeURIComponent(ref)}`),
  createInsuranceBooking: (body: InsuranceBookingRequest, idempotencyKey: string) => request<{ booking: BookingSummary }>('POST', '/insurance/bookings', body, { 'Idempotency-Key': idempotencyKey }),
  // Vehicle rentals with a driver (6.7).
  rentalSearch: (q: RentalSearchRequest) => request<RentalSearchResponse>('POST', '/rentals/search', q),
  rentalOffer: (offerId: string) => request<{ trip: RentalTripView; offer: RentalOfferView }>('GET', `/rentals/offers/${encodeURIComponent(offerId)}`),
  rentalCheck: (offerId: string) => request<{ trip: RentalTripView; offer: RentalOfferView; priceChanged: boolean; previousPrice: number }>('POST', `/rentals/offers/${encodeURIComponent(offerId)}/check`),
  createRentalBooking: (body: RentalBookingRequest, idempotencyKey: string) => request<{ booking: BookingSummary }>('POST', '/rentals/bookings', body, { 'Idempotency-Key': idempotencyKey }),
  intlPlaces: () => request<{ airports: Airport[] }>('GET', '/intl-flights/places'),
  intlSearch: (q: IntlSearchRequest) => request<IntlSearchResponse>('POST', '/intl-flights/search', q),
  intlPrice: (offerId: string) => request<IntlPriceCheck>('POST', `/intl-flights/offers/${encodeURIComponent(offerId)}/price`, {}),
  createIntlBooking: (body: IntlBookingRequest, idempotencyKey: string) =>
    request<{ booking: BookingSummary; reservationError: { code: string; message: string; details?: any } | null }>('POST', '/intl-flights/bookings', body, { 'Idempotency-Key': idempotencyKey }),
  cancellationQuote: (ref: string) => request<{ quote: CancellationQuote }>('GET', `/bookings/${ref}/cancellation`),
  booking: (ref: string) => request<{ booking: BookingSummary }>('GET', `/bookings/${ref}`),
  reserve: (ref: string) => request<{ booking: BookingSummary }>('POST', `/bookings/${ref}/reserve`, {}),
  pay: (ref: string, gateway: string) => request<{ paymentId: string; initiation: PaymentInitiation }>('POST', `/bookings/${ref}/payments`, { gateway }),
  paymentMethods: (ref: string) => request<{ methods: PaymentMethodOption[] }>('GET', `/bookings/${ref}/payment-methods`),
  reportBankDeposit: (ref: string, paymentId: string, body: { bankReference: string; depositDate?: string; note?: string }) =>
    request<{ booking: BookingSummary }>('POST', `/bookings/${ref}/payments/${paymentId}/bank-deposit`, body),
  verifyPayment: (ref: string) => request<{ booking: BookingSummary }>('POST', `/bookings/${ref}/payments/verify`, {}),
  cancel: (ref: string, reason: string) => request<{ booking: BookingSummary }>('POST', `/bookings/${ref}/cancel`, { reason }),
  lookup: (reference: string, email: string) => request<{ booking: BookingSummary }>('POST', '/bookings/lookup', { reference, email }),
  recent: () => request<{ bookings: BookingSummary[] }>('GET', '/me/recent-bookings'),
  myBookings: () => request<{ bookings: BookingSummary[] }>('GET', '/me/bookings'),
  me: () => request<{ user: CustomerProfile | null }>('GET', '/auth/me'),
  profile: () => request<{ profile: CustomerProfile; canVerifyPhone: boolean }>('GET', '/me/profile'),
  updateProfile: (b: { fullName: string; phone: string | null }) => request<{ profile: CustomerProfile }>('PATCH', '/me/profile', b),
  changePassword: (currentPassword: string, newPassword: string) => request<{ ok: true }>('POST', '/me/password', { currentPassword, newPassword }),
  sendVerification: (what: 'email' | 'phone') => request<{ sent: true; expiresInMinutes: number }>('POST', `/me/verify/${what}/send`, {}),
  verify: (what: 'email' | 'phone', code: string) => request<{ profile: CustomerProfile }>('POST', `/me/verify/${what}`, { code }),
  travellers: () => request<{ travellers: SavedTraveller[] }>('GET', '/me/travellers'),
  addTraveller: (t: SavedTravellerInput) => request<{ traveller: SavedTraveller }>('POST', '/me/travellers', t),
  updateTraveller: (id: string, t: SavedTravellerInput) => request<{ traveller: SavedTraveller }>('PUT', `/me/travellers/${id}`, t),
  deleteTraveller: (id: string) => request<{ ok: true }>('DELETE', `/me/travellers/${id}`),
  myPayments: () => request<{ payments: CustomerPaymentRow[]; refunds: CustomerRefundRow[] }>('GET', '/me/payments'),
  supportTickets: (booking?: string) => request<{ tickets: SupportTicketListItem[] }>('GET', `/support/tickets${booking ? `?booking=${encodeURIComponent(booking)}` : ''}`),
  supportTicket: (ref: string) => request<{ ticket: SupportTicketView }>('GET', `/support/tickets/${ref}`),
  createSupportTicket: (b: NewSupportTicket) => request<{ ticket: SupportTicketView }>('POST', '/support/tickets', b),
  replySupportTicket: (ref: string, message: string) => request<{ ticket: SupportTicketView }>('POST', `/support/tickets/${ref}/messages`, { message }),
  resolveSupportTicket: (ref: string) => request<{ ticket: SupportTicketView }>('POST', `/support/tickets/${ref}/resolve`, {}),
  lookupSupportTicket: (reference: string, email: string) => request<{ ticket: SupportTicketView }>('POST', '/support/tickets/lookup', { reference, email }),
  login: (email: string, password: string) => request<{ user: { fullName: string } }>('POST', '/auth/login', { email, password }),
  register: (b: { email: string; password: string; fullName: string; phone?: string; marketingConsent?: boolean }) => request<{ user: { fullName: string } }>('POST', '/auth/register', b),
  logout: () => request('POST', '/auth/logout', {}),
  // 4.5: marketing email preferences and the unsubscribe link.
  marketing: () => request<MarketingPreferences>('GET', '/me/marketing'),
  setMarketing: (marketingConsent: boolean) => request<MarketingPreferences>('PUT', '/me/marketing', { marketingConsent }),
  unsubscribeStatus: (t: string) => request<{ email: string; subscribed: boolean }>('GET', `/marketing/unsubscribe?t=${encodeURIComponent(t)}`),
  unsubscribe: (t: string) => request<{ unsubscribed: true }>('POST', '/marketing/unsubscribe', { t }),
  forgotPassword: (email: string) => request<{ ok: true; expiresInMinutes: number }>('POST', '/auth/password/forgot', { email }),
  verifyResetCode: (email: string, code: string) => request<{ ok: true }>('POST', '/auth/password/verify', { email, code }),
  resetPassword: (email: string, code: string, password: string) => request<{ ok: true }>('POST', '/auth/password/reset', { email, code, password }),
};

/** Where "Download e-ticket" points: the API's PDF, or the printable demo ticket in preview. */
export const eticketUrl = (ref: string) => (isDemo() ? `${customerBasename()}/ticket/${ref}` : `/api/bookings/${ref}/eticket.pdf`);
export const invoiceUrl = (ref: string) => (isDemo() ? `${customerBasename()}/ticket/${ref}` : `/api/bookings/${ref}/invoice`);

/**
 * Navigate the browser to a gateway (redirect URL or auto-submitted form POST).
 * Returns false when there is nowhere to go (bank transfer instructions, or already paid): reload the booking.
 */
export function goToGateway(i: PaymentInitiation): boolean {
  if (i.kind === 'instructions' || i.kind === 'completed') return false;
  if (i.kind === 'redirect') {
    window.location.assign(i.url);
    return true;
  }
  const form = document.createElement('form');
  form.method = i.method;
  form.action = i.action;
  for (const [k, v] of Object.entries(i.fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = k;
    input.value = v;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
  return true;
}
