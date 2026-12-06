/** DEMO DATA — customer app. */
import type { Motif } from '../ds/art';
import { AIRPORTS, between, dayIso, INTL, pick, rng } from './seed';

export type Flight = {
  id: string; airline: string; code: string; flightNo: string; from: string; to: string; dep: string; arr: string; mins: number;
  stops: number; via?: string; cabin: string; fare: number; tax: number; seats: number; refundable: boolean; baggage: string; aircraft: string;
};

const DOM_AIRLINES = [{ airline: 'Buddha Air', code: 'U4' }] as const;
const INTL_AIRLINES = [
  { airline: 'Himalaya Airlines', code: 'H9' }, { airline: 'Qatar Airways', code: 'QR' }, { airline: 'flydubai', code: 'FZ' },
  { airline: 'IndiGo', code: '6E' }, { airline: 'Thai Airways', code: 'TG' }, { airline: 'Malaysia Airlines', code: 'MH' },
] as const;
const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function searchFlights(from: string, to: string, date: string, intl = false): Flight[] {
  const r = rng([...(from + to + date)].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const n = intl ? 9 : 8;
  return Array.from({ length: n }, (_, i) => {
    const al = intl ? pick(r, INTL_AIRLINES) : DOM_AIRLINES[0];
    const depM = (intl ? 360 : 390) + i * (intl ? 110 : 75) + between(r, 0, 25);
    const mins = intl ? between(r, 150, 720) : between(r, 25, 55);
    const stops = intl ? (r() > 0.55 ? 1 : 0) : 0;
    const fare = intl ? between(r, 18000, 76000) : between(r, 3600, 9800);
    return {
      id: `${from}${to}${i}`, airline: al.airline, code: al.code, flightNo: `${al.code} ${between(r, 100, 989)}`, from, to,
      dep: hm(depM), arr: hm(depM + mins), mins, stops, via: stops ? pick(r, ['DOH', 'DXB', 'DEL', 'KUL']) : undefined,
      cabin: intl && r() > 0.8 ? 'Business' : 'Economy', fare, tax: Math.round(fare * (intl ? 0.18 : 0.13)) + (intl ? 0 : 1200), seats: between(r, 1, 9),
      refundable: r() > 0.35, baggage: intl ? '30 kg checked · 7 kg cabin' : '20 kg checked · 5 kg cabin', aircraft: intl ? pick(r, ['A320neo', 'B737-8', 'B787-9', 'A330-300']) : pick(r, ['ATR 72-500', 'ATR 72-600', 'Beechcraft 1900D']),
    };
  });
}
export const fareCalendar = (d: string) => { const r = rng([...d].reduce((a, c) => a * 17 + c.charCodeAt(0), 3)); return between(r, 3900, 8200); };
export const airportCity = (c: string) => [...AIRPORTS, ...INTL].find((a) => a.code === c)?.city ?? c;

export type BusTrip = { id: string; operator: string; type: string; from: string; to: string; dep: string; arr: string; hours: number; fare: number; seats: number; rating: number; amenities: string[] };
const OPERATORS = ['Mountain Express', 'Pokhara Swift', 'Lumbini Comfort Coach', 'Mahendra Highway Deluxe', 'Trishuli Travels'];
export function searchBuses(from: string, to: string): BusTrip[] {
  const r = rng(from.length * 97 + to.length * 13);
  return Array.from({ length: 7 }, (_, i) => {
    const dep = 360 + i * 95 + between(r, 0, 20);
    const hours = between(r, 6, 9);
    return {
      id: `bus${i}`, operator: OPERATORS[i % OPERATORS.length], type: pick(r, ['Tourist AC Sofa', 'Deluxe AC', 'Super Deluxe 2+1', 'Hiace AC']),
      from, to, dep: hm(dep), arr: hm(dep + hours * 60), hours, fare: between(r, 1200, 2600), seats: between(r, 2, 26), rating: Math.round((3.8 + r() * 1.1) * 10) / 10,
      amenities: ['Wi-Fi', 'Charging', 'Water', 'Blanket', 'Live tracking'].filter(() => r() > 0.35),
    };
  });
}

export type Hotel = { id: string; name: string; area: string; city: string; stars: number; rating: number; reviews: number; price: number; motif: Motif; perks: string[]; freeCancel: boolean };
export const HOTELS: Hotel[] = [
  { id: 'h1', name: 'Fishtail Lakeside Retreat', area: 'Lakeside', city: 'Pokhara', stars: 4, rating: 9.1, reviews: 842, price: 11800, motif: 'lake', perks: ['Lake view', 'Breakfast', 'Pool'], freeCancel: true },
  { id: 'h2', name: 'Thamel Courtyard House', area: 'Thamel', city: 'Kathmandu', stars: 3, rating: 8.7, reviews: 1290, price: 6400, motif: 'temple', perks: ['Heritage', 'Breakfast'], freeCancel: true },
  { id: 'h3', name: 'Sarangkot Sunrise Lodge', area: 'Sarangkot', city: 'Pokhara', stars: 3, rating: 8.9, reviews: 412, price: 7200, motif: 'peaks', perks: ['Mountain view', 'Terrace'], freeCancel: false },
  { id: 'h4', name: 'Patan Durbar Heritage Inn', area: 'Patan', city: 'Lalitpur', stars: 4, rating: 9.3, reviews: 655, price: 13900, motif: 'stupa', perks: ['Heritage', 'Spa', 'Breakfast'], freeCancel: true },
  { id: 'h5', name: 'Chitwan Riverside Jungle Camp', area: 'Sauraha', city: 'Chitwan', stars: 4, rating: 8.8, reviews: 530, price: 15400, motif: 'jungle', perks: ['Safari', 'All meals'], freeCancel: true },
  { id: 'h6', name: 'Nagarkot Cloud Terrace', area: 'Nagarkot', city: 'Bhaktapur', stars: 3, rating: 8.4, reviews: 318, price: 5600, motif: 'hills', perks: ['Sunrise view', 'Breakfast'], freeCancel: false },
];

export type Tour = { slug: string; title: string; region: string; days: number; level: 'Easy' | 'Moderate' | 'Challenging'; price: number; motif: Motif; rating: number; blurb: string };
export const TOURS: Tour[] = [
  { slug: 'annapurna-base-camp', title: 'Annapurna Base Camp Trek', region: 'Annapurna', days: 11, level: 'Challenging', price: 98500, motif: 'peaks', rating: 4.9, blurb: 'Rhododendron forests, Gurung villages and a dawn amphitheatre of 7,000 m peaks.' },
  { slug: 'kathmandu-heritage-day', title: 'Kathmandu Valley Heritage Day', region: 'Kathmandu', days: 1, level: 'Easy', price: 6900, motif: 'temple', rating: 4.8, blurb: 'Three Durbar Squares, Boudhanath at dusk, and a Newari lunch with a local guide.' },
  { slug: 'chitwan-wildlife', title: 'Chitwan Wildlife Weekend', region: 'Chitwan', days: 3, level: 'Easy', price: 28500, motif: 'jungle', rating: 4.7, blurb: 'Canoe the Rapti, jeep safari at first light, Tharu village evening.' },
  { slug: 'lumbini-pilgrimage', title: 'Lumbini Peace Pilgrimage', region: 'Lumbini', days: 2, level: 'Easy', price: 18900, motif: 'stupa', rating: 4.8, blurb: 'Maya Devi Temple, the monastic zone by bicycle, and the eternal flame.' },
  { slug: 'pokhara-paragliding', title: 'Sarangkot Tandem Paragliding', region: 'Pokhara', days: 1, level: 'Moderate', price: 9800, motif: 'lake', rating: 4.9, blurb: '30 minutes above Phewa Lake with the Annapurna range at eye level.' },
  { slug: 'ilam-tea-trail', title: 'Ilam Tea Garden Trail', region: 'Ilam', days: 4, level: 'Moderate', price: 34500, motif: 'hills', rating: 4.6, blurb: 'Rolling tea estates, Kanyam sunrises and a tasting with the growers.' },
];

export const DESTINATIONS: { slug: string; name: string; tag: string; motif: Motif; from: number; code: string }[] = [
  { slug: 'pokhara', name: 'Pokhara', tag: 'Lakes & the Annapurnas', motif: 'lake', from: 4120, code: 'PKR' },
  { slug: 'kathmandu', name: 'Kathmandu', tag: 'Living heritage', motif: 'temple', from: 4120, code: 'KTM' },
  { slug: 'lumbini', name: 'Lumbini', tag: 'Birthplace of the Buddha', motif: 'stupa', from: 5340, code: 'BWA' },
  { slug: 'chitwan', name: 'Chitwan', tag: 'Rhinos & riverbanks', motif: 'jungle', from: 3890, code: 'BHR' },
  { slug: 'ilam', name: 'Ilam', tag: 'Tea-covered hills', motif: 'hills', from: 6210, code: 'BDP' },
  { slug: 'everest', name: 'Everest Region', tag: 'Roof of the world', motif: 'peaks', from: 7850, code: 'TMI' },
];

export const ESIMS = [
  { id: 'np-5', country: 'Nepal', flag: '🇳🇵', data: '5 GB', days: 15, price: 1450, network: 'NTC · Ncell', fiveG: false },
  { id: 'np-10', country: 'Nepal', flag: '🇳🇵', data: '10 GB', days: 30, price: 2350, network: 'NTC · Ncell', fiveG: false },
  { id: 'in-3', country: 'India', flag: '🇮🇳', data: '3 GB', days: 7, price: 990, network: 'Jio · Airtel', fiveG: true },
  { id: 'ae-5', country: 'UAE', flag: '🇦🇪', data: '5 GB', days: 15, price: 2650, network: 'Etisalat', fiveG: true },
  { id: 'th-8', country: 'Thailand', flag: '🇹🇭', data: '8 GB', days: 15, price: 1890, network: 'AIS · dtac', fiveG: true },
  { id: 'as-20', country: 'Asia (13 countries)', flag: '🌏', data: '20 GB', days: 30, price: 5400, network: 'Multi-network', fiveG: true },
  { id: 'gl-10', country: 'Global (120+)', flag: '🌐', data: '10 GB', days: 30, price: 7900, network: 'Multi-network', fiveG: false },
];

export const RENTALS = [
  { id: 'r1', name: 'Toyota Hiace', kind: 'Van with driver', seats: 12, price: 14500, unit: 'day', motif: 'road' as Motif, features: ['AC', 'Driver', 'Fuel incl.'] },
  { id: 'r2', name: 'Mahindra Scorpio', kind: 'SUV with driver', seats: 6, price: 11800, unit: 'day', motif: 'hills' as Motif, features: ['4×4', 'Driver', 'Hill-rated'] },
  { id: 'r3', name: 'Hyundai i20', kind: 'Hatchback self-drive', seats: 4, price: 6200, unit: 'day', motif: 'city' as Motif, features: ['Automatic', 'Insurance'] },
  { id: 'r4', name: 'Royal Enfield Himalayan', kind: 'Motorbike self-drive', seats: 2, price: 3400, unit: 'day', motif: 'peaks' as Motif, features: ['Helmet ×2', 'Panniers'] },
];

export const INSURANCE = [
  { id: 'i1', name: 'Domestic Essentials', cover: 'NPR 5 lakh medical', price: 450, perks: ['Flight delay', 'Baggage loss'] },
  { id: 'i2', name: 'Trekker Plus', cover: 'NPR 25 lakh incl. heli rescue to 6,000 m', price: 3200, perks: ['Helicopter evacuation', 'Trip cancellation', 'Gear'], best: true },
  { id: 'i3', name: 'International Standard', cover: 'USD 50,000 medical', price: 2100, perks: ['Medical', 'Trip delay', 'Passport loss'] },
];

export type MyBooking = { ref: string; pnr?: string; product: string; title: string; sub: string; date: string; status: string; amount: number; pax: string[]; motif: Motif };
export const MY_BOOKINGS: MyBooking[] = [
  { ref: 'YHK7Q2XP', pnr: 'K7Q2XP', product: 'Flight', title: 'Kathmandu → Pokhara', sub: 'Buddha Air U4 601 · 07:45', date: dayIso(5), status: 'Ticketed', amount: 11920, pax: ['Aashma Shrestha', 'Rohan Shrestha'], motif: 'lake' },
  { ref: 'YHB8M3TD', product: 'Bus', title: 'Pokhara → Chitwan', sub: 'Mountain Express · Seat B4, B5', date: dayIso(9), status: 'Confirmed', amount: 3600, pax: ['Aashma Shrestha', 'Rohan Shrestha'], motif: 'jungle' },
  { ref: 'YHH2W9QA', product: 'Hotel', title: 'Chitwan Riverside Jungle Camp', sub: '2 nights · Deluxe cottage', date: dayIso(9), status: 'Confirmed', amount: 30800, pax: ['Aashma Shrestha'], motif: 'jungle' },
  { ref: 'YHE5N1RC', product: 'eSIM', title: 'Thailand 8 GB · 15 days', sub: 'Installed on iPhone 15', date: dayIso(-20), status: 'Active', amount: 1890, pax: ['Aashma Shrestha'], motif: 'beach' },
  { ref: 'YHF3P7LK', pnr: 'P7LK2D', product: 'Flight', title: 'Kathmandu → Bhairahawa', sub: 'Buddha Air U4 301 · cancelled by you', date: dayIso(-34), status: 'Refund processing', amount: 5340, pax: ['Aashma Shrestha'], motif: 'stupa' },
  { ref: 'YHT6D4VB', product: 'Tour', title: 'Kathmandu Valley Heritage Day', sub: 'Private guide · 2 adults', date: dayIso(-60), status: 'Completed', amount: 13800, pax: ['Aashma Shrestha', 'Rohan Shrestha'], motif: 'temple' },
];

export const NOTIFICATIONS = [
  { id: 1, title: 'Your Pokhara flight is ticketed', body: 'E-tickets for YHK7Q2XP are ready. Check-in opens 2 hours before departure.', when: '2 h ago', unread: true, kind: 'booking' },
  { id: 2, title: 'Refund approved: NPR 4,806', body: 'Your refund for YHF3P7LK is on its way to eSewa. Usually 3–5 working days.', when: 'Yesterday', unread: true, kind: 'refund' },
  { id: 3, title: 'Dashain fares are live', body: 'Up to 12% off domestic flights booked by Friday. Demo offer.', when: '3 days ago', unread: false, kind: 'offer' },
  { id: 4, title: 'Support replied to YHS-2041', body: '“We have confirmed seat B4 and B5 with the operator.”', when: '5 days ago', unread: false, kind: 'support' },
];

export const SAVED_TRAVELLERS = [
  { name: 'Aashma Shrestha', type: 'Adult', nationality: 'Nepali', doc: 'Citizenship ••••4821' },
  { name: 'Rohan Shrestha', type: 'Adult', nationality: 'Nepali', doc: 'Passport ••••7730' },
  { name: 'Mira Shrestha', type: 'Child (8)', nationality: 'Nepali', doc: '—' },
];

export const FAQS = [
  ['Can I cancel my domestic flight online?', 'Yes. Request cancellation from Manage booking; our team confirms the airline refund amount before anything is processed.'],
  ['When is my ticket issued?', 'Immediately after payment succeeds. You will see three confirmations: reservation, payment, and ticket issuance.'],
  ['Can I book infants online?', 'Not yet. The airline API does not accept infants, so contact support and we will add them for you.'],
  ['Which payment methods can I use?', 'eSewa, Khalti, Fonepay QR, cards and bank transfer, depending on your market.'],
  ['How does an eSIM work?', 'You receive a QR code by email and in your account. Scan it before you fly; the plan activates on arrival.'],
] as const;
