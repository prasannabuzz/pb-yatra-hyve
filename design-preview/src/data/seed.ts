/**
 * DEMO DATA. Everything in src/data is invented for the design preview: no row is read from or written to the
 * YatraHyve API, a supplier or a payment provider. Generators are seeded so every reload shows the same data.
 */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
export const pick = <T,>(r: () => number, a: readonly T[]) => a[Math.floor(r() * a.length)];
export const between = (r: () => number, lo: number, hi: number) => Math.round(lo + r() * (hi - lo));

export const NOW = new Date();
export const dayIso = (offset: number) => { const d = new Date(NOW); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };
export const dayLabel = (offset: number) => { const d = new Date(NOW); d.setDate(d.getDate() + offset); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
export const stamp = (minsAgo: number) => {
  const d = new Date(NOW.getTime() - minsAgo * 60000);
  if (minsAgo < 60) return `${minsAgo} min ago`;
  if (minsAgo < 60 * 24) return `${Math.round(minsAgo / 60)} h ago`;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};

export const AIRPORTS = [
  { code: 'KTM', city: 'Kathmandu', name: 'Tribhuvan International' },
  { code: 'PKR', city: 'Pokhara', name: 'Pokhara International' },
  { code: 'BWA', city: 'Bhairahawa', name: 'Gautam Buddha International' },
  { code: 'BIR', city: 'Biratnagar', name: 'Biratnagar' },
  { code: 'BDP', city: 'Bhadrapur', name: 'Chandragadhi' },
  { code: 'KEP', city: 'Nepalgunj', name: 'Nepalgunj' },
  { code: 'BHR', city: 'Bharatpur', name: 'Bharatpur' },
  { code: 'JKR', city: 'Janakpur', name: 'Janakpur' },
  { code: 'DHI', city: 'Dhangadhi', name: 'Dhangadhi' },
  { code: 'TMI', city: 'Tumlingtar', name: 'Tumlingtar' },
] as const;

export const INTL = [
  { code: 'DEL', city: 'New Delhi' }, { code: 'DXB', city: 'Dubai' }, { code: 'DOH', city: 'Doha' }, { code: 'BKK', city: 'Bangkok' },
  { code: 'KUL', city: 'Kuala Lumpur' }, { code: 'SIN', city: 'Singapore' }, { code: 'HKG', city: 'Hong Kong' }, { code: 'ICN', city: 'Seoul' },
] as const;

export const FIRST = ['Aarav', 'Sita', 'Bikash', 'Anjali', 'Rohan', 'Pratiksha', 'Suman', 'Nisha', 'Kiran', 'Aashma', 'Dipesh', 'Sunita', 'Prabin', 'Rachana', 'Ujjwal', 'Smriti', 'Bibek', 'Asmita', 'Nabin', 'Elena', 'James', 'Mei', 'Arjun', 'Sophie'];
export const LAST = ['Shrestha', 'Gurung', 'Thapa', 'Karki', 'Maharjan', 'Rai', 'Tamang', 'Adhikari', 'Basnet', 'Pradhan', 'Joshi', 'Sherpa', 'Bajracharya', 'Lama', 'Koirala', 'Müller', 'Carter', 'Chen', 'Sharma', 'Dubois'];
export const person = (r: () => number) => `${pick(r, FIRST)} ${pick(r, LAST)}`;
export const emailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.test`;
export const refCode = (r: () => number, prefix = 'YH') => prefix + Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(r() * 32)]).join('');

export const PRODUCTS = ['Flight', 'Intl flight', 'Bus', 'Hotel', 'eSIM', 'Tour', 'Rental', 'Insurance'] as const;
export type Product = (typeof PRODUCTS)[number];

/** A 30-day series with weekly rhythm and gentle growth. */
export function series(seed: number, n: number, base: number, amp = 0.25, growth = 0.012) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => Math.round(base * (1 + growth * i) * (1 + amp * Math.sin(i / 1.15) * 0.5 + (r() - 0.5) * amp)));
}
