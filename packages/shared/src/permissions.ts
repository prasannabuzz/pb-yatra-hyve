/**
 * YatraHyve permission catalogue — the single source of truth for what can be granted.
 *
 * Permissions are defined in code (an endpoint either checks a permission or it doesn't);
 * which ROLE holds which permission is data, editable by authorised staff.
 * At boot the API syncs this catalogue into the `permissions` table.
 *
 * Audiences:
 *   STAFF  — YatraHyve employees (Operations app and CMS app)
 *   AGENCY — users of a travel agency on YatraHyve Business
 */

export type PermissionAudience = 'STAFF' | 'AGENCY';
export type PermissionGroup =
  | 'Operations access'
  | 'Bookings'
  | 'Payments & refunds'
  | 'Customers'
  | 'Agencies'
  | 'Suppliers'
  | 'Finance'
  | 'Reports'
  | 'Support'
  | 'Notifications'
  | 'System'
  | 'Staff & access'
  | 'CMS access'
  | 'CMS content'
  | 'CMS administration'
  | 'Business portal'
  | 'Corporate travel';

export interface PermissionDef {
  code: string;
  audience: PermissionAudience;
  group: PermissionGroup;
  label: string;
  /** Requires a second person's approval when the matching approval policy is enabled. */
  sensitive?: boolean;
}

const CMS_AREA_CODES = ['homepage', 'banners', 'destinations', 'tours', 'routes', 'articles', 'pages', 'promotions', 'coupons', 'navigation', 'footer', 'seo'] as const;
const CMS_AREA_LABELS: Record<(typeof CMS_AREA_CODES)[number], string> = {
  homepage: 'Edit homepage layout & hero',
  banners: 'Edit banners',
  destinations: 'Edit destinations',
  tours: 'Edit tour and activity pages',
  routes: 'Edit popular routes',
  articles: 'Edit articles & guides',
  pages: 'Edit static pages & FAQs',
  promotions: 'Edit promotions & campaigns',
  coupons: 'Create coupon codes (within the limits Operations sets)',
  navigation: 'Edit navigation',
  footer: 'Edit footer',
  seo: 'Edit SEO metadata',
};

export const PERMISSIONS = [
  // ---------------------------------------------------------------- Operations app
  { code: 'ops.access', audience: 'STAFF', group: 'Operations access', label: 'Sign in to YatraHyve Operations' },
  { code: 'dashboard.view', audience: 'STAFF', group: 'Operations access', label: 'View operations dashboard' },

  { code: 'booking.view', audience: 'STAFF', group: 'Bookings', label: 'View bookings and booking timelines' },
  { code: 'booking.reconcile', audience: 'STAFF', group: 'Bookings', label: 'Re-verify payment / reconcile a booking' },
  { code: 'booking.ticketing.retry', audience: 'STAFF', group: 'Bookings', label: 'Retry failed ticket issuance' },
  { code: 'booking.cancellation.resolve', audience: 'STAFF', group: 'Bookings', label: 'Approve or reject cancellation requests' },
  { code: 'booking.note.add', audience: 'STAFF', group: 'Bookings', label: 'Add internal notes to a booking' },

  { code: 'payment.view', audience: 'STAFF', group: 'Payments & refunds', label: 'View payments and refunds' },
  { code: 'refund.initiate', audience: 'STAFF', group: 'Payments & refunds', label: 'Start a refund for a booking' },
  { code: 'refund.approve', audience: 'STAFF', group: 'Payments & refunds', label: 'Approve or reject a refund someone else started', sensitive: true },
  { code: 'refund.process', audience: 'STAFF', group: 'Payments & refunds', label: 'Mark a refund as paid out', sensitive: true },
  { code: 'payment.bank.verify', audience: 'STAFF', group: 'Payments & refunds', label: 'Confirm or reject bank transfers against the bank statement', sensitive: true },
  { code: 'payment.config.manage', audience: 'STAFF', group: 'Payments & refunds', label: 'Turn payment methods on or off and set their limits', sensitive: true },

  { code: 'customer.view', audience: 'STAFF', group: 'Customers', label: 'View customer profiles (personal data)' },
  { code: 'customer.manage', audience: 'STAFF', group: 'Customers', label: 'Deactivate and reactivate customer accounts' },

  { code: 'agency.view', audience: 'STAFF', group: 'Agencies', label: 'View agencies' },
  { code: 'agency.manage', audience: 'STAFF', group: 'Agencies', label: 'Create agencies, change status, manage agency users' },

  { code: 'supplier.view', audience: 'STAFF', group: 'Suppliers', label: 'View suppliers and integration health' },
  { code: 'supplier.manage', audience: 'STAFF', group: 'Suppliers', label: 'Configure suppliers and credentials' },
  { code: 'tour.manage', audience: 'STAFF', group: 'Suppliers', label: 'Create and edit tour packages, departures and prices' },
  { code: 'rental.manage', audience: 'STAFF', group: 'Suppliers', label: 'Manage rental partners, their fleets and driver assignments' },
  { code: 'product.manage', audience: 'STAFF', group: 'Suppliers', label: 'Switch products on or off for the consumer site and the Business portal' },
  { code: 'distribution.manage', audience: 'STAFF', group: 'Agencies', label: 'Set up distribution agreements (net rates) and allotments for distributors' },
  { code: 'storefront.manage', audience: 'STAFF', group: 'Agencies', label: "Approve agencies' white-label storefronts and take them down" },
  { code: 'market.manage', audience: 'STAFF', group: 'Suppliers', label: 'Set up markets: countries served, their currencies, payment methods and legal pages' },

  { code: 'finance.ledger.view', audience: 'STAFF', group: 'Finance', label: 'View ledgers, wallets and statements' },
  { code: 'finance.wallet.adjust', audience: 'STAFF', group: 'Finance', label: 'Manual wallet adjustment', sensitive: true },
  { code: 'finance.credit.manage', audience: 'STAFF', group: 'Finance', label: 'Change agency credit limits', sensitive: true },
  { code: 'finance.topup.verify', audience: 'STAFF', group: 'Finance', label: 'Record and verify agency wallet top-ups', sensitive: true },
  { code: 'finance.settlement.manage', audience: 'STAFF', group: 'Finance', label: 'Import and post gateway settlements', sensitive: true },
  { code: 'finance.supplier.pay', audience: 'STAFF', group: 'Finance', label: 'Record payments to suppliers', sensitive: true },
  { code: 'finance.fx.manage', audience: 'STAFF', group: 'Finance', label: 'Set exchange rates for foreign-currency suppliers', sensitive: true },
  { code: 'pricing.view', audience: 'STAFF', group: 'Finance', label: 'View pricing rules and booking price quotes' },
  { code: 'pricing.manage', audience: 'STAFF', group: 'Finance', label: 'Draft, publish and retire pricing, markup and commission rules', sensitive: true },

  { code: 'report.view', audience: 'STAFF', group: 'Reports', label: 'View and export reports' },

  { code: 'support.ticket.view', audience: 'STAFF', group: 'Support', label: 'View support tickets' },
  { code: 'support.ticket.manage', audience: 'STAFF', group: 'Support', label: 'Handle, assign and resolve support tickets' },
  { code: 'support.supervise', audience: 'STAFF', group: 'Support', label: 'Set support SLA targets and lower escalations' },

  { code: 'notification.view', audience: 'STAFF', group: 'Notifications', label: 'View notification templates and the delivery log' },
  { code: 'notification.manage', audience: 'STAFF', group: 'Notifications', label: 'Edit notification templates, retry and resend messages' },

  { code: 'integration.logs.view', audience: 'STAFF', group: 'System', label: 'View supplier/gateway API logs' },
  { code: 'system.view', audience: 'STAFF', group: 'System', label: 'View system configuration' },
  { code: 'system.operate', audience: 'STAFF', group: 'System', label: 'Run background jobs, sync airports' },
  { code: 'audit.view', audience: 'STAFF', group: 'System', label: 'View the audit log' },

  { code: 'staff.manage', audience: 'STAFF', group: 'Staff & access', label: 'Create staff accounts and assign roles' },
  { code: 'rbac.manage', audience: 'STAFF', group: 'Staff & access', label: 'Edit roles, permissions and approval policies' },
  { code: 'approval.decide', audience: 'STAFF', group: 'Staff & access', label: 'Approve or reject requests made by others' },

  // ---------------------------------------------------------------- CMS app
  { code: 'cms.access', audience: 'STAFF', group: 'CMS access', label: 'Sign in to YatraHyve CMS' },
  ...CMS_AREA_CODES.map((a) => ({ code: `cms.area.${a}`, audience: 'STAFF' as const, group: 'CMS content' as const, label: CMS_AREA_LABELS[a] })),
  { code: 'cms.content.edit_any', audience: 'STAFF', group: 'CMS content', label: "Edit other people's content (otherwise own/assigned only)" },
  { code: 'cms.publish', audience: 'STAFF', group: 'CMS content', label: 'Publish, schedule and unpublish content' },
  { code: 'cms.approve', audience: 'STAFF', group: 'CMS content', label: 'Approve or reject content in review' },
  { code: 'cms.media', audience: 'STAFF', group: 'CMS content', label: 'Upload and manage media' },
  { code: 'cms.users', audience: 'STAFF', group: 'CMS administration', label: 'Manage CMS users and CMS role permissions' },
  { code: 'cms.settings', audience: 'STAFF', group: 'CMS administration', label: 'Edit site-wide settings' },
  { code: 'cms.activity', audience: 'STAFF', group: 'CMS administration', label: 'View CMS activity log' },

  // ---------------------------------------------------------------- Business portal (agency users)
  { code: 'b2b.access', audience: 'AGENCY', group: 'Business portal', label: 'Sign in to YatraHyve Business' },
  { code: 'b2b.profile.manage', audience: 'AGENCY', group: 'Business portal', label: "Edit the agency's details and documents" },
  { code: 'b2b.booking.view', audience: 'AGENCY', group: 'Business portal', label: "View the agency's bookings" },
  { code: 'b2b.booking.create', audience: 'AGENCY', group: 'Business portal', label: 'Search and book for customers' },
  { code: 'b2b.booking.cancel', audience: 'AGENCY', group: 'Business portal', label: 'Request cancellations' },
  { code: 'b2b.customer.manage', audience: 'AGENCY', group: 'Business portal', label: "Manage the agency's customers" },
  { code: 'b2b.wallet.view', audience: 'AGENCY', group: 'Business portal', label: 'View wallet, statements and invoices' },
  { code: 'b2b.wallet.topup', audience: 'AGENCY', group: 'Business portal', label: 'Request wallet top-ups' },
  { code: 'b2b.markup.manage', audience: 'AGENCY', group: 'Business portal', label: 'Set agency markup' },
  { code: 'b2b.users.manage', audience: 'AGENCY', group: 'Business portal', label: 'Manage agency staff accounts' },
  { code: 'b2b.subagent.manage', audience: 'AGENCY', group: 'Business portal', label: 'Manage sub-agents' },
  { code: 'b2b.report.view', audience: 'AGENCY', group: 'Business portal', label: 'View agency reports' },
  { code: 'b2b.api.manage', audience: 'AGENCY', group: 'Business portal', label: 'Manage API clients, keys and webhooks' },
  { code: 'b2b.storefront.manage', audience: 'AGENCY', group: 'Business portal', label: "Set up the agency's own storefront (white-label site)" },
  { code: 'b2b.corporate.manage', audience: 'AGENCY', group: 'Corporate travel', label: 'Manage employees, travel policies, departments, cost centres and approvers' },
  { code: 'b2b.trip.approve', audience: 'AGENCY', group: 'Corporate travel', label: 'Approve or decline out-of-policy trips' },
] as const satisfies readonly PermissionDef[];

export type Permission = (typeof PERMISSIONS)[number]['code'];
export const PERMISSION_CODES: readonly Permission[] = PERMISSIONS.map((p) => p.code);
export const isPermission = (s: string): s is Permission => (PERMISSION_CODES as readonly string[]).includes(s);
export const permissionsFor = (audience: PermissionAudience): Permission[] => PERMISSIONS.filter((p) => p.audience === audience).map((p) => p.code);

/** Which app a staff session is for. Each app has its own cookie and needs its own access permission. */
export type StaffApp = 'ops' | 'cms';
export const APP_ACCESS_PERMISSION: Record<StaffApp, Permission> = { ops: 'ops.access', cms: 'cms.access' };

// ---------------------------------------------------------------- default roles

export interface RoleSeed {
  code: string;
  name: string;
  audience: PermissionAudience;
  description: string;
  /** System roles can't be deleted. SUPER_ADMIN additionally always holds every staff permission. */
  system: boolean;
  permissions: readonly Permission[];
}

const OPS_READ: Permission[] = ['ops.access', 'dashboard.view', 'booking.view'];
const CMS_ALL_AREAS = CMS_AREA_CODES.map((a) => `cms.area.${a}` as Permission);

/**
 * Default roles from the YatraHyve spec (§5.8, §6.6). Grants are applied once, when the role is first
 * created; after that the role is owned by whoever administers RBAC. A permission added in a later release
 * is granted once to the already-seeded system roles whose defaults list it (see `syncRbac`), so upgrades get it too.
 */
export const DEFAULT_ROLES: readonly RoleSeed[] = [
  { code: 'SUPER_ADMIN', name: 'Super Admin', audience: 'STAFF', system: true, description: 'Every staff permission, including ones added in future releases.', permissions: permissionsFor('STAFF') },
  {
    code: 'OPERATIONS_MANAGER', name: 'Operations Manager', audience: 'STAFF', system: true,
    description: 'Runs day-to-day operations across bookings, suppliers, agencies and support.',
    permissions: [...OPS_READ, 'booking.reconcile', 'booking.ticketing.retry', 'booking.cancellation.resolve', 'booking.note.add', 'payment.view', 'refund.initiate', 'customer.view', 'customer.manage', 'agency.view', 'supplier.view', 'pricing.view', 'report.view', 'support.ticket.view', 'support.ticket.manage', 'support.supervise', 'integration.logs.view', 'system.view', 'system.operate', 'notification.view', 'notification.manage', 'approval.decide', 'product.manage', 'market.manage', 'tour.manage', 'rental.manage', 'distribution.manage', 'storefront.manage'],
  },
  {
    code: 'BOOKING_EXECUTIVE', name: 'Booking Executive', audience: 'STAFF', system: true,
    description: 'Handles individual bookings, ticketing issues and cancellations.',
    permissions: [...OPS_READ, 'booking.reconcile', 'booking.ticketing.retry', 'booking.cancellation.resolve', 'booking.note.add', 'payment.view', 'customer.view', 'support.ticket.view', 'notification.view'],
  },
  {
    code: 'FINANCE_MANAGER', name: 'Finance Manager', audience: 'STAFF', system: true,
    description: 'Owns refunds, settlements, wallets and credit; approves sensitive financial actions.',
    permissions: [...OPS_READ, 'booking.reconcile', 'booking.note.add', 'payment.view', 'refund.initiate', 'refund.approve', 'refund.process', 'customer.view', 'agency.view', 'finance.ledger.view', 'finance.wallet.adjust', 'finance.credit.manage', 'finance.topup.verify', 'finance.settlement.manage', 'finance.supplier.pay', 'finance.fx.manage', 'payment.bank.verify', 'payment.config.manage', 'pricing.view', 'pricing.manage', 'report.view', 'approval.decide'],
  },
  {
    code: 'FINANCE_EXECUTIVE', name: 'Finance Executive', audience: 'STAFF', system: true,
    description: 'Prepares refunds and adjustments for a Finance Manager to approve.',
    permissions: [...OPS_READ, 'booking.note.add', 'payment.view', 'refund.initiate', 'refund.process', 'finance.ledger.view', 'finance.wallet.adjust', 'finance.topup.verify', 'finance.settlement.manage', 'finance.supplier.pay', 'payment.bank.verify', 'pricing.view', 'report.view'],
  },
  {
    code: 'CUSTOMER_SUPPORT', name: 'Customer Support', audience: 'STAFF', system: true,
    description: 'Answers customers; read-only on bookings and payments.',
    permissions: [...OPS_READ, 'booking.note.add', 'payment.view', 'customer.view', 'support.ticket.view', 'support.ticket.manage', 'notification.view'],
  },
  {
    code: 'AGENCY_MANAGER', name: 'Agency Manager', audience: 'STAFF', system: true,
    description: 'Onboards, verifies and manages travel agencies.',
    permissions: [...OPS_READ, 'agency.view', 'agency.manage', 'distribution.manage', 'storefront.manage', 'finance.ledger.view', 'report.view'],
  },
  {
    code: 'SUPPLIER_MANAGER', name: 'Supplier Manager', audience: 'STAFF', system: true,
    description: 'Manages suppliers, integrations and their health.',
    permissions: [...OPS_READ, 'supplier.view', 'supplier.manage', 'tour.manage', 'rental.manage', 'integration.logs.view', 'system.view'],
  },
  {
    code: 'REPORTING_ANALYST', name: 'Reporting Analyst', audience: 'STAFF', system: true,
    description: 'Read-only access to dashboards and reports.',
    permissions: ['ops.access', 'dashboard.view', 'report.view'],
  },
  {
    code: 'MARKETING_MANAGER', name: 'Marketing Manager', audience: 'STAFF', system: true,
    description: 'Runs campaigns, banners and promotions in the CMS.',
    permissions: ['cms.access', 'cms.area.banners', 'cms.area.tours', 'cms.area.promotions', 'cms.area.coupons', 'cms.area.articles', 'cms.area.seo', 'cms.content.edit_any', 'cms.media', 'cms.activity'],
  },
  {
    code: 'CMS_ADMIN', name: 'CMS Administrator', audience: 'STAFF', system: true,
    description: 'Full control of the CMS, including CMS users and settings. No access to Operations.',
    permissions: ['cms.access', ...CMS_ALL_AREAS, 'cms.content.edit_any', 'cms.publish', 'cms.approve', 'cms.media', 'cms.users', 'cms.settings', 'cms.activity'],
  },
  {
    code: 'CONTENT_MANAGER', name: 'Content Manager', audience: 'STAFF', system: true,
    description: 'Manages site content sections.',
    permissions: ['cms.access', 'cms.area.homepage', 'cms.area.destinations', 'cms.area.tours', 'cms.area.routes', 'cms.area.pages', 'cms.area.articles', 'cms.area.navigation', 'cms.area.footer', 'cms.content.edit_any', 'cms.media', 'cms.activity'],
  },
  {
    code: 'CONTENT_EDITOR', name: 'Content Editor', audience: 'STAFF', system: true,
    description: 'Writes content; edits only their own or assigned items.',
    permissions: ['cms.access', 'cms.area.destinations', 'cms.area.tours', 'cms.area.routes', 'cms.area.pages', 'cms.area.articles', 'cms.media'],
  },
  {
    code: 'SEO_MANAGER', name: 'SEO Manager', audience: 'STAFF', system: true,
    description: 'Maintains SEO metadata across all content.',
    permissions: ['cms.access', 'cms.area.seo', 'cms.content.edit_any', 'cms.activity'],
  },
  // ---------------------------------------------------------------- agency roles
  { code: 'AGENCY_ADMIN', name: 'Agency Admin', audience: 'AGENCY', system: true, description: 'Agency owner: everything in the Business portal.', permissions: permissionsFor('AGENCY') },
  {
    code: 'AGENCY_BOOKER', name: 'Agency Booking Agent', audience: 'AGENCY', system: true,
    description: 'Searches and books for customers.',
    permissions: ['b2b.access', 'b2b.booking.view', 'b2b.booking.create', 'b2b.booking.cancel', 'b2b.customer.manage'],
  },
  {
    code: 'AGENCY_ACCOUNTANT', name: 'Agency Accountant', audience: 'AGENCY', system: true,
    description: 'Wallet, statements and reports.',
    permissions: ['b2b.access', 'b2b.booking.view', 'b2b.wallet.view', 'b2b.wallet.topup', 'b2b.report.view'],
  },
  {
    code: 'TRAVEL_APPROVER', name: 'Travel Approver', audience: 'AGENCY', system: true,
    description: 'Company accounts (7.7): approves or declines out-of-policy trips.',
    permissions: ['b2b.access', 'b2b.booking.view', 'b2b.trip.approve', 'b2b.report.view'],
  },
];

/** CMS role codes, i.e. the roles the CMS app's own user screen manages. */
export const CMS_ROLE_CODES = ['CMS_ADMIN', 'CONTENT_MANAGER', 'CONTENT_EDITOR', 'MARKETING_MANAGER', 'SEO_MANAGER'] as const;

// ---------------------------------------------------------------- maker-checker

/** Actions that can require a second person's approval. Policies (enabled, threshold) live in the DB. */
export const APPROVAL_ACTIONS = {
  'refund.process': { label: 'Mark refund as paid out', permission: 'refund.process', defaultEnabled: true },
  'finance.wallet.adjust': { label: 'Manual wallet adjustment', permission: 'finance.wallet.adjust', defaultEnabled: true },
  'finance.credit.manage': { label: 'Change agency credit limit', permission: 'finance.credit.manage', defaultEnabled: true },
  'finance.supplier.pay': { label: 'Record a payment to a supplier', permission: 'finance.supplier.pay', defaultEnabled: true },
  'pricing.rule.publish': { label: 'Publish or retire a pricing rule', permission: 'pricing.manage', defaultEnabled: true },
  'finance.fx.set': { label: 'Set an exchange rate', permission: 'finance.fx.manage', defaultEnabled: true },
} as const satisfies Record<string, { label: string; permission: Permission; defaultEnabled: boolean }>;
export type ApprovalAction = keyof typeof APPROVAL_ACTIONS;
export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'FAILED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

// ---------------------------------------------------------------- agencies

export const AGENCY_STATUSES = ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED', 'INACTIVE'] as const;
export type AgencyStatus = (typeof AGENCY_STATUSES)[number];
/**
 * Allowed agency status changes (spec §4.2). UNDER_REVIEW → PENDING is Operations asking for changes.
 * Agency users can sign in while PENDING, UNDER_REVIEW or REJECTED to see their application; only
 * APPROVED agencies can use the portal's business features.
 */
export const AGENCY_TRANSITIONS: Record<AgencyStatus, readonly AgencyStatus[]> = {
  PENDING: ['UNDER_REVIEW', 'REJECTED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'PENDING'],
  APPROVED: ['SUSPENDED', 'INACTIVE'],
  REJECTED: ['UNDER_REVIEW'],
  SUSPENDED: ['APPROVED', 'INACTIVE'],
  INACTIVE: ['APPROVED'],
};

/** Shape the apps receive from `/auth/me`. */
export interface SessionPrincipal {
  id: string;
  email: string;
  fullName: string;
  /** The user's language (7.1); English when not set. */
  language?: string;
  roles: { code: string; name: string }[];
  permissions: Permission[];
}
