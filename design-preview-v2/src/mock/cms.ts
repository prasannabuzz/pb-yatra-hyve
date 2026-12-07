/**
 * Demo adapter for the CMS (apps/cms → /api/cms/admin). Mirrors the contract of apps/api/src/routes/cms.routes.ts:
 * the same paths, response shapes and workflow rules (submit → approve → publish/schedule, reject needs a note,
 * coupons are approved before publishing, singletons can't be unpublished). Content is seeded from the same launch
 * content production seeds on first boot (LAUNCH_CONTENT), plus work in progress so every workflow state shows.
 * Publishing changes only this tab's demo state; the customer site is never touched.
 */
import { CMS_AREAS, CMS_CAPABILITIES, CMS_ROLES, CMS_SINGLETONS, CMS_TYPE_AREA, DEFAULT_COUPON_LIMITS, DEFAULT_ROLES, DEFAULT_SEO_SETTINGS, DEFAULT_SITE_SETTINGS, LAUNCH_CONTENT, type CmsRole, type CmsRolePolicy, type CmsStatus, type CmsType } from '@yatrahyve/shared';
import { MockError, registerAdapter, type Route } from './transport';
import { D, demoStore, H, iso, sceneSvg, uid } from './store';

type Entry = {
  id: string; type: CmsType; slug: string | null; title: string; status: CmsStatus; data: any; publishedData: any; publishedTitle: string | null; publishedSlug: string | null;
  translations: Record<string, any>; publishedTranslations: Record<string, any> | null; publishedAt: string | null; scheduledAt: string | null; startsAt: string | null; endsAt: string | null;
  displayOrder: number; isActive: boolean; reviewNote: string | null; assignedTo: string | null; createdBy: string | null; updatedBy: string | null; version: number; createdAt: string; updatedAt: string; deleted?: boolean;
};
type Version = { id: string; entryId: string; version: number; action: string; status: string; title: string; slug: string | null; data: any; translations: any; note: string | null; actorId: string | null; createdAt: string };
type Media = { id: string; url: string; srcset: string; width: number; height: number; alt: string; originalName: string; mimeType: string; size: number; folder: string; variants: { width: number; key: string; size: number }[]; createdAt: string; updatedAt: string; deleted?: boolean };
type User = { id: string; email: string; fullName: string; isActive: boolean; lastLoginAt: string | null; createdAt: string; lockedUntil: string | null; mustChangePassword: boolean; role: CmsRole; cmsOnly: boolean };
type Activity = { id: string; action: string; actorType: string; actorId: string | null; actorName: string | null; entityType: string | null; entityId: string | null; metadata: Record<string, unknown>; createdAt: string };

const policyFor = (role: CmsRole): CmsRolePolicy => {
  const perms = new Set<string>(DEFAULT_ROLES.find((r) => r.code === role)?.permissions ?? []);
  return { areas: CMS_AREAS.filter((a) => perms.has(`cms.area.${a}`)), capabilities: CMS_CAPABILITIES.filter((c) => perms.has(`cms.${c}`)), ownOnly: !perms.has('cms.content.edit_any') };
};

const ME = uid(0xc5, 1);
const USERS_SEED: User[] = [
  { id: ME, email: 'smriti.joshi@yatrahyve.test', fullName: 'Smriti Joshi', isActive: true, lastLoginAt: iso(0), createdAt: iso(220 * D), lockedUntil: null, mustChangePassword: false, role: 'CMS_ADMIN', cmsOnly: true },
  { id: uid(0xc5, 2), email: 'ujjwal.lama@yatrahyve.test', fullName: 'Ujjwal Lama', isActive: true, lastLoginAt: iso(3 * H), createdAt: iso(180 * D), lockedUntil: null, mustChangePassword: false, role: 'CONTENT_MANAGER', cmsOnly: true },
  { id: uid(0xc5, 3), email: 'anisha.shrestha@yatrahyve.test', fullName: 'Anisha Shrestha', isActive: true, lastLoginAt: iso(26 * H), createdAt: iso(140 * D), lockedUntil: null, mustChangePassword: false, role: 'CONTENT_EDITOR', cmsOnly: true },
  { id: uid(0xc5, 4), email: 'rohan.karki@yatrahyve.test', fullName: 'Rohan Karki', isActive: true, lastLoginAt: iso(2 * D), createdAt: iso(120 * D), lockedUntil: null, mustChangePassword: false, role: 'MARKETING_MANAGER', cmsOnly: true },
  { id: uid(0xc5, 5), email: 'pooja.thapa@yatrahyve.test', fullName: 'Pooja Thapa', isActive: true, lastLoginAt: iso(6 * D), createdAt: iso(90 * D), lockedUntil: null, mustChangePassword: false, role: 'SEO_MANAGER', cmsOnly: true },
  { id: uid(0xc5, 6), email: 'bikash.rai@yatrahyve.test', fullName: 'Bikash Rai', isActive: false, lastLoginAt: iso(70 * D), createdAt: iso(200 * D), lockedUntil: null, mustChangePassword: false, role: 'CONTENT_EDITOR', cmsOnly: true },
];

const MEDIA_SEED: [string, string, string, string, string][] = [
  ['phewa-lake-dawn.jpg', 'destinations', 'Boats on Phewa Lake at dawn with Machhapuchhre behind', '#0B5D5B', '#6DBDB6'],
  ['annapurna-range.jpg', 'destinations', 'The Annapurna range above a ridge of prayer flags', '#1D3F85', '#A9C1F1'],
  ['lumbini-maya-devi.jpg', 'destinations', 'Maya Devi Temple in the Lumbini garden', '#9A5F05', '#FAD98F'],
  ['chitwan-rhino.jpg', 'destinations', 'A one-horned rhino in the grasslands of Chitwan', '#23573A', '#7CC49A'],
  ['dashain-banner.jpg', 'banners', 'Kites over Kathmandu for Dashain', '#B8202E', '#F7A1A8'],
  ['tihar-lights.jpg', 'banners', '', '#5B3A8F', '#C9B4F1'],
  ['mountain-flight.jpg', 'articles', 'Wing view of the Himalaya on a mountain flight', '#1D5E85', '#B4DDF1'],
  ['ilam-tea-garden.jpg', 'articles', 'Tea terraces in Ilam in morning mist', '#2F6B3A', '#A8D5A2'],
  ['yatrahyve-logo.svg', 'logos', 'YatraHyve logo', '#0B5D5B', '#3AA29A'],
  ['bus-prithvi-highway.jpg', 'general', '', '#46525F', '#CBD3DC'],
];

function seed() {
  const entries: Entry[] = [];
  const versions: Version[] = [];
  let n = 0;
  const add = (type: CmsType, title: string, slug: string | null, data: any, opts: Partial<Entry> = {}) => {
    n += 1;
    const created = iso((40 - Math.min(n, 39)) * D);
    const status = opts.status ?? 'PUBLISHED';
    const live = status === 'PUBLISHED';
    const e: Entry = {
      id: uid(0xce, n), type, slug, title, status, data, publishedData: live ? data : null, publishedTitle: live ? title : null, publishedSlug: live ? slug : null, translations: {}, publishedTranslations: live ? {} : null,
      publishedAt: live ? iso((30 - (n % 25)) * D) : null, scheduledAt: null, startsAt: null, endsAt: null, displayOrder: n, isActive: true, reviewNote: null, assignedTo: null,
      createdBy: USERS_SEED[n % 4].id, updatedBy: USERS_SEED[(n + 1) % 4].id, version: live ? 3 : 1, createdAt: created, updatedAt: iso((n % 9) * 5 * H + 20 * 60_000), ...opts,
    };
    entries.push(e);
    versions.push({ id: uid(0xcf, versions.length + 1), entryId: e.id, version: 1, action: 'CREATE', status: 'DRAFT', title, slug, data, translations: {}, note: null, actorId: e.createdBy, createdAt: created });
    if (live) versions.push({ id: uid(0xcf, versions.length + 1), entryId: e.id, version: 3, action: 'PUBLISH', status: 'PUBLISHED', title, slug, data, translations: {}, note: null, actorId: ME, createdAt: e.publishedAt! });
    return e;
  };
  for (const s of LAUNCH_CONTENT) add(s.type, s.title, s.slug ?? null, structuredClone(s.data), { status: s.publish === false ? 'DRAFT' : 'PUBLISHED', displayOrder: s.order ?? 0 });

  // Work in progress, so the dashboard, review queue and schedule have something in each state.
  const article = (title: string, slug: string, excerpt: string, status: CmsStatus, extra: Partial<Entry> = {}) =>
    add('article', title, slug, { excerpt, body: `<p>${excerpt}</p><h2>Before you go</h2><p>Check the weather the evening before you fly: mountain airports close early when cloud comes in, and morning flights are the most reliable.</p>`, category: 'Travel Tips', format: 'ARTICLE', imageId: null, author: 'YatraHyve team', readMinutes: 4, tags: ['monsoon', 'domestic'], seo: { title: '', description: '', canonicalUrl: '', ogTitle: '', ogDescription: '', ogImageId: null, robotsIndex: true, robotsFollow: true } }, { status, ...extra });
  article('Flying in Nepal during the monsoon', 'flying-in-nepal-during-the-monsoon', 'What changes between June and September, and how to plan around delays.', 'IN_REVIEW', { reviewNote: 'Ready for a second pair of eyes.', assignedTo: uid(0xc5, 2), createdBy: uid(0xc5, 3) });
  article('A first-timer’s guide to Pokhara', 'first-timers-guide-to-pokhara', 'Lakeside mornings, Sarangkot sunrises and where to eat.', 'DRAFT', { createdBy: uid(0xc5, 3), assignedTo: uid(0xc5, 3) });
  article('Mountain flights from Kathmandu: what to expect', 'mountain-flights-from-kathmandu', 'An hour along the Himalaya, Everest included, and how to choose a seat.', 'APPROVED', { createdBy: uid(0xc5, 2) });
  article('Ten things to pack for Annapurna Base Camp', 'ten-things-to-pack-for-abc', 'Layers, permits, water purification and the things people forget.', 'SCHEDULED', { scheduledAt: iso(-2 * D) });
  article('Old travel advisory (2025)', 'old-travel-advisory-2025', 'Superseded advisory kept for the record.', 'ARCHIVED');

  add('banner', 'Dashain flights home', null, { description: 'Book early for Dashain: seats to Bhadrapur, Biratnagar and Nepalgunj go first.', desktopImageId: uid(0xcd, 5), mobileImageId: null, ctaLabel: 'Search flights', ctaHref: '/flights', theme: 'dark' }, { startsAt: iso(5 * D), endsAt: iso(-20 * D) });
  add('banner', 'Fly to Pokhara this weekend', null, { description: 'Twenty-five minutes from Kathmandu to the lakes.', desktopImageId: uid(0xcd, 1), mobileImageId: null, ctaLabel: 'See fares', ctaHref: '/flights?to=PKR', theme: 'light' });
  add('banner', 'Tihar lights', null, { description: 'Coming soon for the festival of lights.', desktopImageId: uid(0xcd, 6), ctaLabel: 'Plan your trip', ctaHref: '/flights', theme: 'dark' }, { status: 'DRAFT', assignedTo: uid(0xc5, 4), createdBy: uid(0xc5, 4) });
  add('promotion', 'Free date change on Buddha Air', null, { description: 'Change your travel date once, free, on Buddha Air bookings made this month.', placement: 'HOME_STRIP', priority: 2, ctaLabel: 'Learn more', ctaHref: '/offers', couponCode: null, pricingClaimConfirmed: true }, { startsAt: iso(3 * D), endsAt: iso(-25 * D) });
  add('promotion', 'Dashain: NPR 500 off with DASHAIN500', null, { description: 'Use DASHAIN500 at checkout on any domestic flight over NPR 5,000.', placement: 'SITE_BANNER', priority: 1, ctaLabel: 'Book now', ctaHref: '/flights', couponCode: 'DASHAIN500' }, { status: 'SCHEDULED', scheduledAt: iso(-4 * D), startsAt: iso(-4 * D), endsAt: iso(-30 * D) });
  add('coupon', 'Dashain NPR 500 off', null, { code: 'DASHAIN500', description: 'NPR 500 off domestic flights over NPR 5,000.', calc: 'FIXED', value: 500, maxDiscount: null, minSpend: 5000, products: ['FLIGHT'], supplierCodes: null, origin: null, destination: null, audience: 'ALL', validFrom: iso(-4 * D), validTo: iso(-30 * D), maxUses: 2000, maxUsesPerCustomer: 1, budget: 100000, showOnOffersPage: true }, { status: 'APPROVED', createdBy: uid(0xc5, 4) });
  add('coupon', 'First flight 10%', null, { code: 'FIRSTFLY10', description: '10% off your first booking, up to NPR 1,000.', calc: 'PERCENT', value: 10, maxDiscount: 1000, minSpend: null, products: ['FLIGHT', 'BUS'], supplierCodes: null, origin: null, destination: null, audience: 'NEW_CUSTOMERS', validFrom: null, validTo: null, maxUses: null, maxUsesPerCustomer: 1, budget: 80000, showOnOffersPage: true });
  add('campaign', 'Dashain fares are open', null, { subject: 'Dashain fares are open — book your flight home', body: 'Namaste!\n\nSeats for Dashain are filling up. Book now and use DASHAIN500 for NPR 500 off.\n\nSafe travels,\nYatraHyve', ctaLabel: 'Search flights', ctaUrl: 'https://yatrahyve.test/flights', audience: 'ALL' }, { status: 'DRAFT', createdBy: uid(0xc5, 4), assignedTo: uid(0xc5, 4) });
  add('tour', 'Annapurna Base Camp Trek', 'annapurna-base-camp-trek', { packageCode: 'ABC-11D', description: 'Eleven days from Pokhara to the foot of Annapurna I.', body: '<p>Walk through rhododendron forest and Gurung villages to a sanctuary ringed by peaks.</p>', highlights: ['Sunrise at Annapurna Base Camp', 'Hot springs at Jhinu Danda', 'Gurung villages of Ghandruk'], imageId: uid(0xcd, 2), gallery: [], featured: true, popularity: 92 });
  add('tour', 'Chitwan Jungle Safari', 'chitwan-jungle-safari', { packageCode: 'CHT-3D', description: 'Three days of jeep safari, canoeing and birdwatching in Chitwan.', highlights: ['Jeep safari', 'Canoe on the Rapti', 'Tharu cultural evening'], imageId: uid(0xcd, 4), gallery: [], featured: false, popularity: 71 }, { status: 'IN_REVIEW', createdBy: uid(0xc5, 3) });
  add('hero', 'Dashain hero (draft)', null, { eyebrow: 'Dashain 2026', heading: 'Home for Dashain,', highlight: 'on the first flight out.', subheading: 'Live fares on every domestic airline.', backgroundImageId: uid(0xcd, 5), ctaLabel: 'Search flights', ctaHref: '/flights', showPopularRoutes: true, busSearch: true, defaultProduct: 'flight' }, { status: 'DRAFT', createdBy: uid(0xc5, 2) });

  const media: Media[] = MEDIA_SEED.map(([name, folder, alt, a, b], i) => {
    const url = sceneSvg(name.replace(/\.\w+$/, '').replace(/-/g, ' '), a, b);
    return { id: uid(0xcd, i + 1), url, srcset: '', width: 1600, height: 1000, alt, originalName: name, mimeType: name.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg', size: 180_000 + i * 37_311, folder, variants: [480, 960, 1600].map((w) => ({ width: w, key: `${name}-${w}`, size: Math.round((w / 1600) * 180_000) })), createdAt: iso((i + 1) * 3 * D), updatedAt: iso((i + 1) * 2 * D) };
  });

  const actions = ['entry.publish', 'entry.submit', 'entry.update', 'media.upload', 'entry.approve', 'entry.schedule', 'entry.reject', 'seo.settings.update', 'user.update', 'entry.create'];
  const activity: Activity[] = Array.from({ length: 48 }, (_, i) => {
    const e = entries[(i * 7) % entries.length];
    const u = USERS_SEED[i % 5];
    const action = actions[i % actions.length];
    return { id: uid(0xca, i + 1), action, actorType: 'STAFF', actorId: u.id, actorName: u.fullName, entityType: action.startsWith('media') ? 'cms_media' : 'cms_entry', entityId: action.startsWith('media') ? media[i % media.length].id : e.id, metadata: { actorName: u.fullName, contentType: e.type, title: e.title }, createdAt: iso(i * 5 * H + 11 * 60_000) };
  });

  const suppressions = [
    ['ramesh.k@example.com', 'UNSUBSCRIBED', null], ['bounce.test@example.com', 'BOUNCED', 'Mailbox does not exist'], ['complaint@example.com', 'COMPLAINT', 'Marked as spam'],
    ['sita.m@example.com', 'MANUAL', 'Asked by phone not to receive offers'], ['old.address@example.com', 'BOUNCED', null],
  ].map(([email, reason, note], i) => ({ email: email!, reason: reason!, note, createdAt: iso((i + 1) * 4 * D), createdByName: reason === 'MANUAL' ? 'Rohan Karki' : null }));

  return {
    entries, versions, media, activity, suppressions, users: USERS_SEED,
    settings: { ...DEFAULT_SITE_SETTINGS, customerSiteUrl: 'https://yatrahyve.test' },
    seoSettings: { ...DEFAULT_SEO_SETTINGS, twitterSite: '@yatrahyve' },
    matrix: Object.fromEntries(CMS_ROLES.map((r) => [r, policyFor(r)])) as Record<CmsRole, CmsRolePolicy>,
    seq: 1000,
  };
}

const store = demoStore('cms', seed);
const S = () => store.get();
const next = () => ++S().seq;
const now = () => new Date().toISOString();
const userName = (id: string | null) => (id ? S().users.find((u) => u.id === id)?.fullName ?? null : null);

function liveState(e: Entry) {
  if (e.status === 'SCHEDULED') return 'scheduled';
  if (!e.publishedData) return 'not_live';
  if (!e.isActive) return 'inactive';
  const t = Date.now();
  if (e.startsAt && Date.parse(e.startsAt) > t) return 'upcoming';
  if (e.endsAt && Date.parse(e.endsAt) < t) return 'expired';
  return 'live';
}
const out = (e: Entry) => {
  const { deleted: _d, ...rest } = e;
  return { ...rest, assignedToName: userName(e.assignedTo), createdByName: userName(e.createdBy), updatedByName: userName(e.updatedBy), liveState: liveState(e), hasUnpublishedChanges: !!e.publishedData && (JSON.stringify(e.publishedData) !== JSON.stringify(e.data) || e.publishedTitle !== e.title), canEdit: true };
};
const entry = (id: string) => {
  const e = S().entries.find((x) => x.id === id && !x.deleted);
  if (!e) throw new MockError(404, 'NOT_FOUND', 'Content not found');
  return e;
};
const live = () => S().entries.filter((e) => !e.deleted);

function log(action: string, e: { id: string; type?: string; title?: string } | null, meta: Record<string, unknown> = {}) {
  S().activity.unshift({ id: uid(0xca, next()), action, actorType: 'STAFF', actorId: ME, actorName: 'Smriti Joshi', entityType: e ? (action.startsWith('media') ? 'cms_media' : 'cms_entry') : null, entityId: e?.id ?? null, metadata: { actorName: 'Smriti Joshi', ...(e?.type ? { contentType: e.type, title: e.title } : {}), ...meta }, createdAt: now() });
}
function version(e: Entry, action: string, note: string | null = null) {
  S().versions.unshift({ id: uid(0xcf, next()), entryId: e.id, version: e.version, action, status: e.status, title: e.title, slug: e.slug, data: structuredClone(e.data), translations: structuredClone(e.translations), note, actorId: ME, createdAt: now() });
}
const touch = (e: Entry) => {
  e.version += 1;
  e.updatedAt = now();
  e.updatedBy = ME;
};
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').slice(0, 80);
const mediaOut = (m: Media) => {
  const { deleted: _d, ...rest } = m;
  const usage = live().filter((e) => JSON.stringify(e.data).includes(m.id)).length;
  return { ...rest, usage };
};

function transition(e: Entry, action: string, body: { note?: string; scheduledAt?: string }) {
  const st = e.status;
  const note = body.note?.trim() || null;
  switch (action) {
    case 'submit':
      if (st !== 'DRAFT') throw new MockError(409, 'INVALID_STATE_TRANSITION', 'Only drafts can be submitted for review');
      e.status = 'IN_REVIEW';
      e.reviewNote = note;
      break;
    case 'approve':
      if (st !== 'IN_REVIEW') throw new MockError(409, 'INVALID_STATE_TRANSITION', 'Only content in review can be approved');
      e.status = 'APPROVED';
      e.reviewNote = note;
      break;
    case 'reject':
      if (st !== 'IN_REVIEW' && st !== 'APPROVED') throw new MockError(409, 'INVALID_STATE_TRANSITION', 'Only content in review or approved can be sent back');
      if (!note) throw new MockError(400, 'VALIDATION_ERROR', 'Tell the author what to change');
      e.status = 'DRAFT';
      e.reviewNote = note;
      break;
    case 'publish':
    case 'schedule': {
      if (st === 'PUBLISHED' && !out(e).hasUnpublishedChanges) throw new MockError(409, 'INVALID_STATE_TRANSITION', 'Already published');
      if (st === 'ARCHIVED') throw new MockError(409, 'INVALID_STATE_TRANSITION', 'Restore archived content to a draft first');
      if (S().settings.requireApproval && st !== 'APPROVED' && st !== 'PUBLISHED' && st !== 'SCHEDULED' && (e.type === 'coupon' || e.type === 'campaign'))
        throw new MockError(403, 'FORBIDDEN', e.type === 'coupon' ? 'A coupon must be approved before it is published' : 'This content must be approved before it is published');
      if (e.type === 'coupon' && action === 'schedule') throw new MockError(400, 'VALIDATION_ERROR', 'Coupons go live when published. To start one later, set its "valid from" date.');
      if (action === 'schedule') {
        const at = body.scheduledAt ? Date.parse(body.scheduledAt) : NaN;
        if (Number.isNaN(at)) throw new MockError(400, 'VALIDATION_ERROR', 'Choose a publication date and time');
        if (at < Date.now() + 60_000) throw new MockError(400, 'VALIDATION_ERROR', 'Schedule at least one minute in the future (or publish now)');
        e.status = 'SCHEDULED';
        e.scheduledAt = new Date(at).toISOString();
      } else {
        Object.assign(e, { status: 'PUBLISHED', publishedData: structuredClone(e.data), publishedTitle: e.title, publishedSlug: e.slug, publishedTranslations: structuredClone(e.translations), publishedAt: now(), scheduledAt: null, reviewNote: null });
      }
      break;
    }
    case 'unpublish':
      if (!e.publishedData && st !== 'SCHEDULED') throw new MockError(409, 'INVALID_STATE_TRANSITION', 'This content is not live');
      if (CMS_SINGLETONS.includes(e.type)) throw new MockError(409, 'INVALID_STATE_TRANSITION', 'The homepage layout, navigation and footer are always live — edit and republish instead');
      Object.assign(e, { status: st === 'SCHEDULED' ? 'APPROVED' : 'DRAFT', publishedData: null, publishedTitle: null, publishedSlug: null, publishedTranslations: null, publishedAt: null, scheduledAt: null });
      break;
    case 'archive':
      if (CMS_SINGLETONS.includes(e.type)) throw new MockError(409, 'INVALID_STATE_TRANSITION', 'This item cannot be archived');
      Object.assign(e, { status: 'ARCHIVED', publishedData: null, publishedTitle: null, publishedSlug: null, publishedTranslations: null, publishedAt: null, scheduledAt: null });
      break;
    default:
      throw new MockError(400, 'VALIDATION_ERROR', 'Unknown action');
  }
  touch(e);
  version(e, action.toUpperCase(), note);
  log(`entry.${action}`, e, { from: st, to: e.status });
}

const me = () => {
  const u = S().users.find((x) => x.id === ME)!;
  return { id: u.id, email: u.email, fullName: u.fullName, role: 'CMS_ADMIN', roles: [{ code: 'CMS_ADMIN', name: 'CMS Administrator' }], isCmsAdmin: true, policy: S().matrix.CMS_ADMIN, mustChangePassword: false };
};

const SEO_TYPES = ['page', 'article', 'destination', 'homepage'];
function seoPath(e: Entry) {
  if (e.type === 'homepage') return '/';
  if (!e.slug) return null;
  if (e.type === 'page') return `/p/${e.slug}`;
  if (e.type === 'destination') return `/destinations/${e.slug}`;
  return `/${e.data?.format === 'BLOG' ? 'blog' : 'inspiration'}/${e.slug}`;
}

const AIRPORTS = [['KTM', 'Tribhuvan International Airport', 'Kathmandu'], ['PKR', 'Pokhara International Airport', 'Pokhara'], ['BWA', 'Gautam Buddha International Airport', 'Bhairahawa'], ['BIR', 'Biratnagar Airport', 'Biratnagar'], ['BHR', 'Bharatpur Airport', 'Bharatpur'], ['KEP', 'Nepalgunj Airport', 'Nepalgunj'], ['BDP', 'Bhadrapur Airport', 'Bhadrapur'], ['DHI', 'Dhangadhi Airport', 'Dhangadhi'], ['JKR', 'Janakpur Airport', 'Janakpur'], ['TMI', 'Tumlingtar Airport', 'Tumlingtar'], ['SIF', 'Simara Airport', 'Simara'], ['LUA', 'Tenzing-Hillary Airport', 'Lukla']].map(([code, name, city]) => ({ code: code!, name: name!, city: city!, country: 'Nepal' }));
const BUS_CITIES = [['KTM', 'Kathmandu'], ['PKR', 'Pokhara'], ['CHT', 'Chitwan (Sauraha)'], ['LUM', 'Lumbini'], ['BRT', 'Butwal'], ['JNK', 'Janakpur'], ['BIR', 'Biratnagar'], ['NPJ', 'Nepalgunj']].map(([code, name]) => ({ code: code!, name: name! }));

const routes: Route[] = [
  ['POST', /^\/auth\/login$/, ({ body }) => {
    if (!body.email || !body.password) throw new MockError(400, 'VALIDATION_ERROR', 'Enter your email and password');
    return { user: me() };
  }],
  ['POST', /^\/auth\/logout$/, () => ({ ok: true })],
  ['GET', /^\/auth\/me$/, () => ({ user: me() })],
  ['POST', /^\/auth\/password$/, ({ body }) => {
    if (String(body.newPassword ?? '').length < 12) throw new MockError(400, 'VALIDATION_ERROR', 'Use at least 12 characters');
    return { ok: true };
  }],

  ['GET', /^\/dashboard$/, () => {
    const rows = live();
    const count = (t: CmsType, ...s: string[]) => rows.filter((e) => e.type === t && s.includes(e.status)).length;
    const liveOf = (t: CmsType) => rows.filter((e) => e.type === t && liveState(e) === 'live').length;
    const byStatus = Object.fromEntries(['DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED'].map((s) => [s, rows.filter((e) => e.status === s).length]));
    return {
      totals: { publishedPages: rows.filter((e) => e.type === 'page' && e.publishedData).length, draftPages: count('page', 'DRAFT', 'IN_REVIEW', 'APPROVED'), activeBanners: liveOf('banner'), publishedDestinations: liveOf('destination'), activePromotions: liveOf('promotion'), publishedArticles: liveOf('article'), inReview: byStatus.IN_REVIEW, scheduled: byStatus.SCHEDULED, media: S().media.filter((m) => !m.deleted).length },
      byStatus,
      recent: [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8).map(out),
      awaitingReview: rows.filter((e) => e.status === 'IN_REVIEW' || e.status === 'APPROVED').slice(0, 8).map(out),
      scheduled: rows.filter((e) => e.status === 'SCHEDULED' || (e.publishedData && e.startsAt && Date.parse(e.startsAt) > Date.now())).map((e) => ({ ...out(e), at: e.status === 'SCHEDULED' ? e.scheduledAt : e.startsAt, kind: e.status === 'SCHEDULED' ? 'publish' : 'starts' })).sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(0, 10),
      activity: S().activity.slice(0, 12),
    };
  }],

  ['GET', /^\/entries$/, ({ query }) => {
    const type = query.get('type');
    const status = query.get('status');
    const q = query.get('q')?.toLowerCase();
    let rows = live();
    if (type) rows = rows.filter((e) => e.type === type);
    if (status) rows = rows.filter((e) => status.split(',').includes(e.status));
    if (q) rows = rows.filter((e) => `${e.title} ${e.slug ?? ''}`.toLowerCase().includes(q));
    if (query.get('mine')) rows = rows.filter((e) => e.createdBy === ME || e.assignedTo === ME);
    return { entries: rows.sort((a, b) => a.displayOrder - b.displayOrder || b.updatedAt.localeCompare(a.updatedAt)).map(out) };
  }],
  ['POST', /^\/entries$/, ({ body }) => {
    if (!body.type) throw new MockError(400, 'VALIDATION_ERROR', 'Choose a content type');
    if (!String(body.title ?? '').trim()) throw new MockError(400, 'VALIDATION_ERROR', 'Enter a title');
    const id = uid(0xce, next());
    const slug = ['article', 'page', 'destination', 'tour'].includes(body.type) ? body.slug || slugify(body.title) : null;
    const e: Entry = { id, type: body.type, slug, title: body.title.trim(), status: 'DRAFT', data: body.data ?? {}, publishedData: null, publishedTitle: null, publishedSlug: null, translations: {}, publishedTranslations: null, publishedAt: null, scheduledAt: null, startsAt: body.startsAt ?? null, endsAt: body.endsAt ?? null, displayOrder: live().length + 1, isActive: true, reviewNote: null, assignedTo: null, createdBy: ME, updatedBy: ME, version: 1, createdAt: now(), updatedAt: now() };
    S().entries.push(e);
    version(e, 'CREATE');
    log('entry.create', e);
    return { entry: out(e) };
  }],
  ['POST', /^\/entries\/reorder$/, ({ body }) => {
    (body.ids as string[]).forEach((id, i) => {
      const e = S().entries.find((x) => x.id === id);
      if (e) e.displayOrder = i + 1;
    });
    log('entry.reorder', null, { contentType: body.type });
    return { ok: true };
  }],
  ['GET', /^\/singletons\/(\w+)$/, (_r, m) => {
    const e = live().find((x) => x.type === m[1]);
    if (!e) throw new MockError(404, 'NOT_FOUND', 'Not set up yet');
    return { entry: out(e) };
  }],
  ['GET', /^\/entries\/([\w-]+)$/, (_r, m) => ({ entry: out(entry(m[1])) })],
  ['PATCH', /^\/entries\/([\w-]+)$/, ({ body }, m) => {
    const e = entry(m[1]);
    if (body.version != null && body.version !== e.version) throw new MockError(409, 'CONFLICT', 'This content changed while you were working. Reload and try again.');
    for (const k of ['title', 'slug', 'data', 'translations', 'startsAt', 'endsAt', 'isActive', 'displayOrder', 'assignedTo'] as const) if (body[k] !== undefined) (e as any)[k] = body[k];
    if (e.status === 'APPROVED' || e.status === 'IN_REVIEW') e.status = 'DRAFT';
    touch(e);
    version(e, 'SAVE');
    log('entry.update', e);
    return { entry: out(e) };
  }],
  ['DELETE', /^\/entries\/([\w-]+)$/, (_r, m) => {
    const e = entry(m[1]);
    e.deleted = true;
    log('entry.delete', e);
    return { ok: true };
  }],
  ['GET', /^\/entries\/([\w-]+)\/versions$/, (_r, m) => ({ versions: S().versions.filter((v) => v.entryId === m[1]).map((v) => ({ ...v, actorName: v.actorId ? userName(v.actorId) : 'System' })) })],
  ['POST', /^\/entries\/([\w-]+)\/restore$/, ({ body }, m) => {
    const e = entry(m[1]);
    if (body.versionId) {
      const v = S().versions.find((x) => x.id === body.versionId && x.entryId === e.id);
      if (!v) throw new MockError(404, 'NOT_FOUND', 'Version not found');
      Object.assign(e, { title: v.title, slug: v.slug, data: structuredClone(v.data), translations: structuredClone(v.translations ?? {}) });
      if (e.status !== 'PUBLISHED') e.status = 'DRAFT';
    } else {
      if (e.status !== 'ARCHIVED') throw new MockError(409, 'INVALID_STATE_TRANSITION', 'Only archived content can be restored');
      e.status = 'DRAFT';
    }
    touch(e);
    version(e, 'RESTORE');
    log('entry.restore', e);
    return { entry: out(e) };
  }],
  ['GET', /^\/entries\/([\w-]+)\/coupon-usage$/, (_r, m) => {
    const e = entry(m[1]);
    if (e.type !== 'coupon') throw new MockError(404, 'NOT_FOUND', 'Not a coupon');
    if (!e.publishedData) return { usage: null };
    return { usage: { code: e.data.code, status: 'ACTIVE', usage: { reserved: 3, redeemed: 41, released: 6, discountGiven: 32_800, discountReserved: 2_400 }, maxUses: e.data.maxUses, budget: e.data.budget, budgetLeft: e.data.budget != null ? e.data.budget - 35_200 : null } };
  }],
  ['GET', /^\/entries\/([\w-]+)\/campaign$/, (_r, m) => {
    const e = entry(m[1]);
    if (e.type !== 'campaign') throw new MockError(404, 'NOT_FOUND', 'Not a campaign');
    if (!e.publishedData) return { send: null };
    return { send: { id: uid(0xcc, 1), entryId: e.id, status: 'DONE', audience: e.data.audience, recipients: 18_420, pending: 0, sent: 18_311, failed: 23, skipped: 86, unsubscribed: 41, startedAt: e.publishedAt, finishedAt: e.publishedAt, cancelledAt: null } };
  }],
  ['POST', /^\/entries\/([\w-]+)\/(submit|approve|reject|publish|schedule|unpublish|archive)$/, ({ body }, m) => {
    const e = entry(m[1]);
    transition(e, m[2], body ?? {});
    return { entry: out(e) };
  }],

  ['GET', /^\/coupons\/limits$/, () => ({ limits: { ...DEFAULT_COUPON_LIMITS, updatedAt: iso(30 * D), updatedByName: 'Pratik Maharjan' } })],
  ['GET', /^\/coupons\/linkable$/, () => ({ coupons: live().filter((e) => e.type === 'coupon' && e.status !== 'ARCHIVED').map((e) => ({ code: e.data.code, name: e.title, live: liveState(e) === 'live', status: e.publishedData ? 'ACTIVE' : 'NOT_PUBLISHED' })) })],
  ['GET', /^\/campaigns\/audience$/, ({ query }) => {
    const a = query.get('audience') ?? 'ALL';
    return { audience: a, count: a === 'BOOKED' ? 11_204 : a === 'NOT_BOOKED' ? 7_216 : 18_420 };
  }],
  ['POST', /^\/campaigns\/preview$/, ({ body }) => {
    const d = body.data ?? {};
    const esc = (s: string) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
    const paras = String(d.body ?? '').split(/\n{2,}/).map((p: string) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
    const html = `<!doctype html><body style="margin:0;background:#F3F5F7;font-family:system-ui,sans-serif;color:#121A24"><div style="max-width:560px;margin:24px auto;background:#fff;border-radius:12px;overflow:hidden"><div style="background:#0B5D5B;color:#fff;padding:16px 24px;font-weight:700">YatraHyve</div><div style="padding:24px">${paras}${d.ctaLabel ? `<p><a style="display:inline-block;background:#F4B43C;color:#121A24;padding:10px 18px;border-radius:10px;font-weight:700;text-decoration:none" href="#">${esc(d.ctaLabel)}</a></p>` : ''}</div><div style="padding:16px 24px;font-size:12px;color:#6B7784">You get this because you agreed to offers from YatraHyve. Unsubscribe.</div></div></body>`;
    return { subject: d.subject ?? '', html, text: d.body ?? '', enabled: true };
  }],

  ['GET', /^\/marketing\/suppressions$/, ({ query }) => {
    const q = query.get('q')?.toLowerCase();
    const items = S().suppressions.filter((s) => !q || s.email.includes(q));
    return { total: items.length, items };
  }],
  ['POST', /^\/marketing\/suppressions$/, ({ body }) => {
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new MockError(400, 'VALIDATION_ERROR', 'Enter a valid email address');
    if (S().suppressions.some((s) => s.email === email)) throw new MockError(409, 'CONFLICT', 'That address is already on the suppression list');
    S().suppressions.unshift({ email, reason: body.reason ?? 'MANUAL', note: body.note || null, createdAt: now(), createdByName: 'Smriti Joshi' });
    log('marketing.suppression.add', null, { reason: body.reason ?? 'MANUAL' });
    return { ok: true };
  }],
  ['DELETE', /^\/marketing\/suppressions\/(.+)$/, (_r, m) => {
    const email = decodeURIComponent(m[1]);
    const s = S().suppressions.find((x) => x.email === email);
    if (!s) throw new MockError(404, 'NOT_FOUND', 'That address isn’t on the suppression list');
    if (s.reason === 'UNSUBSCRIBED') throw new MockError(403, 'FORBIDDEN', 'This customer unsubscribed. Only they can opt in again, from their account.');
    S().suppressions = S().suppressions.filter((x) => x.email !== email);
    return { ok: true };
  }],

  ['GET', /^\/seo$/, () => {
    const base = S().settings.customerSiteUrl.replace(/\/$/, '');
    const rows = live().filter((e) => SEO_TYPES.includes(e.type) && e.status !== 'ARCHIVED');
    const prepared = rows.map((e) => {
      const seo = e.data?.seo ?? {};
      return { e, seo, path: seoPath(e), title: String(seo.title || e.title).trim().toLowerCase(), description: String(seo.description || e.data?.excerpt || e.data?.description || '').trim().toLowerCase() };
    });
    const dup = (k: 'title' | 'description', v: string) => (v ? prepared.filter((p) => p[k] === v).length : 0);
    const items = prepared.map(({ e, seo, path, title, description }) => {
      const issues: string[] = [];
      if (!path) issues.push('No URL');
      if (!seo.title) issues.push('No SEO title');
      else if (seo.title.length > 60) issues.push('Title over 60 characters');
      if (dup('title', title) > 1) issues.push('Duplicate title');
      if (!description) issues.push('No meta description');
      else if (description.length < 70) issues.push('Description is short');
      if (dup('description', description) > 1) issues.push('Duplicate description');
      if (!seo.ogImageId && !e.data?.imageId && !S().settings.defaultOgImageId) issues.push('No social image');
      if (seo.robotsIndex === false) issues.push('Hidden from search engines');
      return { ...out(e), seo, path, issues, canEditSeo: true };
    });
    const checks: string[] = [];
    if (!S().seoSettings.allowIndexing) checks.push('The whole site is closed to search engines (Site SEO).');
    if (!S().settings.defaultOgImageId) checks.push('No default social sharing image (CMS settings).');
    if (!S().seoSettings.organizationLogoId) checks.push('No organisation logo for search results (Site SEO).');
    return { items, site: { checks, baseUrl: base, allowIndexing: S().seoSettings.allowIndexing } };
  }],
  ['GET', /^\/seo\/settings$/, () => ({ settings: S().seoSettings, robotsTxt: robots() })],
  ['PATCH', /^\/seo\/settings$/, ({ body }) => {
    Object.assign(S().seoSettings, body);
    log('seo.settings.update', null);
    return { settings: S().seoSettings, robotsTxt: robots() };
  }],
  ['PATCH', /^\/seo\/([\w-]+)$/, ({ body }, m) => {
    const e = entry(m[1]);
    e.data = { ...e.data, seo: body.seo };
    if (body.slug !== undefined && e.type !== 'homepage') e.slug = body.slug;
    touch(e);
    version(e, 'SAVE');
    log('entry.update', e, { seoOnly: true });
    return { entry: out(e) };
  }],

  ['GET', /^\/airports$/, () => ({ airports: AIRPORTS })],
  ['GET', /^\/bus-cities$/, () => ({ cities: BUS_CITIES })],

  ['GET', /^\/media$/, ({ query }) => {
    const q = query.get('q')?.toLowerCase();
    const folder = query.get('folder');
    const type = query.get('type');
    const page = Number(query.get('page') ?? 1);
    const pageSize = Number(query.get('pageSize') ?? 40);
    const rows = S().media.filter((m) => !m.deleted && (!q || `${m.originalName} ${m.alt}`.toLowerCase().includes(q)) && (!folder || m.folder === folder) && (!type || m.mimeType.startsWith(type)));
    return { total: rows.length, page, pageSize, media: rows.slice((page - 1) * pageSize, page * pageSize).map(mediaOut) };
  }],
  ['POST', /^\/media$/, ({ query, headers, raw: bytes }) => {
    const name = decodeURIComponent(headers.get('X-File-Name') ?? 'upload.jpg');
    const url = bytes instanceof Blob && bytes.type.startsWith('image/') ? URL.createObjectURL(bytes) : sceneSvg(name);
    const m: Media = { id: uid(0xcd, next()), url, srcset: '', width: 1600, height: 1000, alt: query.get('alt') ?? '', originalName: name, mimeType: bytes instanceof Blob ? bytes.type || 'image/jpeg' : 'image/jpeg', size: bytes instanceof Blob ? bytes.size : 120_000, folder: query.get('folder') ?? 'general', variants: [], createdAt: now(), updatedAt: now() };
    S().media.unshift(m);
    log('media.upload', m, { name });
    return { media: { ...mediaOut(m), usage: 0 } };
  }],
  ['GET', /^\/media\/([\w-]+)$/, (_r, m) => {
    const x = S().media.find((y) => y.id === m[1] && !y.deleted);
    if (!x) throw new MockError(404, 'NOT_FOUND', 'Media not found');
    return { media: mediaOut(x) };
  }],
  ['PATCH', /^\/media\/([\w-]+)$/, ({ body }, m) => {
    const x = S().media.find((y) => y.id === m[1] && !y.deleted);
    if (!x) throw new MockError(404, 'NOT_FOUND', 'Media not found');
    Object.assign(x, body, { updatedAt: now() });
    log('media.update', x);
    return { media: mediaOut(x) };
  }],
  ['POST', /^\/media\/([\w-]+)\/replace$/, ({ headers, raw: bytes }, m) => {
    const x = S().media.find((y) => y.id === m[1] && !y.deleted);
    if (!x) throw new MockError(404, 'NOT_FOUND', 'Media not found');
    x.originalName = decodeURIComponent(headers.get('X-File-Name') ?? x.originalName);
    if (bytes instanceof Blob && bytes.type.startsWith('image/')) x.url = URL.createObjectURL(bytes);
    x.updatedAt = now();
    log('media.replace', x);
    return { media: mediaOut(x) };
  }],
  ['DELETE', /^\/media\/([\w-]+)$/, (_r, m) => {
    const x = S().media.find((y) => y.id === m[1]);
    if (x) x.deleted = true;
    log('media.delete', x ?? null);
    return { ok: true };
  }],

  // The CMS opens the customer site with drafts visible. In V2 that is the Customer preview (demo content).
  ['POST', /^\/preview\/token$/, ({ body }) => ({ token: 'demo-preview', url: `/preview-v2/customer${body.path && body.path !== '/' ? body.path : ''}`, expiresInMinutes: 30 })],

  ['GET', /^\/users\/directory$/, () => ({ users: S().users.filter((u) => u.isActive).map((u) => ({ id: u.id, fullName: u.fullName, role: u.role })) })],
  ['GET', /^\/users$/, () => ({ users: S().users.map((u) => ({ ...u, assignedCount: live().filter((e) => e.assignedTo === u.id).length })) })],
  ['POST', /^\/users$/, ({ body }) => {
    if (!/^\S+@\S+\.\S+$/.test(String(body.email ?? ''))) throw new MockError(400, 'VALIDATION_ERROR', 'Enter a valid email address');
    if (String(body.password ?? '').length < 12) throw new MockError(400, 'VALIDATION_ERROR', 'Use at least 12 characters');
    if (S().users.some((u) => u.email === body.email)) throw new MockError(409, 'CONFLICT', 'Someone already uses that email');
    const id = uid(0xc5, next());
    S().users.push({ id, email: body.email, fullName: body.fullName, isActive: true, lastLoginAt: null, createdAt: now(), lockedUntil: null, mustChangePassword: true, role: body.role, cmsOnly: true });
    log('user.create', { id }, { role: body.role });
    return { id };
  }],
  ['PATCH', /^\/users\/([\w-]+)$/, ({ body }, m) => {
    const u = S().users.find((x) => x.id === m[1]);
    if (!u) throw new MockError(404, 'NOT_FOUND', 'User not found');
    if (u.id === ME && (body.role || body.isActive === false || body.signOut)) throw new MockError(409, 'CONFLICT', 'You cannot change your own role, disable yourself or end your own sessions here');
    if (u.id === ME && body.password) throw new MockError(409, 'CONFLICT', 'Change your own password from My account');
    if (body.role) u.role = body.role;
    if (body.isActive !== undefined) u.isActive = body.isActive;
    if (body.fullName) u.fullName = body.fullName;
    if (body.password) u.mustChangePassword = true;
    if (body.unlock) u.lockedUntil = null;
    let reassigned = 0;
    if (body.reassignTo !== undefined)
      for (const e of live().filter((x) => x.assignedTo === u.id)) {
        e.assignedTo = body.reassignTo;
        reassigned += 1;
      }
    log('user.update', { id: u.id });
    return { ok: true, reassigned };
  }],
  ['GET', /^\/permissions$/, () => ({ matrix: S().matrix, areas: CMS_AREAS, capabilities: CMS_CAPABILITIES, roles: CMS_ROLES, typeAreas: CMS_TYPE_AREA })],
  ['PATCH', /^\/permissions$/, ({ body }) => {
    S().matrix = { ...S().matrix, ...body.matrix, CMS_ADMIN: S().matrix.CMS_ADMIN };
    log('permissions.update', null);
    return { matrix: S().matrix };
  }],
  ['GET', /^\/settings$/, () => ({ settings: S().settings })],
  ['PATCH', /^\/settings$/, ({ body }) => {
    if (body.titleTemplate !== undefined && !String(body.titleTemplate).includes('%s')) throw new MockError(400, 'VALIDATION_ERROR', 'Must contain %s where the page title goes');
    Object.assign(S().settings, body);
    log('settings.update', null);
    return { settings: S().settings };
  }],
  ['GET', /^\/activity$/, ({ query }) => {
    const days = Number(query.get('days') ?? 30);
    const page = Number(query.get('page') ?? 1);
    const pageSize = Number(query.get('pageSize') ?? 50);
    const q = query.get('q')?.toLowerCase();
    const rows = S().activity.filter(
      (a) => Date.parse(a.createdAt) > Date.now() - days * D && (!query.get('entityId') || a.entityId === query.get('entityId')) && (!query.get('actorId') || a.actorId === query.get('actorId')) && (!query.get('action') || a.action.startsWith(query.get('action')!)) && (!q || `${a.action} ${JSON.stringify(a.metadata)}`.toLowerCase().includes(q)),
    );
    return { total: rows.length, page, pageSize, activity: rows.slice((page - 1) * pageSize, page * pageSize) };
  }],
];

function robots() {
  const base = S().settings.customerSiteUrl.replace(/\/$/, '');
  const s = S().seoSettings;
  return s.allowIndexing ? `User-agent: *\nDisallow: /account\nDisallow: /checkout\nDisallow: /manage\n${s.robotsExtra ? `${s.robotsExtra}\n` : ''}\nSitemap: ${base}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n';
}

/** Every handler saves the tab's demo state after it runs. */
const persisted: Route[] = routes.map(([m, re, h]) => [m, re, async (req, match) => {
  const r = await h(req, match);
  store.save();
  return r;
}]);

export function installCmsMock() {
  registerAdapter('CMS', '/api/cms/admin', persisted);
}
