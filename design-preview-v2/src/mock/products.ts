/**
 * V2 demo catalogue for the products the production demo transport does not cover: international flights, eSIM,
 * hotels, tours, travel insurance and vehicle rentals. Shapes follow @yatrahyve/shared exactly, so the production
 * search and booking pages render unchanged. Every hotel, plan, fare and reference here is invented.
 *
 * Used by the Customer bridge (customer-bridge.ts) and the Business adapter (business/*.ts). Each app keeps its
 * own offers in its own sessionStorage key.
 */
import {
  PRODUCT_LIFECYCLES,
  BOARD_LABELS,
  CABIN_LABELS,
  INSURANCE_COVER_LABELS,
  INSURANCE_ZONE_LABELS,
  RENTAL_CATEGORY_DEFAULTS,
  RENTAL_CATEGORY_LABELS,
  RENTAL_KIND_LABELS,
  RENTAL_PLACES,
  TOUR_CATEGORY_LABELS,
  statusLabel,
  hotelNights,
  insuranceCancellationTerms,
  insuranceDays,
  rentalDays,
  rentalDistanceKm,
  rentalPlace,
  tourCancellationSummary,
  type Airport,
  type BoardType,
  type BookingSummary,
  type CabinClass,
  type EsimDestination,
  type EsimPackageView,
  type FareBreakdown,
  type HotelDestination,
  type HotelDetailsView,
  type HotelRateView,
  type HotelSearchRequest,
  type HotelSummaryView,
  type InsuranceCoverCode,
  type InsurancePlanView,
  type InsuranceQuoteRequest,
  type InsuranceTier,
  type InsuranceZone,
  type IntlOfferView,
  type IntlSearchRequest,
  type IntlSliceView,
  type ProviderCapabilities,
  type ProductType,
  type RentalCategory,
  type RentalOfferView,
  type RentalSearchRequest,
  type RentalTripView,
  type TourCard,
  type TourCategory,
  type TourDepartureView,
  type TourPackageView,
  type TourQuote,
} from '@yatrahyve/shared';
import { MockError } from './transport';
import { demoStore, rng, sceneSvg } from './store';

const r2 = (n: number) => Math.round(n * 100) / 100;
const r0 = (n: number) => Math.round(n);
const DAY = 86_400_000;
export const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
const code = (n: number, seed?: string) => {
  const r = seed ? rng(hash(seed)) : Math.random;
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: n }, () => A[Math.floor(r() * A.length)]).join('');
};
export const newReference = () => `YH${code(6)}`;
const expires = (min = 30) => new Date(Date.now() + min * 60_000).toISOString();

/** A booked price split the way the production pricing engine splits it: supplier cost, our markup and fee. */
export function breakdown(totalPerPax: number, count: number, paxType: 'ADULT' | 'CHILD' = 'ADULT', agencyMarkup?: number): FareBreakdown {
  const net = r2(totalPerPax * 0.9);
  const markup = r2(totalPerPax * 0.04);
  return { paxType, count, fareCharge: net, surcharge: 0, commission: 0, vat: 0, gst: 0, psc: 0, netFare: net, markup, serviceFee: r2(totalPerPax - net - markup), discount: 0, totalPerPax, ...(agencyMarkup ? { agencyMarkup } : {}) };
}
const totalOf = (fb: FareBreakdown[]) => r2(fb.reduce((n, b) => n + b.totalPerPax * b.count, 0));

/* ----------------------------------------------------------------- state */

type Offer =
  | { kind: 'INTL'; offer: IntlOfferView; query: IntlSearchRequest }
  | { kind: 'HOTEL'; hotel: HotelDetailsView; rate: HotelRateView; query: HotelSearchRequest; nights: number; photo: string }
  | { kind: 'INSURANCE'; plan: InsurancePlanView; query: InsuranceQuoteRequest; zone: InsuranceZone; days: number }
  | { kind: 'RENTAL'; offer: RentalOfferView; trip: RentalTripView };

export function productStore(app: string) {
  return demoStore<{ offers: Record<string, Offer> }>(`${app}:products`, () => ({ offers: {} }));
}
type Store = ReturnType<typeof productStore>;
function remember(st: Store, id: string, o: Offer) {
  const s = st.get();
  const keys = Object.keys(s.offers);
  if (keys.length > 300) for (const k of keys.slice(0, 150)) delete s.offers[k];
  s.offers[id] = o;
  st.save();
}
function offerOf<K extends Offer['kind']>(st: Store, id: string, kind: K): Extract<Offer, { kind: K }> {
  const o = st.get().offers[id];
  if (!o || o.kind !== kind) throw new MockError(409, 'OFFER_EXPIRED', 'This price has expired. Please search again for current prices.');
  return o as Extract<Offer, { kind: K }>;
}

/* ------------------------------------------------------ international flights */

const INTL_PLACES: Airport[] = [
  { code: 'KTM', name: 'Tribhuvan International Airport', city: 'Kathmandu', country: 'Nepal' },
  { code: 'PKR', name: 'Pokhara International Airport', city: 'Pokhara', country: 'Nepal' },
  { code: 'BWA', name: 'Gautam Buddha International Airport', city: 'Bhairahawa', country: 'Nepal' },
  { code: 'DEL', name: 'Indira Gandhi International Airport', city: 'New Delhi', country: 'India' },
  { code: 'BOM', name: 'Chhatrapati Shivaji Maharaj International Airport', city: 'Mumbai', country: 'India' },
  { code: 'BKK', name: 'Suvarnabhumi Airport', city: 'Bangkok', country: 'Thailand' },
  { code: 'DXB', name: 'Dubai International Airport', city: 'Dubai', country: 'United Arab Emirates' },
  { code: 'DOH', name: 'Hamad International Airport', city: 'Doha', country: 'Qatar' },
  { code: 'KUL', name: 'Kuala Lumpur International Airport', city: 'Kuala Lumpur', country: 'Malaysia' },
  { code: 'SIN', name: 'Singapore Changi Airport', city: 'Singapore', country: 'Singapore' },
  { code: 'HKG', name: 'Hong Kong International Airport', city: 'Hong Kong', country: 'Hong Kong' },
  { code: 'ICN', name: 'Incheon International Airport', city: 'Seoul', country: 'South Korea' },
  { code: 'NRT', name: 'Narita International Airport', city: 'Tokyo', country: 'Japan' },
  { code: 'LHR', name: 'Heathrow Airport', city: 'London', country: 'United Kingdom' },
  { code: 'SYD', name: 'Sydney Airport', city: 'Sydney', country: 'Australia' },
];
const placeName = (c: string) => INTL_PLACES.find((p) => p.code === c)?.city ?? c;
/** Rough one-way economy adult fare (NPR) and flight minutes from Kathmandu. */
const INTL_BASE: Record<string, [number, number]> = { DEL: [17800, 105], BOM: [24500, 165], BKK: [29500, 200], DXB: [36500, 280], DOH: [38900, 300], KUL: [33800, 285], SIN: [41200, 330], HKG: [46800, 310], ICN: [61500, 470], NRT: [68900, 540], LHR: [112000, 780], SYD: [128000, 840], PKR: [5200, 25], BWA: [5800, 35], KTM: [0, 0] };
const CARRIERS: { code: string; name: string; hub: string | null; brand: string }[] = [
  { code: 'RA', name: 'Nepal Airlines', hub: null, brand: 'Economy Classic' },
  { code: 'H9', name: 'Himalaya Airlines', hub: null, brand: 'Economy Saver' },
  { code: 'QR', name: 'Qatar Airways', hub: 'DOH', brand: 'Economy Comfort' },
  { code: 'FZ', name: 'flydubai', hub: 'DXB', brand: 'Value' },
  { code: 'TG', name: 'Thai Airways', hub: 'BKK', brand: 'Economy Saver' },
  { code: 'MH', name: 'Malaysia Airlines', hub: 'KUL', brand: 'Economy Basic' },
  { code: 'AI', name: 'Air India', hub: 'DEL', brand: 'Economy Value' },
];
const CABIN_FACTOR: Record<CabinClass, number> = { ECONOMY: 1, PREMIUM_ECONOMY: 1.6, BUSINESS: 3.4, FIRST: 5.6 };
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function intlSlice(from: string, to: string, date: string, carrier: (typeof CARRIERS)[number], dep: number, cabin: CabinClass, seed: number): IntlSliceView {
  const far = from === 'KTM' ? to : from;
  const minutes = INTL_BASE[far]?.[1] ?? 240;
  const via = carrier.hub && carrier.hub !== from && carrier.hub !== to ? carrier.hub : null;
  const legs: [string, string, number][] = via ? [[from, via, Math.round(minutes * 0.55)], [via, to, Math.round(minutes * 0.6)]] : [[from, to, minutes]];
  let t = dep;
  let d = date;
  const segments = legs.map(([o, de, m], i) => {
    if (i > 0) t += 95;
    const start = t;
    t += m;
    const depDate = addDays(date, Math.floor(start / 1440));
    d = addDays(date, Math.floor(t / 1440));
    return {
      marketingCarrier: carrier.code,
      marketingCarrierName: carrier.name,
      operatingCarrierName: null,
      flightNumber: `${carrier.code} ${200 + ((seed * 7 + i * 13) % 700)}`,
      origin: o,
      originName: placeName(o),
      destination: de,
      destinationName: placeName(de),
      departureDate: depDate,
      departureTime: hhmm(start % 1440),
      arrivalDate: d,
      arrivalTime: hhmm(t % 1440),
      durationMinutes: m,
      aircraft: ['Airbus A320', 'Boeing 737-800', 'Airbus A330-200', 'Boeing 787-8'][seed % 4],
      cabin,
      fareBasis: `${cabin[0]}${code(5, `${carrier.code}${seed}`)}`,
    };
  });
  return { origin: from, destination: to, departureDate: date, durationMinutes: t - dep, stops: legs.length - 1, segments, layovers: via ? [{ airport: via, minutes: 95, changeOfAirport: false }] : [] };
}

export function intlSearch(st: Store, q: IntlSearchRequest, agency?: AgencyPricing) {
  if (!q.origin || !q.destination || q.origin === q.destination) throw new MockError(400, 'VALIDATION_ERROR', 'Choose two different airports');
  const far = q.origin === 'KTM' ? q.destination : q.origin;
  const base = (INTL_BASE[far]?.[0] || 32000) * CABIN_FACTOR[q.cabin ?? 'ECONOMY'];
  const r = rng(hash(`${q.origin}${q.destination}${q.departureDate}${q.cabin}`));
  const carriers = CARRIERS.filter((c) => !c.hub || c.hub === far || r() > 0.35).slice(0, 6);
  const offers: IntlOfferView[] = carriers.map((c, i) => {
    const adult = r0((base * (0.86 + r() * 0.42)) / 10) * 10 * (q.returnDate ? 1.85 : 1);
    const child = r0(adult * 0.75);
    const fb = [breakdown(adult, q.adults), ...(q.children ? [breakdown(child, q.children, 'CHILD')] : [])];
    const dep = 420 + Math.floor(r() * 12) * 60 + (i % 2) * 25;
    const slices = [intlSlice(q.origin, q.destination, q.departureDate, c, dep, q.cabin, i + 1)];
    if (q.returnDate) slices.push(intlSlice(q.destination, q.origin, q.returnDate, c, 600 + Math.floor(r() * 10) * 60, q.cabin, i + 11));
    const price = totalOf(fb);
    const refundable = r() > 0.5;
    const offer: IntlOfferView = {
      offerId: `V2INTL-${code(10)}`,
      supplier: 'v2-demo-gds',
      testInventory: true,
      validatingCarrier: c.code,
      validatingCarrierName: c.name,
      fareBrand: c.brand,
      cabin: q.cabin,
      slices,
      baggage: { cabin: '7 kg', checked: q.cabin === 'ECONOMY' ? '30 kg' : '40 kg' },
      conditions: {
        refundable,
        refundPenalty: refundable ? 6500 : null,
        changeable: true,
        changePenalty: 4500,
        voidHours: 24,
        summary: [refundable ? 'Refundable before departure for a fee of NPR 6,500.' : 'Non-refundable: only taxes are returned if you cancel.', 'Date changes allowed for NPR 4,500 plus any fare difference.', 'Free cancellation within 24 hours of ticketing (void).'],
      },
      seatsLeft: r() > 0.6 ? 2 + Math.floor(r() * 6) : null,
      price,
      pricePerAdult: adult,
      breakdown: fb,
      expiresAt: expires(30),
      ...agencyOffer(agency, 'FLIGHT', price, q.adults + q.children),
    };
    remember(st, offer.offerId, { kind: 'INTL', offer, query: q });
    return offer;
  });
  offers.sort((a, b) => a.price - b.price);
  return { searchId: `V2-${code(8)}`, query: q, offers, warnings: [], providerErrors: [] };
}
export const intlPlaces = () => ({ airports: INTL_PLACES });
export const intlPrice = (st: Store, id: string) => ({ offer: offerOf(st, id, 'INTL').offer, priceChanged: false, previousPrice: offerOf(st, id, 'INTL').offer.price });

/* -------------------------------------------------------------------- eSIM */

const ESIM_DEST: { code: string; name: string; kind: EsimDestination['kind']; countries: string[]; op: string; base: number }[] = [
  { code: 'NP', name: 'Nepal', kind: 'LOCAL', countries: ['NP'], op: 'Nepal Telecom (NTC)', base: 650 },
  { code: 'IN', name: 'India', kind: 'LOCAL', countries: ['IN'], op: 'Airtel India', base: 900 },
  { code: 'TH', name: 'Thailand', kind: 'LOCAL', countries: ['TH'], op: 'AIS', base: 1100 },
  { code: 'AE', name: 'United Arab Emirates', kind: 'LOCAL', countries: ['AE'], op: 'Etisalat', base: 1650 },
  { code: 'MY', name: 'Malaysia', kind: 'LOCAL', countries: ['MY'], op: 'Maxis', base: 980 },
  { code: 'JP', name: 'Japan', kind: 'LOCAL', countries: ['JP'], op: 'SoftBank', base: 1450 },
  { code: 'AU', name: 'Australia', kind: 'LOCAL', countries: ['AU'], op: 'Optus', base: 1900 },
  { code: 'GB', name: 'United Kingdom', kind: 'LOCAL', countries: ['GB'], op: 'Three UK', base: 1500 },
  { code: 'ASIA', name: 'Asia (14 countries)', kind: 'REGIONAL', countries: ['IN', 'TH', 'MY', 'SG', 'JP', 'KR', 'HK', 'VN', 'ID', 'PH', 'LK', 'BD', 'KH', 'TW'], op: 'Singtel partner networks', base: 2200 },
  { code: 'GLOBAL', name: 'Global (80+ countries)', kind: 'GLOBAL', countries: ['US', 'GB', 'AE', 'AU', 'JP', 'IN', 'TH', 'QA', 'DE', 'FR'], op: 'Global partner networks', base: 3600 },
];
const ESIM_PLANS: [number | null, number, string][] = [
  [1024, 7, '1 GB'],
  [3072, 15, '3 GB'],
  [10240, 30, '10 GB'],
  [null, 7, 'Unlimited'],
];
function esimPackages(d: (typeof ESIM_DEST)[number], agency?: AgencyPricing): EsimPackageView[] {
  return ESIM_PLANS.map(([mb, days, label], i) => {
    const price = r0((d.base * [1, 2.1, 4.6, 3.4][i]) / 10) * 10;
    return {
      id: `v2esim-${d.code.toLowerCase()}-${i}`,
      supplier: 'v2-demo-esim',
      testInventory: true,
      title: `${d.name} ${label} · ${days} days`,
      kind: d.kind,
      destination: d.code,
      destinationName: d.name,
      countries: d.countries,
      operatorName: d.op,
      dataMb: mb,
      unlimited: mb === null,
      dataLabel: label,
      validityDays: days,
      voiceMinutes: null,
      sms: null,
      networks: d.countries.slice(0, 3).map((c) => ({ country: c, name: d.op, types: ['4G', '5G'] })),
      fairUsage: mb === null ? 'Full speed for the first 2 GB each day, then 512 kbps.' : null,
      kyc: false,
      rechargeable: i > 0,
      price,
      ...(agency ? { agencyCommission: r0(price * agency.commissionRate('ESIM')), agencyMarkup: agency.markup('ESIM', price) } : {}),
    };
  });
}
export const esimDestinations = (): { destinations: EsimDestination[] } => ({
  destinations: ESIM_DEST.map((d) => ({ code: d.code, name: d.name, kind: d.kind, countries: d.countries, packages: ESIM_PLANS.length, priceFrom: d.base })),
});
export function esimSearch(dest: string, agency?: AgencyPricing) {
  const d = ESIM_DEST.find((x) => x.code === dest);
  if (!d) return { destination: null, packages: [], syncedAt: new Date().toISOString() };
  return { destination: esimDestinations().destinations.find((x) => x.code === dest)!, packages: esimPackages(d, agency), syncedAt: new Date(Date.now() - 2 * 3600_000).toISOString() };
}
export function esimPackage(id: string, agency?: AgencyPricing): EsimPackageView {
  for (const d of ESIM_DEST) {
    const p = esimPackages(d, agency).find((x) => x.id === id);
    if (p) return p;
  }
  throw new MockError(404, 'NOT_FOUND', 'This eSIM is no longer on sale. Please choose another.');
}

/* ------------------------------------------------------------------ hotels */

const HOTEL_DEST: HotelDestination[] = [
  { code: 'KTM', name: 'Kathmandu', country: 'NP', countryName: 'Nepal', hotels: 5 },
  { code: 'PKR', name: 'Pokhara', country: 'NP', countryName: 'Nepal', hotels: 4 },
  { code: 'CHT', name: 'Chitwan (Sauraha)', country: 'NP', countryName: 'Nepal', hotels: 3 },
  { code: 'LUM', name: 'Lumbini', country: 'NP', countryName: 'Nepal', hotels: 2 },
  { code: 'NGK', name: 'Nagarkot', country: 'NP', countryName: 'Nepal', hotels: 2 },
];
const HOTELS: { id: string; dest: string; name: string; stars: number; area: string; price: number; rating: number; colors: [string, string] }[] = [
  { id: 'v2h-ktm-1', dest: 'KTM', name: 'Hotel Yak & Yeti Heritage (demo)', stars: 5, area: 'Durbar Marg', price: 18500, rating: 8.9, colors: ['#5B3A1A', '#D9A066'] },
  { id: 'v2h-ktm-2', dest: 'KTM', name: 'Thamel Courtyard Boutique (demo)', stars: 4, area: 'Thamel', price: 8900, rating: 8.6, colors: ['#7A2E2E', '#E0A47A'] },
  { id: 'v2h-ktm-3', dest: 'KTM', name: 'Patan Durbar Guest House (demo)', stars: 3, area: 'Lalitpur', price: 4600, rating: 8.8, colors: ['#3E4A2E', '#B8C48A'] },
  { id: 'v2h-ktm-4', dest: 'KTM', name: 'Boudha Stupa View Inn (demo)', stars: 3, area: 'Boudha', price: 3900, rating: 8.1, colors: ['#1F3B5B', '#9CC3E4'] },
  { id: 'v2h-ktm-5', dest: 'KTM', name: 'Airport Garden Hotel (demo)', stars: 4, area: 'Sinamangal', price: 7400, rating: 7.8, colors: ['#21463F', '#8CC7B4'] },
  { id: 'v2h-pkr-1', dest: 'PKR', name: 'Fewa Lakeside Resort (demo)', stars: 5, area: 'Lakeside', price: 16200, rating: 9.1, colors: ['#0B4F6C', '#7FC8E6'] },
  { id: 'v2h-pkr-2', dest: 'PKR', name: 'Sarangkot Sunrise Lodge (demo)', stars: 3, area: 'Sarangkot', price: 5200, rating: 8.7, colors: ['#6C3B0B', '#F2B97A'] },
  { id: 'v2h-pkr-3', dest: 'PKR', name: 'Annapurna View Hotel (demo)', stars: 4, area: 'Lakeside', price: 8300, rating: 8.4, colors: ['#2C3E50', '#A9CCE3'] },
  { id: 'v2h-pkr-4', dest: 'PKR', name: 'Begnas Lake Eco Retreat (demo)', stars: 3, area: 'Begnas', price: 4400, rating: 8.2, colors: ['#1D5C3A', '#9ED9B4'] },
  { id: 'v2h-cht-1', dest: 'CHT', name: 'Rapti Riverside Jungle Lodge (demo)', stars: 4, area: 'Sauraha', price: 9800, rating: 8.9, colors: ['#2F4F1F', '#A7C98A'] },
  { id: 'v2h-cht-2', dest: 'CHT', name: 'Tharu Village Homestay (demo)', stars: 2, area: 'Barauli', price: 2900, rating: 9.0, colors: ['#5E4B1E', '#D8C08A'] },
  { id: 'v2h-cht-3', dest: 'CHT', name: 'Green Park Chitwan (demo)', stars: 4, area: 'Sauraha', price: 8100, rating: 8.3, colors: ['#25503A', '#8EC9A8'] },
  { id: 'v2h-lum-1', dest: 'LUM', name: 'Maya Devi Garden Hotel (demo)', stars: 4, area: 'Sacred Garden', price: 6900, rating: 8.5, colors: ['#5A3E6B', '#C9A8DC'] },
  { id: 'v2h-lum-2', dest: 'LUM', name: 'Lumbini Pilgrim Lodge (demo)', stars: 2, area: 'Lumbini Bazaar', price: 2400, rating: 7.9, colors: ['#6B5A3E', '#DCC9A8'] },
  { id: 'v2h-ngk-1', dest: 'NGK', name: 'Nagarkot Himalayan Terrace (demo)', stars: 4, area: 'View Tower Road', price: 9200, rating: 8.8, colors: ['#203A5C', '#E6B87A'] },
  { id: 'v2h-ngk-2', dest: 'NGK', name: 'Cloud Nine Hilltop Cottage (demo)', stars: 3, area: 'Nagarkot', price: 4800, rating: 8.4, colors: ['#3A4F6B', '#C7D6E8'] },
];
const AMENITIES = ['Free Wi-Fi', 'Restaurant', 'Airport transfer', 'Garden', 'Mountain view', '24-hour front desk', 'Room service', 'Parking'];
const hotelPhoto = (h: (typeof HOTELS)[number]) => sceneSvg(h.name.replace(' (demo)', ''), h.colors[0], h.colors[1], 960, 640);
function hotelDetails(h: (typeof HOTELS)[number]): HotelDetailsView {
  const dest = HOTEL_DEST.find((d) => d.code === h.dest)!;
  return {
    hotelId: h.id,
    supplier: 'v2-demo-hotels',
    testInventory: true,
    name: h.name,
    stars: h.stars,
    description: `An invented ${h.stars}-star property in ${h.area}, ${dest.name}, used only for the design preview. Rooms, photos and prices are demo data.`,
    address: `${h.area}, ${dest.name}, Nepal`,
    area: h.area,
    city: dest.name,
    country: 'NP',
    phone: '+977 1-4000000',
    location: null,
    photos: [0, 1, 2].map((i) => ({ url: sceneSvg(`${h.name.replace(' (demo)', '')} · ${['Exterior', 'Room', 'View'][i]}`, h.colors[0], h.colors[1], 960, 640), caption: ['Exterior', 'Deluxe room', 'View'][i] })),
    amenities: AMENITIES.slice(0, 4 + h.stars),
    guestRating: h.rating,
    checkInFrom: '14:00',
    checkOutUntil: '12:00',
    policies: ['Government-issued photo ID is required at check-in.', 'Children under 6 stay free using existing beds.', 'Pets are not allowed.'],
  };
}
const roomsCount = (q: HotelSearchRequest) => Math.max(1, q.rooms?.length ?? 1);
export const hotelDestinations = () => ({ destinations: HOTEL_DEST });
export function hotelSearch(q: HotelSearchRequest, agency?: AgencyPricing) {
  const nights = Math.max(1, hotelNights(q.checkIn, q.checkOut));
  const destination = HOTEL_DEST.find((d) => d.code === q.destination) ?? null;
  const hotels: HotelSummaryView[] = HOTELS.filter((h) => h.dest === q.destination).map((h) => ({
    hotelId: h.id,
    supplier: 'v2-demo-hotels',
    testInventory: true,
    name: h.name,
    stars: h.stars,
    area: h.area,
    city: destination?.name ?? '',
    country: 'NP',
    photo: hotelPhoto(h),
    amenities: AMENITIES.slice(0, 3 + h.stars),
    guestRating: h.rating,
    priceFrom: h.price * nights * roomsCount(q),
    priceFromBoard: 'ROOM_ONLY',
    freeCancellation: h.stars >= 3,
    boards: ['ROOM_ONLY', 'BED_AND_BREAKFAST', ...(h.stars >= 4 ? (['HALF_BOARD'] as BoardType[]) : [])],
    ...(agency ? { agencyCommission: r0(h.price * nights * roomsCount(q) * agency.commissionRate('HOTEL')) } : {}),
  }));
  return { query: q, nights, destination, hotels, providerErrors: [] };
}
export function hotelRates(st: Store, hotelId: string, q: HotelSearchRequest, agency?: AgencyPricing) {
  const h = HOTELS.find((x) => x.id === hotelId);
  if (!h) throw new MockError(404, 'NOT_FOUND', 'This hotel is no longer available.');
  const nights = Math.max(1, hotelNights(q.checkIn, q.checkOut));
  const rooms = roomsCount(q);
  const hotel = hotelDetails(h);
  const options: [string, string, BoardType, number, boolean][] = [
    ['Standard room', '1 double or 2 twin beds', 'ROOM_ONLY', 1, false],
    ['Standard room', '1 double or 2 twin beds', 'BED_AND_BREAKFAST', 1.12, true],
    ['Deluxe room with view', '1 king bed', 'BED_AND_BREAKFAST', 1.38, true],
    ...(h.stars >= 4 ? ([['Junior suite', '1 king bed and sofa', 'HALF_BOARD', 1.85, true]] as [string, string, BoardType, number, boolean][]) : []),
  ];
  const rates: HotelRateView[] = options.map(([roomName, beds, board, f, refundable], i) => {
    const perNight = r0((h.price * f) / 10) * 10;
    const price = perNight * nights * rooms;
    const freeUntil = refundable ? addDays(q.checkIn, -3) : null;
    const rate: HotelRateView = {
      offerId: `V2HOTEL-${code(10)}`,
      roomName,
      beds,
      board,
      boardLabel: BOARD_LABELS[board],
      refundable,
      cancellation: {
        refundable,
        freeUntil,
        charges: refundable ? [{ from: freeUntil!, amount: perNight }] : [{ from: nepalToday(), amount: price }],
        summary: refundable ? [`Free cancellation until ${freeUntil}.`, 'After that, the first night is charged.'] : ['Non-refundable: nothing is returned if you cancel.'],
      },
      price,
      pricePerNight: perNight,
      breakdown: [breakdown(price / rooms, rooms)],
      roomsLeft: i === 2 ? 2 : null,
      payAtHotel: null,
      expiresAt: expires(30),
      ...agencyOffer(agency, 'HOTEL', price, rooms),
    };
    remember(st, rate.offerId, { kind: 'HOTEL', hotel, rate, query: q, nights, photo: hotelPhoto(h) });
    return rate;
  });
  return { hotel, query: q, nights, rates };
}
export function hotelCheck(st: Store, offerId: string) {
  const o = offerOf(st, offerId, 'HOTEL');
  return { hotel: o.hotel, query: o.query, nights: o.nights, rate: o.rate, priceChanged: false, previousPrice: o.rate.price };
}

/* ------------------------------------------------------------------- tours */

type TourSeed = { code: string; slug: string; title: string; category: TourCategory; destination: string; region: string; days: number; hours: number | null; difficulty: TourCard['difficulty']; summary: string; operator: string; price: number; child: number | null; colors: [string, string]; meeting: string; itinerary: [string, string][] };
export type { TourSeed };
export const TOURS: TourSeed[] = [
  { code: 'V2-ABC', slug: 'annapurna-base-camp-trek', title: 'Annapurna Base Camp Trek', category: 'TREK', destination: 'Pokhara', region: 'Gandaki', days: 10, hours: null, difficulty: 'CHALLENGING', summary: 'Ten days through Ghorepani and Chhomrong to the foot of Annapurna I, with licensed guides and tea-house stays.', operator: 'YatraHyve Treks', price: 68500, child: null, colors: ['#1C3A5E', '#9CC3E4'], meeting: 'Lakeside, Pokhara (hotel pick-up)', itinerary: [['Pokhara to Nayapul, trek to Tikhedhunga', 'Tikhedhunga'], ['Climb to Ghorepani', 'Ghorepani'], ['Poon Hill sunrise, trek to Tadapani', 'Tadapani'], ['Trek to Chhomrong', 'Chhomrong'], ['Trek to Dovan', 'Dovan'], ['Trek to Machhapuchhre Base Camp', 'MBC'], ['Annapurna Base Camp', 'ABC'], ['Descend to Bamboo', 'Bamboo'], ['Trek to Jhinu hot springs', 'Jhinu'], ['Drive back to Pokhara', 'Pokhara']] },
  { code: 'V2-CHT', slug: 'chitwan-jungle-safari', title: 'Chitwan Jungle Safari (3 days)', category: 'ADVENTURE', destination: 'Chitwan', region: 'Bagmati', days: 3, hours: null, difficulty: 'EASY', summary: 'Jeep safari, canoe ride on the Rapti, bird walk and a Tharu cultural evening in Chitwan National Park.', operator: 'YatraHyve Tours', price: 18900, child: 12500, colors: ['#2F4F1F', '#A7C98A'], meeting: 'Sauraha bus park', itinerary: [['Arrive in Sauraha, Tharu village walk', 'Sauraha'], ['Jeep safari and canoe ride', 'Sauraha'], ['Bird walk, depart', '—']] },
  { code: 'V2-KTH', slug: 'kathmandu-heritage-day-tour', title: 'Kathmandu Valley Heritage Day Tour', category: 'TOUR', destination: 'Kathmandu', region: 'Bagmati', days: 1, hours: 8, difficulty: 'EASY', summary: 'Swayambhunath, Patan Durbar Square, Pashupatinath and Boudhanath with an English-speaking guide.', operator: 'Valley Heritage Walks', price: 6200, child: 3900, colors: ['#7A2E2E', '#E0A47A'], meeting: 'Thamel Chowk', itinerary: [['Swayambhu, Patan, Pashupati and Boudha', '—']] },
  { code: 'V2-PGL', slug: 'pokhara-paragliding', title: 'Paragliding over Phewa Lake', category: 'EXPERIENCE', destination: 'Pokhara', region: 'Gandaki', days: 1, hours: 3, difficulty: 'EASY', summary: 'A 30-minute tandem flight from Sarangkot with views of Machhapuchhre and the Annapurna range.', operator: 'Sarangkot Sky Sports', price: 9500, child: null, colors: ['#0B4F6C', '#7FC8E6'], meeting: 'Lakeside office, Pokhara', itinerary: [['Drive to Sarangkot, tandem flight, land at Lakeside', '—']] },
  { code: 'V2-LUM', slug: 'lumbini-pilgrimage', title: 'Lumbini Pilgrimage Tour', category: 'TOUR', destination: 'Lumbini', region: 'Lumbini', days: 2, hours: null, difficulty: 'EASY', summary: 'The Maya Devi Temple, the Ashoka Pillar and the monastic zone, with a guide and one night near the Sacred Garden.', operator: 'YatraHyve Tours', price: 12800, child: 8200, colors: ['#5A3E6B', '#C9A8DC'], meeting: 'Bhairahawa airport', itinerary: [['Sacred Garden and Maya Devi Temple', 'Lumbini'], ['Monastic zone, depart', '—']] },
  { code: 'V2-EBC', slug: 'everest-base-camp-trek', title: 'Everest Base Camp Trek', category: 'TREK', destination: 'Solukhumbu', region: 'Koshi', days: 14, hours: null, difficulty: 'STRENUOUS', summary: 'Fly to Lukla and trek through Namche Bazaar and Tengboche to Everest Base Camp and Kala Patthar.', operator: 'Khumbu Guides Co.', price: 142000, child: null, colors: ['#203A5C', '#DDE6F0'], meeting: 'Kathmandu domestic terminal', itinerary: [['Fly to Lukla, trek to Phakding', 'Phakding'], ['Trek to Namche Bazaar', 'Namche'], ['Acclimatisation day', 'Namche'], ['Trek to Tengboche', 'Tengboche'], ['Trek to Dingboche', 'Dingboche'], ['Acclimatisation day', 'Dingboche'], ['Trek to Lobuche', 'Lobuche'], ['Gorak Shep and Everest Base Camp', 'Gorak Shep'], ['Kala Patthar, descend to Pheriche', 'Pheriche'], ['Trek to Namche', 'Namche'], ['Trek to Lukla', 'Lukla'], ['Fly to Kathmandu', '—'], ['Spare day', '—'], ['Depart', '—']] },
];
const tourImage = (t: TourSeed) => {
  const url = sceneSvg(t.title, t.colors[0], t.colors[1], 1200, 800);
  return { url, srcset: `${url} 1200w`, alt: t.title };
};
export function departures(t: TourSeed, agency?: AgencyPricing): TourDepartureView[] {
  const today = nepalToday();
  const r = rng(hash(t.code));
  return [5, 12, 19, 33, 47, 61].map((d, i) => {
    const date = addDays(today, d + Math.floor(r() * 3));
    const capacity = t.category === 'TREK' ? 12 : 16;
    const placesLeft = i === 1 ? 2 : capacity - Math.floor(r() * 6);
    return {
      id: `${t.code}-D${i + 1}`,
      date,
      startTime: t.hours ? '08:00' : '07:00',
      endDate: addDays(date, t.days - 1),
      placesLeft,
      capacity,
      status: 'OPEN',
      bookable: true,
      adultPrice: t.price,
      childPrice: t.child,
      groupMinSize: t.category === 'TREK' ? 4 : null,
      groupAdultPrice: t.category === 'TREK' ? r0(t.price * 0.9) : null,
      ...(agency ? { agencyCommissionPerAdult: r0(t.price * agency.commissionRate('TOUR')) } : {}),
    };
  });
}
function tourCard(t: TourSeed, agency?: AgencyPricing): TourCard {
  const deps = departures(t);
  return {
    code: t.code,
    slug: t.slug,
    title: t.title,
    category: t.category,
    categoryLabel: TOUR_CATEGORY_LABELS[t.category],
    destination: t.destination,
    region: t.region,
    durationLabel: t.hours ? `${t.hours} hours` : `${t.days} day${t.days === 1 ? '' : 's'}`,
    durationDays: t.days,
    difficulty: t.difficulty,
    summary: t.summary,
    operatorName: t.operator,
    image: tourImage(t),
    featured: ['V2-ABC', 'V2-CHT', 'V2-KTH'].includes(t.code),
    fromPrice: t.price,
    nextDeparture: deps[0].date,
    departures: deps.length,
    sample: true,
    ...(agency ? { agencyCommissionFrom: r0(t.price * agency.commissionRate('TOUR')) } : {}),
  };
}
const CANCEL = { freeDays: 7, chargePercent: 25 };
function tourPackage(t: TourSeed, agency?: AgencyPricing): TourPackageView {
  const img = tourImage(t);
  return {
    ...tourCard(t, agency),
    operatorKind: t.operator.startsWith('YatraHyve') ? 'OWN' : 'PARTNER',
    meetingPoint: t.meeting,
    startTime: t.hours ? '08:00' : '07:00',
    minAge: t.category === 'TREK' ? 12 : 4,
    maxTravellers: 12,
    itinerary: t.itinerary.map(([title, overnight], i) => ({ day: i + 1, title, description: `${title}. Demo itinerary text for the design preview.`, overnight: overnight === '—' ? null : overnight, meals: t.days > 1 ? 'Breakfast, lunch, dinner' : 'Lunch' })),
    inclusions: ['Licensed guide', 'Permits and entry fees', t.days > 1 ? 'Accommodation on a twin-share basis' : 'Hotel pick-up and drop-off', 'Ground transport'],
    exclusions: ['Travel insurance', 'Tips', 'Personal expenses'],
    guide: { available: true, price: t.days > 1 ? 2500 * t.days : 1800, note: 'A private English-speaking guide for your group.' },
    cancellation: { ...CANCEL, summary: tourCancellationSummary(CANCEL) },
    content: { description: t.summary, body: null, highlights: t.itinerary.slice(0, 3).map(([x]) => x), image: img, gallery: [{ ...img, caption: t.title }], featured: false, seo: null },
    departures: 6,
    departureList: departures(t, agency),
  };
}
export function toursList(q: { category?: string; destination?: string; q?: string }, agency?: AgencyPricing) {
  const term = (q.q ?? '').toLowerCase();
  const tours = TOURS.filter((t) => (!q.category || t.category === q.category) && (!q.destination || t.destination === q.destination) && (!term || t.title.toLowerCase().includes(term))).map((t) => tourCard(t, agency));
  return { tours, destinations: [...new Set(TOURS.map((t) => t.destination))], categories: (Object.keys(TOUR_CATEGORY_LABELS) as TourCategory[]).map((c) => ({ code: c, label: TOUR_CATEGORY_LABELS[c] })) };
}
export const featuredTours = () => ({ tours: TOURS.slice(0, 3).map((t) => tourCard(t)) });
export function tourBySlug(slug: string, agency?: AgencyPricing) {
  const t = TOURS.find((x) => x.slug === slug);
  if (!t) throw new MockError(404, 'NOT_FOUND', 'Tour not found');
  return { tour: tourPackage(t, agency) };
}
const tourOfDeparture = (id: string) => {
  const t = TOURS.find((x) => id.startsWith(`${x.code}-D`));
  const dep = t && departures(t).find((d) => d.id === id);
  if (!t || !dep) throw new MockError(409, 'OFFER_EXPIRED', 'This departure is no longer open. Please choose another date.');
  return { t, dep };
};
export function tourQuote(q: { departureId: string; adults: number; children: number; guide: boolean }, agency?: AgencyPricing): TourQuote {
  const { t, dep } = tourOfDeparture(q.departureId);
  const group = !!dep.groupMinSize && q.adults + q.children >= dep.groupMinSize;
  const adult = group ? dep.groupAdultPrice! : dep.adultPrice;
  const child = dep.childPrice ?? adult;
  const guide = q.guide ? tourPackage(t).guide.price ?? 0 : 0;
  const lines = [{ label: 'Adults', count: q.adults, unit: adult, amount: adult * q.adults }, ...(q.children ? [{ label: 'Children', count: q.children, unit: child, amount: child * q.children }] : []), ...(q.guide ? [{ label: 'Private guide', count: 1, unit: guide, amount: guide }] : [])];
  const total = lines.reduce((n, l) => n + l.amount, 0);
  return { departureId: dep.id, adults: q.adults, children: q.children, guide: q.guide, adultPrice: adult, childPrice: dep.childPrice, guidePrice: q.guide ? guide : null, groupPriceApplied: group, total, placesLeft: dep.placesLeft, breakdown: lines, ...agencyOffer(agency, 'TOUR', total, q.adults + q.children) };
}

/* --------------------------------------------------------------- insurance */

const INS_COUNTRIES = [
  ['NP', 'Nepal'], ['IN', 'India'], ['TH', 'Thailand'], ['AE', 'United Arab Emirates'], ['QA', 'Qatar'], ['MY', 'Malaysia'], ['SG', 'Singapore'], ['JP', 'Japan'], ['KR', 'South Korea'], ['CN', 'China'], ['AU', 'Australia'], ['GB', 'United Kingdom'], ['DE', 'Germany'], ['FR', 'France'], ['US', 'United States'], ['CA', 'Canada'],
].map(([code, name]) => ({ code, name }));
const zoneOf = (cs: string[]): InsuranceZone => (cs.some((c) => ['US', 'CA'].includes(c)) ? 'WORLDWIDE' : cs.some((c) => ['AU', 'GB', 'DE', 'FR'].includes(c)) ? 'WORLDWIDE_EXCL_US' : cs.every((c) => c === 'NP') ? 'NEPAL' : 'ASIA');
const TIER: Record<InsuranceTier, { name: string; per: number; med: number; covers: InsuranceCoverCode[] }> = {
  ESSENTIAL: { name: 'Yatra Essential', per: 95, med: 50_000, covers: ['MEDICAL', 'EVACUATION', 'PERSONAL_ACCIDENT'] },
  STANDARD: { name: 'Yatra Standard', per: 160, med: 100_000, covers: ['MEDICAL', 'EVACUATION', 'TRIP_CANCELLATION', 'BAGGAGE_LOSS', 'PASSPORT_LOSS', 'PERSONAL_ACCIDENT'] },
  PREMIUM: { name: 'Yatra Premium', per: 260, med: 250_000, covers: ['MEDICAL', 'EVACUATION', 'TRIP_CANCELLATION', 'TRIP_INTERRUPTION', 'BAGGAGE_LOSS', 'BAGGAGE_DELAY', 'FLIGHT_DELAY', 'PASSPORT_LOSS', 'PERSONAL_ACCIDENT', 'PERSONAL_LIABILITY'] },
};
const ZONE_FACTOR: Record<InsuranceZone, number> = { NEPAL: 0.5, ASIA: 1, WORLDWIDE_EXCL_US: 1.7, WORLDWIDE: 2.4 };
const INS_OPTIONS = [
  { code: 'ADVENTURE', label: 'Trekking and adventure sports', description: 'Covers trekking up to 6,000 m, rafting and paragliding.', factor: 0.35 },
  { code: 'GADGETS', label: 'Gadget cover', description: 'Phones, cameras and laptops up to USD 1,000.', factor: 0.15 },
];
const agePremium = (age: number) => (age >= 70 ? 2.2 : age >= 60 ? 1.6 : age < 18 ? 0.7 : 1);
function planPrice(tier: InsuranceTier, q: InsuranceQuoteRequest, zone: InsuranceZone, days: number, opts: string[] = []) {
  const per = TIER[tier].per * ZONE_FACTOR[zone] * Math.max(4, days);
  const optF = 1 + INS_OPTIONS.filter((o) => opts.includes(o.code)).reduce((n, o) => n + o.factor, 0);
  const amounts = q.ages.map((a) => r0((per * agePremium(a) * optF) / 10) * 10);
  return { price: amounts.reduce((n, x) => n + x, 0), fb: amounts.map((a) => breakdown(a, 1)) };
}
export const insuranceCountries = () => ({ countries: INS_COUNTRIES });
export function insuranceQuote(st: Store, q: InsuranceQuoteRequest, agency?: AgencyPricing) {
  if (!q.countries?.length || !q.ages?.length) throw new MockError(400, 'VALIDATION_ERROR', 'Choose where you are going and who is travelling');
  const zone = zoneOf(q.countries);
  const days = insuranceDays(q.startDate, q.endDate);
  const plans: InsurancePlanView[] = (Object.keys(TIER) as InsuranceTier[]).map((tier) => {
    const t = TIER[tier];
    const { price, fb } = planPrice(tier, q, zone, days);
    const plan: InsurancePlanView = {
      offerId: `V2INS-${code(10)}`,
      supplier: 'v2-demo-insurer',
      testInventory: true,
      insurerName: 'Himalayan General Insurance (demo)',
      planCode: `YATRA-${tier}`,
      name: t.name,
      tier,
      summary: `Medical cover up to USD ${t.med.toLocaleString('en')} with ${t.covers.length} covers.`,
      covers: t.covers.map((c) => ({ code: c, label: INSURANCE_COVER_LABELS[c], limit: c === 'MEDICAL' ? t.med : c === 'EVACUATION' ? t.med / 2 : 1500, currency: 'USD', note: null })),
      excess: tier === 'PREMIUM' ? null : { amount: 100, currency: 'USD' },
      options: INS_OPTIONS.map((o) => ({ code: o.code, label: o.label, description: o.description, price: r0(price * o.factor) })),
      price,
      breakdown: fb,
      freeLookDays: 14,
      wordingUrl: null,
      expiresAt: expires(60),
      ...(agency ? { agencyCommission: r0(price * agency.commissionRate('INSURANCE')) } : {}),
    };
    remember(st, plan.offerId, { kind: 'INSURANCE', plan, query: q, zone, days });
    return plan;
  });
  return { query: q, zone, zoneLabel: INSURANCE_ZONE_LABELS[zone], days, countries: INS_COUNTRIES.filter((c) => q.countries.includes(c.code)), plans, notOffered: q.ages.some((a) => a > 75) ? [{ planName: 'Yatra Essential', reason: 'Not offered to travellers over 75.' }] : [], providerErrors: [] };
}
export function insuranceOffer(st: Store, id: string) {
  const o = offerOf(st, id, 'INSURANCE');
  return { plan: o.plan, query: o.query, zone: o.zone, zoneLabel: INSURANCE_ZONE_LABELS[o.zone], days: o.days, countries: INS_COUNTRIES.filter((c) => o.query.countries.includes(c.code)) };
}
export function insurancePrice(st: Store, id: string, options: string[], agency?: AgencyPricing) {
  const o = offerOf(st, id, 'INSURANCE');
  const { price, fb } = planPrice(o.plan.tier, o.query, o.zone, o.days, options);
  return { price: { offerId: id, options, price, breakdown: fb, ...(agency ? { agencyCommission: r0(price * agency.commissionRate('INSURANCE')) } : {}) } };
}

/* ----------------------------------------------------------------- rentals */

export const RENTAL_RATES: Record<RentalCategory, { day: number; km: number; min: number; partner: string }> = {
  SEDAN: { day: 6500, km: 55, min: 1800, partner: 'Kathmandu City Cabs (demo)' },
  SUV: { day: 9800, km: 75, min: 2800, partner: 'Himalayan Jeeps (demo)' },
  VAN: { day: 12500, km: 90, min: 3800, partner: 'Valley Tours Transport (demo)' },
  MINIBUS: { day: 18500, km: 130, min: 6500, partner: 'Valley Tours Transport (demo)' },
};
export function rentalSearch(st: Store, q: RentalSearchRequest, agency?: AgencyPricing) {
  const a = rentalPlace(q.pickup);
  const b = rentalPlace(q.dropoff);
  if (!a || !b) throw new MockError(400, 'VALIDATION_ERROR', 'Choose where to start and end');
  const hire = q.kind === 'HIRE';
  const days = hire ? rentalDays(q.pickupDate, q.endDate) : 1;
  const km = rentalDistanceKm(q.pickup, q.dropoff);
  const trip: RentalTripView = { kind: q.kind, kindLabel: RENTAL_KIND_LABELS[q.kind], pickup: { code: a.code, name: a.name }, dropoff: { code: b.code, name: b.name }, pickupDate: q.pickupDate, pickupTime: q.pickupTime, endDate: hire ? q.endDate : q.pickupDate, days, distanceKm: km, passengers: q.passengers, bags: q.bags };
  const offers: RentalOfferView[] = (Object.keys(RENTAL_RATES) as RentalCategory[])
    .filter((c) => RENTAL_CATEGORY_DEFAULTS[c].seats >= q.passengers && RENTAL_CATEGORY_DEFAULTS[c].bags >= Math.min(q.bags, 30))
    .map((c) => {
      const d = RENTAL_CATEGORY_DEFAULTS[c];
      const rr = RENTAL_RATES[c];
      const price = r0((hire ? rr.day * days : Math.max(rr.min, rr.km * km)) / 10) * 10;
      const freeUntil = addDays(q.pickupDate, -1);
      const offer: RentalOfferView = {
        offerId: `V2CAR-${code(10)}`,
        supplier: 'v2-demo-fleet',
        testInventory: true,
        sample: true,
        partnerName: rr.partner,
        category: c,
        categoryLabel: RENTAL_CATEGORY_LABELS[c],
        vehicle: d.vehicle,
        seats: d.seats,
        bags: d.bags,
        airCon: true,
        features: ['Air conditioning', 'Licensed driver', 'Phone charger'],
        inclusions: ['Driver', 'Fuel', hire ? 'Driver’s meals and night stay' : 'Tolls and parking'],
        exclusions: ['National park entry fees', 'Tips'],
        driver: { hoursPerDay: 10, overnightIncluded: hire, note: null },
        kmPerDay: hire ? 200 : null,
        extraKmRate: hire ? rr.km : null,
        price,
        pricePerDay: hire ? rr.day : null,
        breakdown: [breakdown(price, 1)],
        cancellation: { freeUntil: `${freeUntil}T${q.pickupTime}:00+05:45`, charges: [{ from: `${freeUntil}T${q.pickupTime}:00+05:45`, amount: r0(price * 0.5) }], summary: ['Free cancellation until 24 hours before pick-up.', 'After that, half the price is charged.'] },
        expiresAt: expires(30),
        ...agencyOffer(agency, 'RENTAL', price, 1),
      };
      remember(st, offer.offerId, { kind: 'RENTAL', offer, trip });
      return offer;
    });
  return { query: q, trip, offers, providerErrors: [] };
}
export function rentalOffer(st: Store, id: string) {
  const o = offerOf(st, id, 'RENTAL');
  return { trip: o.trip, offer: o.offer };
}
export const rentalCheck = (st: Store, id: string) => ({ ...rentalOffer(st, id), priceChanged: false, previousPrice: rentalOffer(st, id).offer.price });
export const rentalPlaces = () => RENTAL_PLACES;

/* ------------------------------------------------------------ agency prices */

/** How a Business agency sees a price: YatraHyve's commission to it and its own markup on top. */
export interface AgencyPricing {
  commissionRate(product: ProductType): number;
  markup(product: string, price: number, units?: number): number;
}
function agencyOffer(agency: AgencyPricing | undefined, product: ProductType, price: number, units: number) {
  if (!agency) return {};
  const agencyMarkup = agency.markup(product, price, units);
  return { agencyCommission: r0(price * agency.commissionRate(product)), agencyMarkup, customerPrice: price + agencyMarkup };
}

/* ---------------------------------------------------------------- bookings */

const CAPS: ProviderCapabilities = { roundTrip: false, infants: false, holds: true, fareRevalidation: 'none', cancellation: true, refund: true, invoiceDownload: false, flightStatus: false, transactionLookup: false };
type Contact = { name: string; email: string; phone: string };
type Pax = BookingSummary['passengers'][number];

function base(reference: string, productType: ProductType, fareBreakdown: FareBreakdown[], passengers: Pax[], contact: Contact, holdMinutes: number): BookingSummary {
  return {
    reference,
    productType,
    channel: 'B2C',
    agency: null,
    // Each product's first status as production creates it: hotels, eSIM, insurance and rentals confirm on payment
    // (PASSENGER_DETAILS_SUBMITTED); flights and tours hold first (RESERVED).
    status: PRODUCT_LIFECYCLES[productType].holdStatuses[0],
    statusLabel: statusLabel(PRODUCT_LIFECYCLES[productType].holdStatuses[0], productType),
    tripType: 'ONE_WAY',
    pnr: null,
    totalAmount: totalOf(fareBreakdown),
    currency: 'NPR',
    coupon: null,
    holdExpiresAt: new Date(Date.now() + holdMinutes * 60_000).toISOString(),
    createdAt: new Date().toISOString(),
    segments: [],
    passengers,
    contact,
    payments: [],
    fareBreakdown,
    cancellation: null,
    refund: null,
    capabilities: CAPS,
    ticketEmailSent: false,
  };
}
const pax = (ref: string, i: number, p: { title?: string; firstName: string; lastName: string; gender?: string; nationality?: string; paxType?: string; type?: string }): Pax => ({
  id: `${ref}-P${i}`,
  paxType: p.paxType ?? p.type ?? 'ADULT',
  title: p.title ?? 'Mr',
  firstName: p.firstName,
  lastName: p.lastName,
  gender: p.gender ?? (p.title === 'Ms' || p.title === 'Mrs' || p.title === 'Miss' ? 'FEMALE' : 'MALE'),
  nationality: p.nationality ?? 'NP',
  tickets: [],
});

export function bookIntl(st: Store, body: any, ref = newReference()): BookingSummary {
  const { offer } = offerOf(st, body.offerId, 'INTL');
  const b = base(ref, 'FLIGHT', offer.breakdown, (body.passengers ?? []).map((p: any, i: number) => pax(ref, i, p)), body.contact, 60);
  b.tripType = offer.slices.length > 1 ? 'ROUND_TRIP' : 'ONE_WAY';
  b.pnr = code(6);
  b.segments = offer.slices.flatMap((s, si) => s.segments.map((g, gi) => ({ id: `${ref}-S${si}${gi}`, direction: si === 0 ? ('OUTBOUND' as const) : ('INBOUND' as const), airlineName: g.marketingCarrierName, flightNumber: g.flightNumber, origin: g.origin, destination: g.destination, departureDate: g.departureDate, departureTime: g.departureTime, arrivalTime: g.arrivalTime, fareClass: CABIN_LABELS[g.cabin] })));
  b.capabilities = { ...CAPS, roundTrip: true, invoiceDownload: true };
  b.intlFlight = { supplier: offer.supplier, testInventory: true, validatingCarrierName: offer.validatingCarrierName, fareBrand: offer.fareBrand, cabin: offer.cabin, slices: offer.slices, baggage: offer.baggage, conditions: offer.conditions, supplierOrderId: `ORD-${code(8)}`, paymentDeadline: b.holdExpiresAt, ticketedAt: null, voidUntil: null };
  return b;
}

export function bookEsim(body: any, ref = newReference(), agency?: AgencyPricing): BookingSummary {
  const p = esimPackage(body.packageId, agency);
  const qty = Math.max(1, Number(body.quantity) || 1);
  const [first, ...rest] = String(body.contact?.name ?? 'Demo Traveller').split(' ');
  const b = base(ref, 'ESIM', [breakdown(p.price, qty)], [pax(ref, 0, { firstName: first, lastName: rest.join(' ') || '—' })], body.contact, 30);
  b.holdExpiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  b.esim = { packageTitle: p.title, operatorName: p.operatorName, destinationName: p.destinationName, countries: p.countries, dataLabel: p.dataLabel, unlimited: p.unlimited, validityDays: p.validityDays, quantity: qty, testInventory: true, delivery: 'PENDING', deliveryAttempts: 0, deliveredAt: null, supplierOrderReference: null, sims: [], installation: null };
  return b;
}

export function bookHotel(st: Store, body: any, ref = newReference()): BookingSummary {
  const o = offerOf(st, body.offerId, 'HOTEL');
  const guests = (body.rooms ?? []).map((r: any) => r.leadGuest);
  const b = base(ref, 'HOTEL', o.rate.breakdown, guests.map((g: any, i: number) => pax(ref, i, { ...g, nationality: body.nationality })), body.contact, 30);
  b.hotel = {
    supplier: o.hotel.supplier,
    testInventory: true,
    hotelId: o.hotel.hotelId,
    hotelName: o.hotel.name,
    stars: o.hotel.stars,
    address: o.hotel.address,
    city: o.hotel.city,
    country: o.hotel.country,
    phone: o.hotel.phone,
    photo: o.photo,
    checkIn: o.query.checkIn,
    checkOut: o.query.checkOut,
    nights: o.nights,
    checkInFrom: o.hotel.checkInFrom,
    checkOutUntil: o.hotel.checkOutUntil,
    roomName: o.rate.roomName,
    beds: o.rate.beds,
    board: o.rate.board,
    boardLabel: o.rate.boardLabel,
    rooms: o.query.rooms.map((r, i) => ({ adults: r.adults, childAges: r.childAges ?? [], leadGuest: guests[i] ? `${guests[i].firstName} ${guests[i].lastName}` : '—' })),
    cancellation: o.rate.cancellation,
    payAtHotel: null,
    specialRequests: body.specialRequests ?? null,
    supplierReference: null,
    hotelConfirmation: null,
    confirmedAt: null,
    cancelledAt: null,
  };
  return b;
}

export function bookTour(body: any, ref = newReference()): BookingSummary {
  const { t, dep } = tourOfDeparture(body.departureId);
  const travellers = body.travellers ?? [];
  const adults = travellers.filter((x: any) => x.type !== 'CHILD').length;
  const children = travellers.length - adults;
  const q = tourQuote({ departureId: dep.id, adults, children, guide: !!body.guide });
  const fb = [breakdown(q.adultPrice + (q.guidePrice ?? 0) / Math.max(1, adults), adults), ...(children ? [breakdown(q.childPrice ?? q.adultPrice, children, 'CHILD')] : [])];
  const b = base(ref, 'TOUR', fb, travellers.map((x: any, i: number) => pax(ref, i, x)), body.contact, 30);
  const pkg = tourPackage(t);
  b.tour = { supplier: 'v2-demo-tours', sample: true, packageCode: t.code, slug: t.slug, title: t.title, category: t.category, categoryLabel: TOUR_CATEGORY_LABELS[t.category], destination: t.destination, operatorName: t.operator, operatorPhone: '+977 61-400000', meetingPoint: t.meeting, departureDate: dep.date, startTime: dep.startTime, endDate: dep.endDate, durationLabel: pkg.durationLabel, adults, children, guide: !!body.guide, travellers: travellers.map((x: any) => ({ name: `${x.firstName} ${x.lastName}`, type: x.type ?? 'ADULT', age: x.age ?? null })), inclusions: pkg.inclusions, itinerary: pkg.itinerary, cancellation: { ...CANCEL, summary: tourCancellationSummary(CANCEL, dep.date) }, allocationReference: null, confirmedAt: null, cancelledAt: null };
  return b;
}

export function bookInsurance(st: Store, body: any, ref = newReference()): BookingSummary {
  const o = offerOf(st, body.offerId, 'INSURANCE');
  const { fb } = planPrice(o.plan.tier, o.query, o.zone, o.days, body.options ?? []);
  const travellers = body.travellers ?? [];
  const b = base(ref, 'INSURANCE', fb, travellers.map((x: any, i: number) => pax(ref, i, x)), body.contact, 30);
  b.insurance = {
    supplier: o.plan.supplier,
    testInventory: true,
    insurerName: o.plan.insurerName,
    planCode: o.plan.planCode,
    planName: o.plan.name,
    tier: o.plan.tier,
    zone: o.zone,
    zoneLabel: INSURANCE_ZONE_LABELS[o.zone],
    countries: INS_COUNTRIES.filter((c) => o.query.countries.includes(c.code)),
    startDate: o.query.startDate,
    endDate: o.query.endDate,
    days: o.days,
    travellers: travellers.map((x: any, i: number) => ({ name: `${x.firstName} ${x.lastName}`, dateOfBirth: x.dateOfBirth, age: o.query.ages[i] ?? 30, passportLast4: x.document?.number ? String(x.document.number).slice(-4) : null })),
    covers: o.plan.covers,
    excess: o.plan.excess,
    options: o.plan.options.filter((x) => (body.options ?? []).includes(x.code)).map((x) => ({ code: x.code, label: x.label })),
    freeLookDays: o.plan.freeLookDays,
    freeLookUntil: null,
    cancellation: insuranceCancellationTerms(o.plan.freeLookDays, null),
    wordingUrl: null,
    policyNumber: null,
    certificateUrl: null,
    issuedAt: null,
    cancelledAt: null,
    linkedBooking: null,
  };
  return b;
}

export function bookRental(st: Store, body: any, ref = newReference()): BookingSummary {
  const o = offerOf(st, body.offerId, 'RENTAL');
  const b = base(ref, 'RENTAL', o.offer.breakdown, [pax(ref, 0, body.lead ?? { firstName: 'Demo', lastName: 'Traveller' })], body.contact, 30);
  b.rental = {
    supplier: o.offer.supplier,
    testInventory: true,
    sample: true,
    partnerName: o.offer.partnerName,
    partnerPhone: '+977 1-4100000',
    trip: o.trip,
    category: o.offer.category,
    categoryLabel: o.offer.categoryLabel,
    vehicle: o.offer.vehicle,
    seats: o.offer.seats,
    bags: o.offer.bags,
    airCon: o.offer.airCon,
    inclusions: o.offer.inclusions,
    exclusions: o.offer.exclusions,
    driverTerms: o.offer.driver,
    kmPerDay: o.offer.kmPerDay,
    extraKmRate: o.offer.extraKmRate,
    leadTraveller: body.lead ? `${body.lead.firstName} ${body.lead.lastName}` : '—',
    pickupAddress: body.pickupAddress ?? o.trip.pickup.name,
    dropoffAddress: body.dropoffAddress ?? null,
    flightNumber: body.flightNumber ?? null,
    notes: body.notes ?? null,
    cancellation: o.offer.cancellation,
    supplierReference: null,
    confirmation: null,
    driver: null,
    confirmedAt: null,
    cancelledAt: null,
  };
  return b;
}

/** Once issued, fill in what the supplier would have sent: eSIM QR codes, hotel and tour confirmations, policy number. */
export function issueDetails(b: BookingSummary): BookingSummary {
  if (b.status !== 'TICKETED') return b;
  const at = b.createdAt;
  const seed = `${b.reference}issue`;
  if (b.esim && b.esim.delivery !== 'DELIVERED') {
    b.esim.delivery = 'DELIVERED';
    b.esim.deliveredAt = at;
    b.esim.deliveryAttempts = 1;
    b.esim.supplierOrderReference = `ES-${code(8, seed)}`;
    b.esim.sims = Array.from({ length: b.esim.quantity }, (_, i) => ({ iccid: `8997710${String(hash(seed + i)).padStart(12, '0')}`, qrCodeData: `LPA:1$smdp.demo.yatrahyve.test$V2DEMO${code(8, seed + i)}`, qrCodeImage: null, smdpAddress: 'smdp.demo.yatrahyve.test', activationCode: `V2DEMO${code(8, seed + i)}`, appleInstallUrl: null, androidInstallUrl: null }));
    b.esim.installation = { qrSteps: ['Open Settings › Mobile data › Add eSIM.', 'Scan the QR code.', 'Turn on data roaming for this eSIM when you arrive.'], manualSteps: ['Choose “Enter details manually”.', 'Enter the SM-DP+ address and activation code.'], networkSteps: ['Select this eSIM for mobile data.'], apn: 'demo.apn', roaming: true, guideUrl: null };
  }
  if (b.hotel && !b.hotel.confirmedAt) Object.assign(b.hotel, { supplierReference: `HB-${code(7, seed)}`, hotelConfirmation: code(6, seed + 'h'), confirmedAt: at });
  if (b.tour && !b.tour.confirmedAt) Object.assign(b.tour, { allocationReference: `TA-${code(6, seed)}`, confirmedAt: at });
  if (b.rental && !b.rental.confirmedAt) Object.assign(b.rental, { supplierReference: `RC-${code(6, seed)}`, confirmation: code(6, seed + 'r'), confirmedAt: at, driver: { name: 'Ram Bahadur Thapa', phone: '+977 9841000000', vehicleNumber: 'Ba 2 Pa 4521' } });
  if (b.insurance && !b.insurance.issuedAt) {
    const today = nepalToday();
    Object.assign(b.insurance, { policyNumber: `HGI/${today.slice(0, 4)}/${code(7, seed)}`, issuedAt: at, freeLookUntil: addDays(today, 13) });
  }
  if (b.intlFlight && !b.intlFlight.ticketedAt) Object.assign(b.intlFlight, { ticketedAt: at, voidUntil: new Date(Date.parse(at) + 24 * 3600_000).toISOString() });
  if (b.productType !== 'BUS' && !b.bus && b.passengers.every((p) => !p.tickets.length)) {
    b.passengers.forEach((p, i) => (p.tickets = b.segments.length ? b.segments.map((s, j) => ({ segmentId: s.id, ticketNumber: `157${String(hash(seed + i + j)).slice(0, 10).padStart(10, '0')}`, status: 'ISSUED' })) : [{ segmentId: b.productType.toLowerCase(), ticketNumber: null, status: 'ISSUED' }]));
  }
  return b;
}
