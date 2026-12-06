/** DEMO DATA — CMS (YatraHyve Studio). */
import type { Motif } from '../ds/art';
import { stamp } from './seed';

export type EntryStatus = 'Draft' | 'In review' | 'Approved' | 'Scheduled' | 'Published' | 'Unpublished';
export type Entry = {
  id: string; type: string; title: string; slug: string; status: EntryStatus; author: string; reviewer?: string; updated: string; updatedMin: number;
  locales: string[]; motif: Motif; excerpt: string; scheduled?: string; seoScore: number; version: number;
};

export const TYPES: Record<string, { label: string; plural: string; urlBase: string }> = {
  page: { label: 'Page', plural: 'Static pages', urlBase: '/' },
  landing: { label: 'Landing page', plural: 'Landing pages', urlBase: '/l/' },
  article: { label: 'Article', plural: 'Guides & articles', urlBase: '/inspiration/' },
  destination: { label: 'Destination', plural: 'Destinations', urlBase: '/destinations/' },
  banner: { label: 'Banner', plural: 'Banners', urlBase: '' },
  offer: { label: 'Offer', plural: 'Offers & promotions', urlBase: '/offers/' },
};

const E = (id: string, type: string, title: string, status: EntryStatus, author: string, mins: number, motif: Motif, excerpt: string, extra: Partial<Entry> = {}): Entry => ({
  id, type, title, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''), status, author, updated: stamp(mins), updatedMin: mins, locales: ['EN', 'NE'], motif, excerpt, seoScore: 60 + ((id.charCodeAt(1) * 7) % 40), version: 1 + (mins % 9), ...extra,
});

export const ENTRIES: Entry[] = [
  E('a1', 'article', 'The first-timer’s guide to Pokhara', 'In review', 'Smriti Joshi', 42, 'lake', 'Lakeside mornings, Sarangkot sunrises and the best momo in town — everything for a first visit.', { reviewer: 'You' }),
  E('a2', 'article', 'Ten things to know before trekking to Annapurna Base Camp', 'Published', 'Ujjwal Lama', 1440 * 3, 'peaks', 'Permits, altitude, tea houses and what to pack, from guides who walk it every season.'),
  E('a3', 'article', 'A weekend in Chitwan: rhinos, rivers and Tharu culture', 'Draft', 'You', 18, 'jungle', 'How to plan two perfect days in the national park without a tour group.', { locales: ['EN'] }),
  E('a4', 'article', 'Lumbini in a day: a peaceful itinerary', 'Scheduled', 'Smriti Joshi', 200, 'stupa', 'Maya Devi Temple, the monastic zone and the eternal flame, at a gentle pace.', { scheduled: 'Fri 09:00' }),
  E('a5', 'article', 'Kathmandu’s best rooftop cafés with a view', 'Approved', 'Asmita Rai', 600, 'temple', 'Where to watch the valley light up, from Thamel to Patan.'),
  E('a6', 'article', 'Monsoon travel in Nepal: what actually works', 'Unpublished', 'Ujjwal Lama', 1440 * 40, 'hills', 'Rain shadows, leech socks and the treks that are best in July.'),
  E('d1', 'destination', 'Pokhara', 'Published', 'Asmita Rai', 1440 * 6, 'lake', 'Lakes, paragliding and the Annapurna range at your door.'),
  E('d2', 'destination', 'Lumbini', 'Published', 'Asmita Rai', 1440 * 9, 'stupa', 'Birthplace of the Buddha and a UNESCO World Heritage Site.'),
  E('d3', 'destination', 'Ilam', 'Draft', 'You', 300, 'hills', 'Tea gardens, misty ridges and the quiet east.', { locales: ['EN'] }),
  E('d4', 'destination', 'Everest Region', 'In review', 'Ujjwal Lama', 90, 'peaks', 'Lukla flights, Sherpa villages and the roof of the world.', { reviewer: 'You' }),
  E('p1', 'page', 'About YatraHyve', 'Published', 'Prasanna B.', 1440 * 30, 'city', 'Who we are and how we work.'),
  E('p2', 'page', 'Refund & cancellation policy', 'In review', 'Legal', 120, 'road', 'What you get back, when, and how.', { reviewer: 'Compliance' }),
  E('p3', 'page', 'Terms of service', 'Published', 'Legal', 1440 * 60, 'road', 'The terms that apply when you book with us.'),
  E('p4', 'page', 'Privacy policy', 'Published', 'Legal', 1440 * 22, 'road', 'What we collect, why, and your choices.'),
  E('l1', 'landing', 'Dashain domestic fares', 'Published', 'Smriti Joshi', 1440 * 2, 'temple', 'Festival campaign landing page with route cards and code DASHAIN12.'),
  E('l2', 'landing', 'Losar mountain flights', 'Draft', 'You', 60, 'peaks', 'Campaign for February with Lukla and Jomsom routes.'),
  E('b1', 'banner', 'Homepage hero · Dashain', 'Published', 'Smriti Joshi', 1440 * 2, 'temple', 'Hero banner, all markets, until Friday.'),
  E('b2', 'banner', 'eSIM band · first plan 20% off', 'Published', 'Asmita Rai', 1440 * 12, 'beach', 'Homepage band, Nepal + India.'),
  E('b3', 'banner', 'Homepage hero · New Year', 'Scheduled', 'Smriti Joshi', 400, 'city', 'Replaces Dashain hero on 25 Dec.', { scheduled: '25 Dec 00:00' }),
  E('o1', 'offer', 'Chitwan bus + 2 nights', 'Published', 'Smriti Joshi', 1440 * 4, 'jungle', 'Bundle offer card with code JUNGLE2K.'),
  E('o2', 'offer', 'Trekker Plus with any trek', 'Approved', 'Asmita Rai', 700, 'peaks', 'Insurance cross-sell for trekking bookings.'),
];

export const MEDIA: { id: string; name: string; motif: Motif; size: string; dims: string; alt: string; used: number; kind: 'Image' | 'Illustration' | 'Icon'; uploaded: string }[] = [
  { id: 'm1', name: 'phewa-dawn.jpg', motif: 'lake', size: '412 KB', dims: '2400×1600', alt: 'Boats on Phewa Lake at dawn with Machhapuchhre behind', used: 4, kind: 'Image', uploaded: '3 days ago' },
  { id: 'm2', name: 'annapurna-ridge.jpg', motif: 'peaks', size: '388 KB', dims: '2400×1600', alt: 'Annapurna range above a ridge of prayer flags', used: 6, kind: 'Image', uploaded: '1 week ago' },
  { id: 'm3', name: 'patan-durbar.jpg', motif: 'temple', size: '501 KB', dims: '2400×1600', alt: '', used: 2, kind: 'Image', uploaded: '2 weeks ago' },
  { id: 'm4', name: 'chitwan-river.jpg', motif: 'jungle', size: '364 KB', dims: '2400×1600', alt: 'Dugout canoe on the Rapti river', used: 3, kind: 'Image', uploaded: '2 weeks ago' },
  { id: 'm5', name: 'boudha-stupa.jpg', motif: 'stupa', size: '298 KB', dims: '2000×1333', alt: 'Boudhanath stupa with prayer flags', used: 2, kind: 'Image', uploaded: '3 weeks ago' },
  { id: 'm6', name: 'ilam-tea.jpg', motif: 'hills', size: '420 KB', dims: '2400×1600', alt: 'Tea terraces in Ilam in morning mist', used: 1, kind: 'Image', uploaded: '1 month ago' },
  { id: 'm7', name: 'city-night.svg', motif: 'city', size: '18 KB', dims: 'Vector', alt: 'Illustrated city skyline at night', used: 1, kind: 'Illustration', uploaded: '1 month ago' },
  { id: 'm8', name: 'beach-esim.svg', motif: 'beach', size: '22 KB', dims: 'Vector', alt: '', used: 2, kind: 'Illustration', uploaded: '1 month ago' },
  { id: 'm9', name: 'mustang-road.jpg', motif: 'road', size: '455 KB', dims: '2400×1600', alt: 'Dirt road through Upper Mustang', used: 0, kind: 'Image', uploaded: '2 months ago' },
  { id: 'm10', name: 'desert-dunes.jpg', motif: 'desert', size: '310 KB', dims: '2400×1600', alt: 'Dunes outside Dubai', used: 1, kind: 'Image', uploaded: '2 months ago' },
];

export const HOME_SECTIONS = [
  { id: 's1', kind: 'Hero', title: 'From the valley to the summit.', source: 'Banner · Homepage hero · Dashain', visible: true },
  { id: 's2', kind: 'Search widget', title: 'Flights, bus, hotels, tours, eSIM, rentals', source: 'Product settings', visible: true },
  { id: 's3', kind: 'Offers carousel', title: 'This week’s offers', source: '3 offers · auto by priority', visible: true },
  { id: 's4', kind: 'Destinations grid', title: 'Nepal, one flight away.', source: '6 destinations · manual order', visible: true },
  { id: 's5', kind: 'Popular routes', title: 'Fares worth watching.', source: 'Live fares · 6 routes', visible: true },
  { id: 's6', kind: 'Experiences rail', title: 'Treks, safaris & day trips.', source: 'Tours · featured', visible: true },
  { id: 's7', kind: 'Promises', title: 'Why YatraHyve', source: '3 features', visible: true },
  { id: 's8', kind: 'Promo band', title: 'Land connected.', source: 'Banner · eSIM band', visible: false },
];

export const NAV_TREE = [
  { id: 'n1', label: 'Flights', url: '/flights', depth: 0 }, { id: 'n2', label: 'Domestic', url: '/flights', depth: 1 }, { id: 'n3', label: 'International', url: '/flights?intl=1', depth: 1 },
  { id: 'n4', label: 'Bus', url: '/bus', depth: 0 }, { id: 'n5', label: 'Hotels', url: '/hotels', depth: 0 }, { id: 'n6', label: 'Tours', url: '/tours', depth: 0 },
  { id: 'n7', label: 'eSIM', url: '/esim', depth: 0 }, { id: 'n8', label: 'More', url: '#', depth: 0 }, { id: 'n9', label: 'Rentals', url: '/rentals', depth: 1 },
  { id: 'n10', label: 'Insurance', url: '/insurance', depth: 1 }, { id: 'n11', label: 'Offers', url: '/offers', depth: 1 }, { id: 'n12', label: 'Destinations', url: '/destinations', depth: 1 },
];

export const SEO_ROWS = [
  { url: '/', title: 'YatraHyve — Flights, buses, hotels & treks in Nepal', desc: 'Book domestic and international flights, bus seats, stays and experiences with every fee shown up front.', score: 96, issues: [] as string[] },
  { url: '/flights/kathmandu-pokhara', title: 'Kathmandu to Pokhara flights from NPR 4,120', desc: 'Compare Buddha Air flights between Kathmandu and Pokhara. Live fares, instant e-tickets.', score: 92, issues: [] },
  { url: '/destinations/pokhara', title: 'Pokhara travel guide', desc: '', score: 58, issues: ['Missing meta description', 'Title under 30 characters'] },
  { url: '/inspiration/annapurna-base-camp-tips', title: 'Ten things to know before trekking to Annapurna Base Camp | YatraHyve Inspiration Guides', desc: 'Permits, altitude, tea houses and what to pack.', score: 74, issues: ['Title over 60 characters'] },
  { url: '/offers/dashain', title: 'Dashain domestic fares — up to 12% off', desc: 'Festival fares on every Buddha Air route. Use code DASHAIN12.', score: 88, issues: ['1 image missing alt text'] },
  { url: '/esim', title: 'Travel eSIM for 190+ countries', desc: 'Buy a data plan before you fly and install it with a QR code.', score: 90, issues: [] },
  { url: '/refund-policy', title: 'Refund policy', desc: 'How refunds work.', score: 61, issues: ['Description under 70 characters', 'No internal links'] },
];

export const ACTIVITY = [
  { who: 'Smriti Joshi', what: 'submitted “The first-timer’s guide to Pokhara” for review', at: '42 min ago' },
  { who: 'Ujjwal Lama', what: 'requested review of “Everest Region”', at: '1 h ago' },
  { who: 'Asmita Rai', what: 'approved “Kathmandu’s best rooftop cafés”', at: '3 h ago' },
  { who: 'Smriti Joshi', what: 'scheduled “Homepage hero · New Year” for 25 Dec', at: '6 h ago' },
  { who: 'You', what: 'published “Dashain domestic fares”', at: '2 days ago' },
  { who: 'Legal', what: 'edited “Refund & cancellation policy” (v4)', at: '2 h ago' },
];

export const VERSIONS = [
  { v: 7, who: 'Smriti Joshi', at: '42 min ago', note: 'Tightened intro, added Sarangkot section' },
  { v: 6, who: 'Asmita Rai', at: 'Yesterday', note: 'Review comments addressed' },
  { v: 5, who: 'Smriti Joshi', at: '2 days ago', note: 'Hero image changed' },
  { v: 4, who: 'Smriti Joshi', at: '4 days ago', note: 'First complete draft' },
];

export const COMMENTS = [
  { who: 'Asmita Rai', at: 'Yesterday', body: 'Could we add a line about the best month for clear mountain views?' },
  { who: 'Smriti Joshi', at: '42 min ago', body: 'Added under “When to go”. Ready for another look.' },
];
