import { z } from 'zod';

const bool = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? def : v === 'true' || v === '1'));

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  LOG_LEVEL: z.string().default('info'),

  /** postgres://… in production. Unset (or pglite:<dir>, pglite:memory) uses embedded PGlite. */
  DATABASE_URL: z.string().optional(),

  PUBLIC_WEB_URL: z.string().url().default('http://localhost:5173'),
  PUBLIC_ADMIN_URL: z.string().url().default('http://localhost:5174'),
  /** 7.8: how long anonymous funnel events are kept. */
  ANALYTICS_RETENTION_DAYS: z.coerce.number().int().min(30).max(1100).default(395),
  /** Origin of the CMS app (served under /cms). */
  PUBLIC_CMS_URL: z.string().url().default('http://localhost:5175'),
  /** YatraHyve Business (B2B portal). */
  PUBLIC_BUSINESS_URL: z.string().url().default('http://localhost:5176'),
  /**
   * 7.6: agency storefronts live at `<subdomain>.<STOREFRONT_BASE_DOMAIN>` (served by the consumer app, with the
   * scheme and port of PUBLIC_WEB_URL). `localhost` in development: http://everest.localhost:5173.
   */
  STOREFRONT_BASE_DOMAIN: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9.-]+$/)
    .default('localhost'),
  /**
   * How many levels of sub-agents may sit under a top-level agency (5.6). 1: agencies can have sub-agents, sub-agents
   * can't. Deeper hierarchies (up to 3) are possible; advanced hierarchies are Step 7.
   */
  AGENCY_HIERARCHY_MAX_DEPTH: z.coerce.number().int().min(0).max(3).default(1),
  /** Public URL of this API — used for payment gateway callbacks. */
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  CORS_ORIGINS: csv,
  TRUST_PROXY: bool(false),
  /** Rate limiting is always on in production; can be disabled for automated tests. */
  RATE_LIMIT_ENABLED: bool(true),

  JWT_SECRET: z.string().min(16).default('dev-only-insecure-jwt-secret-change-me'),
  ADMIN_JWT_SECRET: z.string().min(16).default('dev-only-insecure-admin-secret-change-me'),
  COOKIE_SECURE: bool(false),
  /** Signs CMS sessions and preview tokens. Separate from admin so the two logins never overlap. */
  CMS_JWT_SECRET: z.string().min(16).default('dev-only-insecure-cms-secret-change-me'),
  /** Signs YatraHyve Business (agency user) sessions. */
  AGENCY_JWT_SECRET: z.string().min(16).default('dev-only-insecure-agency-secret-change-me'),

  // ---------- CMS ----------
  /** Local directory for uploaded media (use a mounted volume in production). */
  MEDIA_STORAGE_DIR: z.string().default('.data/media'),
  MEDIA_MAX_UPLOAD_MB: z.coerce.number().positive().max(50).default(10),
  /** 5.1: private directory for agency documents and contracts. Never served by the public media route. */
  AGENCY_DOCS_DIR: z.string().default('.data/agency-docs'),
  /** Seconds public CMS responses may be cached (in-process and by browsers). */
  /** 7.1: languages the consumer site offers, comma-separated (`en,ne`). Unset: `en` in production, all elsewhere. */
  SITE_LANGUAGES: z.string().trim().regex(/^[a-z]{2}(,[a-z]{2})*$/).optional(),
  CMS_CACHE_SECONDS: z.coerce.number().int().min(0).max(3600).default(30),
  /** 4.5: marketing campaigns go into the outbox this many at a time, one batch every CAMPAIGN_BATCH_SECONDS. */
  CAMPAIGN_BATCH_SIZE: z.coerce.number().int().min(1).max(5000).default(200),
  CAMPAIGN_BATCH_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),
  /** Insert the launch content (what the site showed before the CMS) on first boot. */
  CMS_SEED_CONTENT: bool(true),
  CMS_BOOTSTRAP_EMAIL: z.string().email().optional(),
  CMS_BOOTSTRAP_PASSWORD: z.string().min(12).optional(),

  // ---------- Buses ----------
  /** The mock bus operator (test inventory). Ignored in production, where it can never run. */
  BUS_MOCK_ENABLED: bool(true),
  /** Seat hold used when a bus supplier doesn't say how long it holds seats. */
  BUS_HOLD_MINUTES: z.coerce.number().int().positive().default(15),

  // ---------- eSIM (6.2) ----------
  /** The test eSIM supplier (test inventory). Ignored in production, where it can never run. */
  ESIM_MOCK_ENABLED: bool(true),
  /** How long an unpaid eSIM booking waits for payment. */
  ESIM_PAYMENT_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30),
  /** Delivery attempts (with backoff) before a booking goes to Operations as a delivery problem. */
  ESIM_DELIVERY_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  /** A delivery problem not fixed in this many hours is refunded (the refund still needs Finance's approval). */
  ESIM_AUTO_REFUND_HOURS: z.coerce.number().int().min(1).max(24 * 14).default(24),
  /** Hours between catalogue syncs. */
  ESIM_SYNC_INTERVAL_HOURS: z.coerce.number().int().min(1).max(24 * 7).default(24),
  /** Airalo partner API v2. Off until Airalo's sandbox confirms the integration (docs/esim.md). */
  AIRALO_ENABLED: bool(false),
  /** Which kind of Airalo account the credentials belong to (Airalo switches sandbox on its side). */
  AIRALO_MODE: z.enum(['sandbox', 'production']).default('sandbox'),
  AIRALO_BASE_URL: z.string().url().default('https://partners-api.airalo.com'),
  AIRALO_CLIENT_ID: z.string().optional(),
  AIRALO_CLIENT_SECRET: z.string().optional(),
  AIRALO_TIMEOUT_MS: z.coerce.number().int().default(20000),
  AIRALO_ORDER_TIMEOUT_MS: z.coerce.number().int().default(60000),

  // ---------- International flights (6.3) ----------
  /** The test international flight supplier (test inventory). Ignored in production, where it can never run. */
  INTL_FLIGHTS_MOCK_ENABLED: bool(true),
  /** How long an unpaid international booking waits for payment (never past the airline's own deadline). */
  INTL_FLIGHT_PAYMENT_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30),
  /** Passports must be valid this many months after the trip (0 = until the end of the trip). */
  INTL_PASSPORT_VALIDITY_MONTHS: z.coerce.number().int().min(0).max(12).default(6),

  // ---------- Hotels (6.4) ----------
  /** The test hotel supplier (test inventory). Ignored in production, where it can never run. */
  HOTELS_MOCK_ENABLED: bool(true),
  /** How long an unpaid hotel booking waits for payment (the rate is checked again before booking). */
  HOTEL_PAYMENT_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30),

  // ---------- Tours and activities (6.5) ----------
  /** YatraHyve's own tour inventory (real: packages and departures managed in Operations). */
  TOURS_ENABLED: bool(true),
  /** How long places on a departure are held while the customer pays. */
  TOUR_HOLD_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30),
  /** Create sample packages (marked as samples) on an empty database. Ignored in production, where it never runs. */
  TOURS_SAMPLE_DATA: bool(true),

  // ---------- Travel insurance (6.6) ----------
  /** The test insurer (no real policies). Ignored in production, where it can never run. */
  INSURANCE_MOCK_ENABLED: bool(true),
  /** How long an unpaid insurance booking waits for payment (the quote is checked again before issue). */
  INSURANCE_PAYMENT_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30),

  // ---------- Vehicle rentals (6.7) ----------
  /** Rental partners' fleets managed in Operations (real inventory). */
  RENTALS_ENABLED: bool(true),
  /** The test rental supplier (never in production). */
  RENTAL_MOCK_ENABLED: bool(true),
  /** How long an unpaid rental waits for payment. */
  RENTAL_PAYMENT_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30),
  /** The earliest pickup, in hours from now: partners need time to send a vehicle. */
  RENTAL_MIN_LEAD_HOURS: z.coerce.number().int().min(0).max(72).default(6),
  /** Sample partners and fleets on an empty database outside production. */
  RENTALS_SAMPLE_DATA: bool(true),

  // ---------- Buddha Air ----------
  BUDDHA_AIR_ENABLED: bool(true),
  BUDDHA_AIR_ENV: z.enum(['sandbox', 'production', 'stub']).default('sandbox'),
  BUDDHA_AIR_BASE_URL: z.string().url().optional(),
  BUDDHA_AIR_USERNAME: z.string().optional(),
  BUDDHA_AIR_PASSWORD: z.string().optional(),
  BUDDHA_AIR_AGENCY_ID: z.string().optional(),
  /** Undocumented X-SIGNATURE header — see docs/buddha-air-api-analysis.md §2. */
  BUDDHA_AIR_SIGNING_MODE: z.enum(['none', 'hmac_sha256']).default('none'),
  BUDDHA_AIR_SIGNING_SECRET: z.string().optional(),
  /** What is signed: `body` (raw JSON) or `timestamp_body` (`${ts}${body}`). */
  BUDDHA_AIR_SIGNING_PAYLOAD: z.enum(['body', 'timestamp_body']).default('timestamp_body'),
  BUDDHA_AIR_TIMEOUT_MS: z.coerce.number().int().default(25000),
  BUDDHA_AIR_HOLD_MINUTES: z.coerce.number().int().positive().default(10),
  /** PDF says M/F, Postman example says Male. */
  BUDDHA_AIR_GENDER_FORMAT: z.enum(['word', 'letter']).default('word'),
  BUDDHA_AIR_GST_SECTORS: csv.prefault('VNS-KTM,KTM-VNS,CCU-KTM,KTM-CCU'),
  BUDDHA_AIR_INVOICE_PARTY: z.string().default('YatraHyve'),
  BUDDHA_AIR_PAN_NO: z.string().optional(),

  // ---------- Suppliers ----------
  /**
   * Key for supplier credentials stored from Operations: 32 bytes as base64 or 64 hex chars.
   * Without it, credentials can only come from env vars. Required in production.
   */
  SUPPLIER_CREDENTIALS_KEY: z.string().optional(),
  /** The previous key during rotation: still decrypts, never encrypts. */
  SUPPLIER_CREDENTIALS_KEY_PREVIOUS: z.string().optional(),
  /**
   * Key for agency customers' ID and passport numbers (5.3): 32 bytes as base64 or 64 hex chars. Required in
   * production; development and tests fall back to a fixed dev-only key.
   */
  AGENCY_DATA_KEY: z.string().optional(),
  /** The previous key during rotation: still decrypts, never encrypts. */
  AGENCY_DATA_KEY_PREVIOUS: z.string().optional(),
  SUPPLIER_HEALTH_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(300),
  /** How often the ledger is verified (and missed booking journals posted). */
  LEDGER_CHECK_INTERVAL_MINUTES: z.coerce.number().int().min(5).default(60),

  // ---------- Support desk (3.6) ----------
  /** A RESOLVED request with no customer reply for this many days is closed. 0 turns auto-close off. */
  SUPPORT_AUTO_CLOSE_DAYS: z.coerce.number().int().min(0).max(90).default(7),
  /** How often SLA breaches, escalation and auto-close are checked. */
  SUPPORT_SLA_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(300),

  // ---------- Finance (3.5) ----------
  /** Seller on invoices. Without COMPANY_PAN, invoices are plain invoices with no VAT. */
  COMPANY_LEGAL_NAME: z.string().default('YatraHyve'),
  COMPANY_PAN: z.string().regex(/^\d{9}$/, 'COMPANY_PAN is 9 digits').optional(),
  COMPANY_ADDRESS: z.string().optional(),
  /** VAT on our own charges (service fee, markup), included in the price. Applies only with COMPANY_PAN. */
  INVOICE_VAT_PERCENT: z.coerce.number().min(0).max(50).default(13),
  /** First day of the fiscal year (MM-DD, Nepal time). 1 Shrawan falls on 16 or 17 July. */
  FISCAL_YEAR_START: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/).default('07-16'),
  /** A gateway payment still PENDING after this is flagged in reconciliation. */
  PAYMENT_STUCK_MINUTES: z.coerce.number().int().min(5).default(30),
  /** A captured gateway payment not on a posted settlement after this many days is flagged. */
  GATEWAY_SETTLE_DAYS: z.coerce.number().int().min(1).default(3),

  // ---------- Pricing ----------
  /** DEPRECATED (1.4): only seeds the first pricing rules when none exist. Commission passed to passenger, per pax, NPR. */
  FARE_COMMISSION_ADULT_NPR: z.coerce.number().min(0).default(0),
  FARE_COMMISSION_CHILD_NPR: z.coerce.number().min(0).default(0),
  /** DEPRECATED (1.4): only seeds the first SERVICE_FEE rule when no rules exist. */
  PLATFORM_SERVICE_FEE_NPR: z.coerce.number().min(0).default(0),
  SEARCH_OFFER_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  AIRPORT_CACHE_MINUTES: z.coerce.number().int().positive().default(360),

  // ---------- Payments ----------
  /** Online gateways this server may use. Bank transfer and agency wallet are always available (turned on per channel in Operations). */
  PAYMENT_GATEWAYS: csv.prefault('esewa,khalti,fonepay,connectips'),
  ESEWA_ENV: z.enum(['uat', 'production']).default('uat'),
  ESEWA_PRODUCT_CODE: z.string().optional(),
  ESEWA_SECRET_KEY: z.string().optional(),
  KHALTI_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  KHALTI_SECRET_KEY: z.string().optional(),
  FONEPAY_ENV: z.enum(['dev', 'live']).default('dev'),
  FONEPAY_MERCHANT_CODE: z.string().optional(),
  FONEPAY_SECRET_KEY: z.string().optional(),
  CONNECTIPS_ENV: z.enum(['uat', 'live']).default('uat'),
  CONNECTIPS_MERCHANT_ID: z.string().optional(),
  CONNECTIPS_APP_ID: z.string().optional(),
  CONNECTIPS_APP_NAME: z.string().optional(),
  /** Basic-auth password for the transaction validation API. */
  CONNECTIPS_APP_PASSWORD: z.string().optional(),
  /** Merchant signing key (PEM, or base64 of the PEM), exported from the .pfx connectIPS issues. */
  CONNECTIPS_PRIVATE_KEY: z.string().optional(),
  /** Local-only simulated gateway. Refused in production. */
  DEV_PAYMENT_GATEWAY_ENABLED: bool(false),

  // ---------- Notifications ----------
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().default('YatraHyve <no-reply@yatrahyve.local>'),

  // ---------- Jobs ----------
  JOBS_ENABLED: bool(true),
  JOBS_INTERVAL_SECONDS: z.coerce.number().int().positive().default(60),
  /** How often the job queue is polled for due jobs (notification delivery, retries). */
  JOB_POLL_SECONDS: z.coerce.number().int().min(1).max(300).default(5),
  TICKETING_MAX_LOOKUPS: z.coerce.number().int().positive().default(10),

  // ---------- Bootstrap admin (seed) ----------
  ADMIN_BOOTSTRAP_EMAIL: z.string().email().optional(),
  ADMIN_BOOTSTRAP_PASSWORD: z.string().min(12).optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Treat blank values (`KEY=` in .env files) as unset.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
    throw new Error(`Invalid configuration:\n  ${issues}`);
  }
  const env = parsed.data;
  for (const k of ['SUPPLIER_CREDENTIALS_KEY', 'SUPPLIER_CREDENTIALS_KEY_PREVIOUS', 'AGENCY_DATA_KEY', 'AGENCY_DATA_KEY_PREVIOUS'] as const) {
    const v = env[k];
    if (!v) continue;
    const buf = /^[0-9a-fA-F]{64}$/.test(v.trim()) ? Buffer.from(v.trim(), 'hex') : Buffer.from(v.trim(), 'base64');
    if (buf.length !== 32) throw new Error(`Invalid configuration:\n  ${k}: must be 32 bytes (base64 or 64 hex characters)`);
  }
  if (env.NODE_ENV === 'production') {
    const problems: string[] = [];
    if ([env.JWT_SECRET, env.ADMIN_JWT_SECRET, env.CMS_JWT_SECRET, env.AGENCY_JWT_SECRET].some((x) => x.startsWith('dev-only')))
      problems.push('JWT_SECRET / ADMIN_JWT_SECRET / CMS_JWT_SECRET / AGENCY_JWT_SECRET must be set');
    if (new Set([env.JWT_SECRET, env.ADMIN_JWT_SECRET, env.CMS_JWT_SECRET, env.AGENCY_JWT_SECRET]).size < 4) problems.push('Each JWT secret must be different');
    if (env.DEV_PAYMENT_GATEWAY_ENABLED) problems.push('DEV_PAYMENT_GATEWAY_ENABLED must be false');
    if (env.BUDDHA_AIR_ENV === 'stub') problems.push('BUDDHA_AIR_ENV=stub is not allowed');
    if (!env.SUPPLIER_CREDENTIALS_KEY) problems.push('SUPPLIER_CREDENTIALS_KEY must be set');
    if (!env.AGENCY_DATA_KEY) problems.push('AGENCY_DATA_KEY must be set');
    if (env.AGENCY_DATA_KEY && env.AGENCY_DATA_KEY === env.SUPPLIER_CREDENTIALS_KEY) problems.push('AGENCY_DATA_KEY must differ from SUPPLIER_CREDENTIALS_KEY');
    if (!env.DATABASE_URL?.startsWith('postgres')) problems.push('DATABASE_URL must be a postgres:// URL');
    if (!env.COOKIE_SECURE) problems.push('COOKIE_SECURE must be true');
    if (!env.RATE_LIMIT_ENABLED) problems.push('RATE_LIMIT_ENABLED must be true');
    if (problems.length) throw new Error(`Unsafe production configuration:\n  ${problems.join('\n  ')}`);
  }
  return env;
}

let cached: Env | null = null;
export function env(): Env {
  if (!cached) cached = loadEnv();
  return cached;
}
/** Tests only. */
export function setEnv(e: Env) {
  cached = e;
}
