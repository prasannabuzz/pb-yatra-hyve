import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  type AnyPgColumn,
  check,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: 'number' });

// ---------------------------------------------------------------- identity

/**
 * Customer accounts (optional — guests can book too). 7.6: an agency storefront keeps its own customers
 * (`storefront_id`); the same email can have an account on YatraHyve and on each storefront.
 */
export const users = pgTable('users', {
  id: id(),
  email: varchar('email', { length: 254 }).notNull(),
  storefrontId: uuid('storefront_id').references((): AnyPgColumn => agencyStorefronts.id),
  passwordHash: text('password_hash').notNull(),
  fullName: varchar('full_name', { length: 120 }).notNull(),
  phone: varchar('phone', { length: 20 }),
  /** Set when the customer enters the code we emailed (2.1). Cleared if the email changes. */
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  /** Set when the customer enters the code we texted. Cleared when the phone number changes. */
  phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  tokenVersion: integer('token_version').notNull().default(0),
  /** 4.5: agreed to marketing emails (offers and news). Every change is in marketing_consent_log. */
  marketingConsent: boolean('marketing_consent').notNull().default(false),
  marketingConsentAt: timestamp('marketing_consent_at', { withTimezone: true }),
  /** 7.1: the language of the customer's emails and texts (`en`, `ne`); set from the site's language. */
  language: varchar('language', { length: 8 }).notNull().default('en'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex('users_email_storefront_uq').on(sql`coalesce(${t.storefrontId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.email),
  index('users_storefront_idx').on(t.storefrontId),
]);

/**
 * One-time codes that prove a customer controls an email address or phone number (2.1). Only a hash of the
 * code is stored; `target` is the address the code was sent to, so a code can't verify a different one.
 */
export const verificationCodes = pgTable(
  'verification_codes',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: varchar('purpose', { length: 10 }).notNull(), // EMAIL | PHONE
    target: varchar('target', { length: 254 }).notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('verification_codes_user_idx').on(t.userId, t.purpose, t.createdAt), check('verification_codes_purpose_chk', sql`${t.purpose} in ('EMAIL','PHONE')`)],
);

/** People a customer books for often. Filled into checkout; never shared with other customers. */
export const customerTravellers = pgTable(
  'customer_travellers',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 8 }).notNull(),
    firstName: varchar('first_name', { length: 40 }).notNull(),
    lastName: varchar('last_name', { length: 40 }).notNull(),
    gender: varchar('gender', { length: 6 }).notNull(),
    dateOfBirth: date('date_of_birth'),
    nationality: varchar('nationality', { length: 2 }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('customer_travellers_user_idx').on(t.userId),
    check('customer_travellers_gender_chk', sql`${t.gender} in ('MALE','FEMALE')`),
  ],
);

/** One-time codes for customer password reset. Only a hash of the code is stored. */
export const passwordResets = pgTable(
  'password_resets',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('password_resets_user_idx').on(t.userId, t.createdAt)],
);

// ---------------------------------------------------------------- identity & access (shared by every app)

/**
 * YatraHyve employees. One account per person; which apps they reach (Operations, CMS) and what they
 * can do there comes from their roles. Replaces the former admin_users + cms_users tables.
 */
export const staffUsers = pgTable('staff_users', {
  id: id(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  fullName: varchar('full_name', { length: 120 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  /** Bumped on password change, disable or role change: every existing session token stops working. */
  tokenVersion: integer('token_version').notNull().default(0),
  /** Set when an administrator chose the password (new account or reset): the person must pick their own before doing anything else (4.6). */
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

/** Permission catalogue, synced from @yatrahyve/shared at boot. */
export const permissions = pgTable('permissions', {
  code: varchar('code', { length: 60 }).primaryKey(),
  audience: varchar('audience', { length: 10 }).notNull(), // STAFF | AGENCY
  groupName: varchar('group_name', { length: 40 }).notNull(),
  label: varchar('label', { length: 200 }).notNull(),
  sensitive: boolean('sensitive').notNull().default(false),
  /** Set when the code no longer defines the permission; grants are kept but ignored. */
  retiredAt: timestamp('retired_at', { withTimezone: true }),
});

export const roles = pgTable(
  'roles',
  {
    id: id(),
    code: varchar('code', { length: 40 }).notNull(),
    name: varchar('name', { length: 80 }).notNull(),
    description: text('description'),
    audience: varchar('audience', { length: 10 }).notNull(), // STAFF | AGENCY
    /** System roles can't be deleted. */
    isSystem: boolean('is_system').notNull().default(false),
    /** Agency-defined roles (future). Null = platform role. */
    agencyId: uuid('agency_id'),
    /** When default grants were applied. Null = apply on next boot. */
    seededAt: timestamp('seeded_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('roles_code_uq').on(t.code).where(sql`agency_id IS NULL`)],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permission: varchar('permission', { length: 60 })
      .notNull()
      .references(() => permissions.code),
    grantedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

export const staffUserRoles = pgTable(
  'staff_user_roles',
  {
    staffUserId: uuid('staff_user_id')
      .notNull()
      .references(() => staffUsers.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    grantedBy: uuid('granted_by'),
    grantedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.staffUserId, t.roleId] }), index('staff_user_roles_role_idx').on(t.roleId)],
);

/** Travel agencies (and sub-agents, via parent_agency_id). Full onboarding/KYC arrives with the Business portal. */
export const agencies = pgTable(
  'agencies',
  {
    id: id(),
    code: varchar('code', { length: 20 }).notNull().unique(),
    legalName: varchar('legal_name', { length: 200 }).notNull(),
    tradeName: varchar('trade_name', { length: 200 }),
    panVatNumber: varchar('pan_vat_number', { length: 20 }),
    email: varchar('email', { length: 254 }).notNull(),
    phone: varchar('phone', { length: 20 }),
    address: text('address'),
    city: varchar('city', { length: 80 }),
    website: varchar('website', { length: 200 }),
    /** Tourism or IATA licence number, when the agency has one. */
    licenceNumber: varchar('licence_number', { length: 60 }),
    contactName: varchar('contact_name', { length: 120 }),
    contactPhone: varchar('contact_phone', { length: 20 }),
    /** SELF: registered on YatraHyve Business. OPS: created by Operations. */
    registeredVia: varchar('registered_via', { length: 8 }).notNull().default('OPS'),
    /** When the agency last sent its application for review. */
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    status: varchar('status', { length: 16 }).notNull(), // AgencyStatus
    parentAgencyId: uuid('parent_agency_id').references((): AnyPgColumn => agencies.id),
    /** 7.5: the group a top-level agency is in, which sets how deep its hierarchy may go. Sub-agents follow their top. */
    groupId: uuid('group_id').references((): AnyPgColumn => agencyGroups.id),
    /** 7.7: AGENCY (a travel agency) or CORPORATE (a company booking its employees' travel). */
    accountType: varchar('account_type', { length: 10 }).notNull().default('AGENCY'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('agencies_status_idx').on(t.status),
    index('agencies_parent_idx').on(t.parentAgencyId),
    index('agencies_group_idx').on(t.groupId),
    check('agencies_parent_not_self_chk', sql`${t.parentAgencyId} is null or ${t.parentAgencyId} <> ${t.id}`),
    check('agencies_account_type_chk', sql`${t.accountType} in ('AGENCY','CORPORATE')`),
  ],
);

/**
 * Agency groups (7.5): set by Operations, each with how many levels of sub-agents its agencies' hierarchies may have.
 * A top-level agency without a group uses AGENCY_HIERARCHY_MAX_DEPTH.
 */
export const agencyGroups = pgTable(
  'agency_groups',
  {
    id: id(),
    code: varchar('code', { length: 20 }).notNull().unique(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    maxDepth: integer('max_depth').notNull(),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('agency_groups_depth_chk', sql`${t.maxDepth} >= 0 and ${t.maxDepth} <= 5`)],
);

/**
 * Permission templates (7.5): a parent's named sets of what its sub-agents may do, and optionally what each role
 * keeps there. Sub-agents linked to a template follow its changes.
 */
export const subAgentTemplates = pgTable(
  'sub_agent_templates',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .references((): AnyPgColumn => agencies.id),
    name: varchar('name', { length: 80 }).notNull(),
    description: text('description'),
    allowedPermissions: jsonb('allowed_permissions').$type<string[]>().notNull().default([]),
    /** Role code → the permissions users with that role keep in the sub-agent. A role not listed keeps all. */
    rolePermissions: jsonb('role_permissions').$type<Record<string, string[]>>().notNull().default({}),
    updatedByAgencyUser: uuid('updated_by_agency_user').references((): AnyPgColumn => agencyUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('sub_agent_templates_name_uq').on(t.agencyId, sql`lower(${t.name})`)],
);

/**
 * What a parent agency allows a sub-agent (5.6): the portal permissions its users can have, and the parent's share
 * of the commission it earns. One row per sub-agent.
 */
export const subAgentSettings = pgTable(
  'sub_agent_settings',
  {
    agencyId: uuid('agency_id')
      .primaryKey()
      .references(() => agencies.id),
    allowedPermissions: jsonb('allowed_permissions').$type<string[]>().notNull().default([]),
    commissionSharePercent: numeric('commission_share_percent', { precision: 5, scale: 2, mode: 'number' }).notNull().default(0),
    /** 7.5: the template these settings follow, if any. */
    templateId: uuid('template_id').references((): AnyPgColumn => subAgentTemplates.id, { onDelete: 'set null' }),
    /** 7.5: role code → what users with that role keep here (from the template). A role not listed keeps all. */
    rolePermissions: jsonb('role_permissions').$type<Record<string, string[]>>().notNull().default({}),
    updatedByAgencyUser: uuid('updated_by_agency_user').references((): AnyPgColumn => agencyUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('sub_agent_settings_share_chk', sql`${t.commissionSharePercent} >= 0 and ${t.commissionSharePercent} <= 100`)],
);

export const agencyStatusHistory = pgTable(
  'agency_status_history',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    fromStatus: varchar('from_status', { length: 16 }),
    toStatus: varchar('to_status', { length: 16 }).notNull(),
    reason: text('reason'),
    actorId: uuid('actor_id').references(() => staffUsers.id),
    /** Set when the agency itself made the change (submitting its application). */
    agencyUserId: uuid('agency_user_id').references((): AnyPgColumn => agencyUsers.id),
    createdAt: createdAt(),
  },
  (t) => [index('agency_status_history_agency_idx').on(t.agencyId, t.createdAt)],
);

/** People who sign in to YatraHyve Business on behalf of an agency. */
export const agencyUsers = pgTable(
  'agency_users',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    email: varchar('email', { length: 254 }).notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    fullName: varchar('full_name', { length: 120 }).notNull(),
    phone: varchar('phone', { length: 20 }),
    isActive: boolean('is_active').notNull().default(true),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    tokenVersion: integer('token_version').notNull().default(0),
    /** 7.1: the portal's language for this user, and of the emails sent to them. */
    language: varchar('language', { length: 8 }).notNull().default('en'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('agency_users_agency_idx').on(t.agencyId)],
);

export const agencyUserRoles = pgTable(
  'agency_user_roles',
  {
    agencyUserId: uuid('agency_user_id')
      .notNull()
      .references(() => agencyUsers.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    grantedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.agencyUserId, t.roleId] })],
);

/**
 * Documents an agency sends with its application (5.1). The bytes live in private storage
 * (AGENCY_DOCS_DIR), never in the public media library, and are only served to the agency and Operations.
 */
export const agencyDocuments = pgTable(
  'agency_documents',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    kind: varchar('kind', { length: 24 }).notNull(), // AgencyDocumentKind
    fileName: varchar('file_name', { length: 200 }).notNull(),
    contentType: varchar('content_type', { length: 60 }).notNull(),
    size: integer('size').notNull(),
    storageKey: varchar('storage_key', { length: 200 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('PENDING'), // AgencyDocumentStatus
    reason: text('reason'),
    uploadedByUserId: uuid('uploaded_by_user_id').references(() => agencyUsers.id),
    uploadedByStaffId: uuid('uploaded_by_staff_id').references(() => staffUsers.id),
    reviewedBy: uuid('reviewed_by').references(() => staffUsers.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: createdAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('agency_documents_agency_idx').on(t.agencyId, t.createdAt)],
);

/**
 * The agency's own markup (5.4), on top of its YatraHyve (B2B) price: per product, optionally per route. The most
 * specific active rule wins. The agency collects it from its customer; it is never YatraHyve revenue.
 */
export const agencyMarkups = pgTable(
  'agency_markups',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    productType: varchar('product_type', { length: 8 }).notNull(),
    origin: varchar('origin', { length: 8 }),
    destination: varchar('destination', { length: 8 }),
    calc: varchar('calc', { length: 8 }).notNull(),
    value: numeric('value', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    active: boolean('active').notNull().default(true),
    /** 7.5: SELF = the agency's own sales; BRANCH = its sub-agents' sales, at every level below it. */
    appliesTo: varchar('applies_to', { length: 8 }).notNull().default('SELF'),
    updatedBy: uuid('updated_by').references(() => agencyUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('agency_markups_scope_uq').on(t.agencyId, t.appliesTo, t.productType, sql`coalesce(${t.origin}, '')`, sql`coalesce(${t.destination}, '')`),
    check('agency_markups_applies_chk', sql`${t.appliesTo} in ('SELF','BRANCH')`),
    check('agency_markups_calc_chk', sql`${t.calc} in ('FIXED','PERCENT')`),
    check('agency_markups_value_chk', sql`${t.value} >= 0`),
  ],
);

/** The least and most an agency may add per passenger or seat (5.4). `agency_id` null = the default for all. */
export const agencyMarkupLimits = pgTable(
  'agency_markup_limits',
  {
    id: id(),
    agencyId: uuid('agency_id').references(() => agencies.id),
    productType: varchar('product_type', { length: 8 }).notNull(),
    minAmount: numeric('min_amount', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    maxAmount: numeric('max_amount', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('agency_markup_limits_scope_uq').on(sql`coalesce(${t.agencyId}, '00000000-0000-0000-0000-000000000000'::uuid)`, t.productType),
    check('agency_markup_limits_range_chk', sql`${t.minAmount} >= 0 and ${t.maxAmount} >= ${t.minAmount}`),
  ],
);

/**
 * The agency's own customers (5.3): its data, not YatraHyve accounts. They can't sign in, are never matched to
 * consumer accounts and are never used for YatraHyve marketing.
 */
export const agencyCustomers = pgTable(
  'agency_customers',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    fullName: varchar('full_name', { length: 120 }).notNull(),
    email: varchar('email', { length: 254 }),
    phone: varchar('phone', { length: 20 }),
    address: text('address'),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => agencyUsers.id, { onDelete: 'set null' }),
    lastBookedAt: timestamp('last_booked_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('agency_customers_agency_idx').on(t.agencyId, t.fullName), index('agency_customers_agency_email_idx').on(t.agencyId, t.email)],
);

/**
 * People an agency customer books for (themselves, family, a group). ID or passport numbers are encrypted at rest
 * (AGENCY_DATA_KEY); only the last four characters are kept in clear, for display.
 */
export const agencyCustomerTravellers = pgTable(
  'agency_customer_travellers',
  {
    id: id(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => agencyCustomers.id, { onDelete: 'cascade' }),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    title: varchar('title', { length: 8 }).notNull(),
    firstName: varchar('first_name', { length: 40 }).notNull(),
    lastName: varchar('last_name', { length: 40 }).notNull(),
    gender: varchar('gender', { length: 6 }).notNull(),
    dateOfBirth: date('date_of_birth'),
    nationality: varchar('nationality', { length: 2 }).notNull(),
    documentType: varchar('document_type', { length: 12 }), // AgencyTravellerDocumentType
    documentNumberEncrypted: text('document_number_encrypted'),
    documentNumberLast4: varchar('document_number_last4', { length: 4 }),
    documentCountry: varchar('document_country', { length: 2 }),
    documentExpiry: date('document_expiry'),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('agency_customer_travellers_customer_idx').on(t.customerId),
    check('agency_customer_travellers_gender_chk', sql`${t.gender} in ('MALE','FEMALE')`),
  ],
);

/** Contracts and agreements with an agency (5.1): commission agreement, NDA, and so on, with the signed copy. */
export const agencyContracts = pgTable(
  'agency_contracts',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    kind: varchar('kind', { length: 24 }).notNull(), // AgencyContractKind
    title: varchar('title', { length: 200 }).notNull(),
    reference: varchar('reference', { length: 80 }),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on'),
    notes: text('notes'),
    fileName: varchar('file_name', { length: 200 }),
    contentType: varchar('content_type', { length: 60 }),
    size: integer('size'),
    storageKey: varchar('storage_key', { length: 200 }),
    /** Set when Operations ends the agreement early. */
    terminatedAt: timestamp('terminated_at', { withTimezone: true }),
    terminatedReason: text('terminated_reason'),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('agency_contracts_agency_idx').on(t.agencyId, t.startsOn)],
);

/** One-time codes for agency user password reset (5.1). Only a hash of the code is stored. */
export const agencyPasswordResets = pgTable(
  'agency_password_resets',
  {
    id: id(),
    agencyUserId: uuid('agency_user_id')
      .notNull()
      .references(() => agencyUsers.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('agency_password_resets_user_idx').on(t.agencyUserId, t.createdAt)],
);

/** Maker-checker: which sensitive actions need a second person, and above what amount. */
export const approvalPolicies = pgTable('approval_policies', {
  action: varchar('action', { length: 60 }).primaryKey(), // ApprovalAction
  enabled: boolean('enabled').notNull(),
  /** Only amounts at or above this need approval (null = always). */
  minAmount: money('min_amount'),
  updatedBy: uuid('updated_by').references(() => staffUsers.id),
  updatedAt: updatedAt(),
});

/** A sensitive action waiting for (or decided by) a second person. The requester can never approve. */
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: id(),
    action: varchar('action', { length: 60 }).notNull(),
    status: varchar('status', { length: 12 }).notNull(), // ApprovalStatus
    /** Validated input the action will execute with once approved. */
    payload: jsonb('payload').notNull(),
    amount: money('amount'),
    entityType: varchar('entity_type', { length: 40 }),
    entityId: varchar('entity_id', { length: 60 }),
    summary: varchar('summary', { length: 300 }).notNull(),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => staffUsers.id),
    requestNote: text('request_note'),
    decidedBy: uuid('decided_by').references(() => staffUsers.id),
    decisionNote: text('decision_note'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    result: jsonb('result'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('approval_requests_status_idx').on(t.status, t.createdAt),
    // One open request per action + entity: no duplicate pending approvals for the same refund.
    uniqueIndex('approval_requests_one_pending_uq').on(t.action, t.entityType, t.entityId).where(sql`status = 'PENDING'`),
  ],
);

// ---------------------------------------------------------------- reference data

export const airlines = pgTable('airlines', {
  code: varchar('code', { length: 3 }).primaryKey(), // IATA
  name: varchar('name', { length: 100 }).notNull(),
  providerCode: varchar('provider_code', { length: 40 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

/** Airports synced from provider sector lists — reference data, not inventory. */
export const airports = pgTable(
  'airports',
  {
    code: varchar('code', { length: 4 }).primaryKey(),
    name: varchar('name', { length: 120 }).notNull(),
    city: varchar('city', { length: 120 }),
    country: varchar('country', { length: 2 }),
    providers: text('providers').array().notNull().default(sql`'{}'::text[]`),
    isActive: boolean('is_active').notNull().default(true),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('airports_name_idx').on(t.name)],
);

// ---------------------------------------------------------------- search

/** Search log (analytics / monitoring). */
export const flightSearches = pgTable(
  'flight_searches',
  {
    id: id(),
    userId: uuid('user_id').references(() => users.id),
    origin: varchar('origin', { length: 4 }).notNull(),
    destination: varchar('destination', { length: 4 }).notNull(),
    departureDate: date('departure_date').notNull(),
    returnDate: date('return_date'),
    tripType: varchar('trip_type', { length: 12 }).notNull(),
    nationality: varchar('nationality', { length: 2 }).notNull(),
    adults: integer('adults').notNull(),
    children: integer('children').notNull(),
    resultCount: integer('result_count').notNull().default(0),
    errorCode: varchar('error_code', { length: 40 }),
    durationMs: integer('duration_ms'),
    createdAt: createdAt(),
  },
  (t) => [index('flight_searches_created_idx').on(t.createdAt)],
);

/** Short-lived offer cache so the server — not the browser — owns prices. Purged after expiry. */
export const searchOffers = pgTable(
  'search_offers',
  {
    id: id(),
    searchId: uuid('search_id')
      .notNull()
      .references(() => flightSearches.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 40 }).notNull(),
    providerOfferId: text('provider_offer_id').notNull(), // e.g. Buddha Air flight_search_id
    direction: varchar('direction', { length: 10 }).notNull(),
    offer: jsonb('offer').notNull(), // PricedOffer + normalized provider offer
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('search_offers_expires_idx').on(t.expiresAt), index('search_offers_search_idx').on(t.searchId)],
);

// ---------------------------------------------------------------- bookings

export const bookings = pgTable(
  'bookings',
  {
    id: id(),
    reference: varchar('reference', { length: 12 }).notNull().unique(), // YHxxxxxx (legacy EYxxxxxx)
    idempotencyKey: varchar('idempotency_key', { length: 80 }).notNull().unique(),
    /** FLIGHT | BUS | ESIM | HOTEL | TOUR | INSURANCE | RENTAL — selects the status machine (packages/shared PRODUCT_LIFECYCLES). */
    productType: varchar('product_type', { length: 16 }).notNull().default('FLIGHT'),
    /** B2C (consumer site), B2B (agency portal / API) or B2B2C (an agency's storefront, 7.6). */
    channel: varchar('channel', { length: 8 }).notNull().default('B2C'),
    /** 7.6: the agency storefront it was booked on (B2B2C). The agency is the storefront's. */
    storefrontId: uuid('storefront_id').references((): AnyPgColumn => agencyStorefronts.id),
    /** Customer account, when the traveller booked signed in (B2C). */
    userId: uuid('user_id').references(() => users.id),
    agencyId: uuid('agency_id').references(() => agencies.id),
    agencyUserId: uuid('agency_user_id').references(() => agencyUsers.id),
    /** Supplier code (e.g. BUDDHA_AIR). */
    provider: varchar('provider', { length: 40 }).notNull(),
    // Flight-only columns below are required for FLIGHT by bookings_flight_fields_chk.
    airlineCode: varchar('airline_code', { length: 3 }).references(() => airlines.code),
    /** Our transaction id sent to the supplier at fulfilment — reconciliation key. */
    providerTransactionId: varchar('provider_transaction_id', { length: 40 }).notNull().unique(),
    status: varchar('status', { length: 32 }).notNull(),
    tripType: varchar('trip_type', { length: 12 }),
    nationality: varchar('nationality', { length: 2 }),
    adults: integer('adults'),
    children: integer('children'),
    contactName: varchar('contact_name', { length: 120 }).notNull(),
    contactEmail: varchar('contact_email', { length: 254 }).notNull(),
    contactPhone: varchar('contact_phone', { length: 20 }).notNull(),
    /** 7.1: the language the booking was made in; its emails and texts use it. */
    locale: varchar('locale', { length: 8 }).notNull().default('en'),
    /** 7.2: the market the customer booked in (its payment methods apply). Agency bookings: the default market. */
    market: varchar('market', { length: 2 }).notNull().default('NP'),
    currency: varchar('currency', { length: 3 }).notNull().default('NPR'),
    netFareTotal: money('net_fare_total').notNull(), // owed to airline
    /**
     * Foreign-currency suppliers (6.1): the supplier's net price in its currency and the applied rate (rupees per
     * unit, buffer included) that turned it into `net_fare_total`. All three set, or none (a rupee supplier).
     */
    supplierCurrency: varchar('supplier_currency', { length: 3 }),
    supplierAmount: money('supplier_amount'),
    fxRate: numeric('fx_rate', { precision: 14, scale: 4, mode: 'number' }),
    fxRateId: uuid('fx_rate_id').references(() => exchangeRates.id),
    serviceFeeTotal: money('service_fee_total').notNull(),
    /** Pricing-rule components (1.4); total = net + markup + service fee − discount. */
    markupTotal: money('markup_total').notNull().default(0),
    discountTotal: money('discount_total').notNull().default(0),
    /** Earned by the agency on B2B bookings; not part of what the customer pays. */
    agencyCommissionTotal: money('agency_commission_total').notNull().default(0),
    /** The agency's own markup (5.4): collected by the agency from its customer, on top of `total_amount`. */
    agencyMarkupTotal: money('agency_markup_total').notNull().default(0),
    /** The agency customer the booking is for (5.3); cleared if the agency deletes the customer. */
    agencyCustomerId: uuid('agency_customer_id').references(() => agencyCustomers.id, { onDelete: 'set null' }),
    /** 7.3: the API client that made the booking through the public API (its webhooks follow the booking). */
    apiClientId: uuid('api_client_id').references((): AnyPgColumn => apiClients.id),
    /** 7.4: sold by a distributor under this agreement, at its net rates. */
    distributionAgreementId: uuid('distribution_agreement_id').references((): AnyPgColumn => distributionAgreements.id),
    /** Coupon (4.1): the code used and its part of `discountTotal`. */
    couponCode: varchar('coupon_code', { length: 24 }),
    couponDiscountTotal: money('coupon_discount_total').notNull().default(0),
    totalAmount: money('total_amount').notNull(), // charged to customer
    fareBreakdown: jsonb('fare_breakdown').notNull(),
    pnr: varchar('pnr', { length: 20 }),
    holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }),
    ticketingAttempts: integer('ticketing_attempts').notNull().default(0),
    reconcileAttempts: integer('reconcile_attempts').notNull().default(0),
    lastError: text('last_error'),
    version: integer('version').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('bookings_status_idx').on(t.status),
    index('bookings_created_idx').on(t.createdAt),
    index('bookings_pnr_idx').on(t.pnr),
    index('bookings_email_idx').on(t.contactEmail),
    index('bookings_user_idx').on(t.userId),
    index('bookings_product_status_idx').on(t.productType, t.status),
    index('bookings_agency_idx').on(t.agencyId, t.createdAt),
    // An agency's bookings by the staff member who made them (5.2).
    index('bookings_agency_user_idx').on(t.agencyUserId, t.createdAt),
    index('bookings_agency_customer_idx').on(t.agencyCustomerId, t.createdAt),
    index('bookings_storefront_idx').on(t.storefrontId, t.createdAt),
    check('bookings_product_type_chk', sql`${t.productType} in ('FLIGHT','BUS','ESIM','HOTEL','TOUR','INSURANCE','RENTAL')`),
    check(
      'bookings_fx_chk',
      sql`(${t.supplierCurrency} is null and ${t.supplierAmount} is null and ${t.fxRate} is null) or (${t.supplierCurrency} is not null and ${t.supplierAmount} is not null and ${t.fxRate} is not null and ${t.fxRate} > 0)`,
    ),
    check(
      'bookings_channel_chk',
      sql`(${t.channel} = 'B2C' and ${t.agencyId} is null and ${t.agencyUserId} is null and ${t.storefrontId} is null) or (${t.channel} = 'B2B' and ${t.agencyId} is not null and ${t.storefrontId} is null) or (${t.channel} = 'B2B2C' and ${t.agencyId} is null and ${t.agencyUserId} is null and ${t.storefrontId} is not null)`,
    ),
    check(
      'bookings_flight_fields_chk',
      sql`${t.productType} <> 'FLIGHT' or (${t.airlineCode} is not null and ${t.tripType} is not null and ${t.nationality} is not null and ${t.adults} is not null and ${t.children} is not null)`,
    ),
  ],
);

export const bookingSegments = pgTable(
  'booking_segments',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    direction: varchar('direction', { length: 10 }).notNull(),
    providerOfferId: text('provider_offer_id').notNull(), // current flight_search_id (refreshed on revalidation)
    airlineCode: varchar('airline_code', { length: 3 }).notNull(),
    airlineName: varchar('airline_name', { length: 100 }).notNull(),
    flightNumber: varchar('flight_number', { length: 12 }).notNull(),
    origin: varchar('origin', { length: 4 }).notNull(),
    destination: varchar('destination', { length: 4 }).notNull(),
    departureDate: date('departure_date').notNull(),
    departureTime: varchar('departure_time', { length: 5 }),
    arrivalTime: varchar('arrival_time', { length: 5 }),
    fareClass: varchar('fare_class', { length: 20 }),
    offerSnapshot: jsonb('offer_snapshot').notNull(),
    /**
     * International flights (6.3): one row per flight; `slice_index` is the direction (0 outbound, 1 return) and
     * `segment_index` the flight's place in it; the arrival date can differ from the departure date.
     */
    arrivalDate: date('arrival_date'),
    sliceIndex: integer('slice_index'),
    segmentIndex: integer('segment_index'),
    createdAt: createdAt(),
  },
  (t) => [index('booking_segments_booking_idx').on(t.bookingId), index('booking_segments_date_idx').on(t.departureDate)],
);

export const bookingPassengers = pgTable(
  'booking_passengers',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    paxType: varchar('pax_type', { length: 6 }).notNull(),
    title: varchar('title', { length: 6 }).notNull(),
    firstName: varchar('first_name', { length: 60 }).notNull(),
    lastName: varchar('last_name', { length: 60 }).notNull(),
    gender: varchar('gender', { length: 6 }).notNull(),
    nationality: varchar('nationality', { length: 2 }).notNull(),
    dateOfBirth: date('date_of_birth'),
    royalClubCardNumber: varchar('royal_club_card_number', { length: 30 }),
    /**
     * Travel document (6.1), when the product needs one (international flights, insurance…). The number is
     * encrypted (AGENCY_DATA_KEY, bound to this row); only its last four characters are kept in clear.
     */
    documentType: varchar('document_type', { length: 16 }),
    documentNumberEncrypted: text('document_number_encrypted'),
    documentNumberLast4: varchar('document_number_last4', { length: 4 }),
    documentCountry: varchar('document_country', { length: 2 }),
    documentExpiry: date('document_expiry'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('booking_passengers_pos_uq').on(t.bookingId, t.position),
    index('booking_passengers_name_idx').on(t.lastName, t.firstName),
  ],
);

// ---------------------------------------------------------------- buses (2.2)

/**
 * Bus trips seen in search, one row per supplier trip (refreshed on every search). Our id is what the
 * customer passes to the seat-layout and booking calls; `trip` is the supplier's trip as last seen and
 * `pricing` the rules its shown price came from.
 */
export const busTrips = pgTable(
  'bus_trips',
  {
    id: id(),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    supplierTripId: text('supplier_trip_id').notNull(),
    operatorName: varchar('operator_name', { length: 120 }).notNull(),
    busType: varchar('bus_type', { length: 80 }).notNull(),
    origin: varchar('origin', { length: 8 }).notNull(),
    destination: varchar('destination', { length: 8 }).notNull(),
    departureDate: date('departure_date').notNull(),
    departureTime: varchar('departure_time', { length: 5 }).notNull(),
    trip: jsonb('trip').notNull(),
    pricing: jsonb('pricing').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('bus_trips_supplier_trip_uq').on(t.supplier, t.supplierTripId),
    index('bus_trips_route_idx').on(t.origin, t.destination, t.departureDate),
  ],
);

/** The trip a bus booking is for (one per booking), as booked. */
export const bookingBusTrips = pgTable(
  'booking_bus_trips',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    busTripId: uuid('bus_trip_id').references(() => busTrips.id, { onDelete: 'set null' }),
    supplierTripId: text('supplier_trip_id').notNull(),
    operatorName: varchar('operator_name', { length: 120 }).notNull(),
    busType: varchar('bus_type', { length: 80 }).notNull(),
    origin: varchar('origin', { length: 8 }).notNull(),
    originName: varchar('origin_name', { length: 80 }).notNull(),
    destination: varchar('destination', { length: 8 }).notNull(),
    destinationName: varchar('destination_name', { length: 80 }).notNull(),
    departureDate: date('departure_date').notNull(),
    departureTime: varchar('departure_time', { length: 5 }).notNull(),
    arrivalDate: date('arrival_date').notNull(),
    arrivalTime: varchar('arrival_time', { length: 5 }).notNull(),
    boardingPoint: jsonb('boarding_point').notNull(),
    droppingPoint: jsonb('dropping_point').notNull(),
    cancellationPolicy: jsonb('cancellation_policy').notNull(),
    /** The supplier's hold; needed to confirm or release it. */
    holdReference: varchar('hold_reference', { length: 60 }),
    tripSnapshot: jsonb('trip_snapshot').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('booking_bus_trips_date_idx').on(t.departureDate)],
);

export const BUS_SEAT_STATUSES = ['PENDING', 'HELD', 'CONFIRMED', 'RELEASED', 'CANCELLED'] as const;

/**
 * One seat per passenger. A seat can be live (PENDING, HELD, CONFIRMED) on only one of our bookings at a
 * time (`booking_bus_seats_live_uq`), so we never sell the same seat twice even if a supplier would let us.
 */
export const bookingBusSeats = pgTable(
  'booking_bus_seats',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    passengerId: uuid('passenger_id')
      .notNull()
      .unique()
      .references(() => bookingPassengers.id, { onDelete: 'cascade' }),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    supplierTripId: text('supplier_trip_id').notNull(),
    seatNumber: varchar('seat_number', { length: 8 }).notNull(),
    deck: varchar('deck', { length: 5 }).notNull(),
    age: integer('age'),
    /** The supplier's fare for this seat, and what the customer pays for it. */
    supplierFare: money('supplier_fare').notNull(),
    sellingFare: money('selling_fare').notNull(),
    status: varchar('status', { length: 12 }).notNull(),
    ticketNumber: varchar('ticket_number', { length: 40 }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('booking_bus_seats_seat_uq').on(t.bookingId, t.seatNumber),
    uniqueIndex('booking_bus_seats_live_uq')
      .on(t.supplier, t.supplierTripId, t.seatNumber)
      .where(sql`status in ('PENDING','HELD','CONFIRMED')`),
    check('booking_bus_seats_status_chk', sql`${t.status} in ('PENDING','HELD','CONFIRMED','RELEASED','CANCELLED')`),
    check('booking_bus_seats_deck_chk', sql`${t.deck} in ('LOWER','UPPER')`),
  ],
);

// ---------------------------------------------------------------- eSIM (6.2)

/**
 * The eSIM catalogue as last synced from each supplier. A package the supplier stops offering is kept (bookings
 * point at it) but marked inactive. Operations can hide a package it doesn't want to sell.
 */
export const esimPackages = pgTable(
  'esim_packages',
  {
    id: id(),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    supplierPackageId: varchar('supplier_package_id', { length: 160 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    /** LOCAL | REGIONAL | GLOBAL */
    kind: varchar('kind', { length: 10 }).notNull(),
    /** Country code (LOCAL) or region slug it is listed under. */
    destination: varchar('destination', { length: 60 }).notNull(),
    destinationName: varchar('destination_name', { length: 120 }).notNull(),
    countries: jsonb('countries').notNull(),
    operatorName: varchar('operator_name', { length: 120 }).notNull(),
    dataMb: integer('data_mb'),
    unlimited: boolean('unlimited').notNull().default(false),
    dataLabel: varchar('data_label', { length: 40 }).notNull(),
    validityDays: integer('validity_days').notNull(),
    voiceMinutes: integer('voice_minutes'),
    sms: integer('sms'),
    networks: jsonb('networks').notNull(),
    fairUsage: text('fair_usage'),
    kyc: boolean('kyc').notNull().default(false),
    rechargeable: boolean('rechargeable').notNull().default(false),
    /** Our cost per eSIM, in the supplier's currency. */
    supplierCurrency: varchar('supplier_currency', { length: 3 }).notNull(),
    supplierPrice: numeric('supplier_price', { precision: 12, scale: 4, mode: 'number' }).notNull(),
    retailPrice: numeric('retail_price', { precision: 12, scale: 4, mode: 'number' }),
    /** In the supplier's latest catalogue. */
    active: boolean('active').notNull().default(true),
    hidden: boolean('hidden').notNull().default(false),
    hiddenReason: text('hidden_reason'),
    hiddenBy: uuid('hidden_by').references(() => staffUsers.id),
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('esim_packages_supplier_pkg_uq').on(t.supplier, t.supplierPackageId),
    index('esim_packages_destination_idx').on(t.destination),
    check('esim_packages_kind_chk', sql`${t.kind} in ('LOCAL','REGIONAL','GLOBAL')`),
    check('esim_packages_price_chk', sql`${t.supplierPrice} > 0 and ${t.validityDays} > 0`),
  ],
);

/** Each catalogue sync: when, what changed, and whether it worked. */
export const esimSyncRuns = pgTable(
  'esim_sync_runs',
  {
    id: id(),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('RUNNING'),
    added: integer('added').notNull().default(0),
    updated: integer('updated').notNull().default(0),
    removed: integer('removed').notNull().default(0),
    priceChanges: integer('price_changes').notNull().default(0),
    dropped: integer('dropped').notNull().default(0),
    error: text('error'),
    triggeredBy: uuid('triggered_by').references(() => staffUsers.id),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('esim_sync_runs_supplier_idx').on(t.supplier, t.startedAt)],
);

/**
 * An international flight booking's order with the supplier (6.3), one per booking: the offer as booked (flights,
 * fare brand, baggage, fare rules in the supplier's currency), the supplier's order once created, the airline's
 * payment deadline, when the tickets were issued and until when they can be voided.
 */
export const bookingFlightOrders = pgTable(
  'booking_flight_orders',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    /** The supplier's offer id; replaced when the price check returns a new one. */
    supplierOfferId: text('supplier_offer_id').notNull(),
    supplierOrderId: varchar('supplier_order_id', { length: 80 }),
    validatingCarrier: varchar('validating_carrier', { length: 3 }).notNull(),
    validatingCarrierName: varchar('validating_carrier_name', { length: 100 }).notNull(),
    fareBrand: varchar('fare_brand', { length: 60 }).notNull(),
    cabin: varchar('cabin', { length: 16 }).notNull(),
    slices: jsonb('slices').notNull(),
    baggage: jsonb('baggage').notNull(),
    /** Fare rules as the supplier gave them, amounts in `supplier_currency`. */
    conditions: jsonb('conditions').notNull(),
    supplierCurrency: varchar('supplier_currency', { length: 3 }).notNull(),
    /** The whole order, every traveller, in the supplier's currency. */
    supplierTotal: numeric('supplier_total', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    testInventory: boolean('test_inventory').notNull().default(false),
    paymentDeadline: timestamp('payment_deadline', { withTimezone: true }),
    ticketedAt: timestamp('ticketed_at', { withTimezone: true }),
    voidUntil: timestamp('void_until', { withTimezone: true }),
    /** Set when the order was cancelled with the supplier: its reference and what it refunded (supplier currency). */
    cancellationReference: varchar('cancellation_reference', { length: 80 }),
    supplierRefund: numeric('supplier_refund', { precision: 12, scale: 2, mode: 'number' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('booking_flight_orders_order_uq').on(t.supplier, t.supplierOrderId),
    check('booking_flight_orders_cabin_chk', sql`${t.cabin} in ('ECONOMY','PREMIUM_ECONOMY','BUSINESS','FIRST')`),
    check('booking_flight_orders_total_chk', sql`${t.supplierTotal} > 0`),
  ],
);

/** The package an eSIM booking is for (one per booking), as booked, and its delivery. */
export const bookingEsims = pgTable(
  'booking_esims',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    packageId: uuid('package_id').references(() => esimPackages.id, { onDelete: 'set null' }),
    supplierPackageId: varchar('supplier_package_id', { length: 160 }).notNull(),
    packageTitle: varchar('package_title', { length: 200 }).notNull(),
    kind: varchar('kind', { length: 10 }).notNull(),
    destination: varchar('destination', { length: 60 }).notNull(),
    destinationName: varchar('destination_name', { length: 120 }).notNull(),
    countries: jsonb('countries').notNull(),
    operatorName: varchar('operator_name', { length: 120 }).notNull(),
    dataLabel: varchar('data_label', { length: 40 }).notNull(),
    unlimited: boolean('unlimited').notNull().default(false),
    validityDays: integer('validity_days').notNull(),
    quantity: integer('quantity').notNull(),
    /** Our cost per eSIM when booked, in the supplier's currency. */
    unitSupplierPrice: numeric('unit_supplier_price', { precision: 12, scale: 4, mode: 'number' }).notNull(),
    supplierCurrency: varchar('supplier_currency', { length: 3 }).notNull(),
    packageSnapshot: jsonb('package_snapshot').notNull(),
    supplierOrderId: varchar('supplier_order_id', { length: 60 }),
    supplierOrderCode: varchar('supplier_order_code', { length: 60 }),
    /** What the supplier says it charged, in its currency (checked against what we booked). */
    supplierCharged: numeric('supplier_charged', { precision: 12, scale: 4, mode: 'number' }),
    deliveryAttempts: integer('delivery_attempts').notNull().default(0),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    installation: jsonb('installation'),
    createdAt: createdAt(),
  },
  (t) => [check('booking_esims_quantity_chk', sql`${t.quantity} between 1 and 5`)],
);

/**
 * Delivered eSIMs. The activation details (LPA string, one-tap install links) let anyone install the eSIM, so they
 * are encrypted (AGENCY_DATA_KEY), bound to the row id; the ICCID is the eSIM's public serial number.
 */
export const bookingEsimSims = pgTable(
  'booking_esim_sims',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    iccid: varchar('iccid', { length: 32 }).notNull(),
    secretsEncrypted: text('secrets_encrypted').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('booking_esim_sims_iccid_uq').on(t.iccid), uniqueIndex('booking_esim_sims_position_uq').on(t.bookingId, t.position)],
);

// ---------------------------------------------------------------- hotels (6.4)

/**
 * Hotel rates shown to a customer or an agency (6.4), one row per rate: what the browser books by id. The supplier's
 * rate (with its rate key and cancellation charges), the hotel as shown, the search, and the rules and exchange rate
 * its price came from, so booking charges exactly what was shown. Rows expire with the rate.
 */
export const hotelOffers = pgTable(
  'hotel_offers',
  {
    id: id(),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    supplierHotelId: varchar('supplier_hotel_id', { length: 80 }).notNull(),
    channel: varchar('channel', { length: 3 }).notNull(),
    agencyId: uuid('agency_id').references(() => agencies.id, { onDelete: 'cascade' }),
    query: jsonb('query').notNull(),
    hotel: jsonb('hotel').notNull(),
    rate: jsonb('rate').notNull(),
    view: jsonb('view').notNull(),
    pricing: jsonb('pricing').notNull(),
    fx: jsonb('fx'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('hotel_offers_expires_idx').on(t.expiresAt), check('hotel_offers_channel_chk', sql`${t.channel} in ('B2C','B2B')`)],
);

/**
 * The stay a hotel booking is for (one per booking), as booked: hotel, dates, room and board, the rooms with their
 * lead guests, the cancellation charges in the supplier's currency, and the supplier's booking once confirmed.
 */
export const bookingHotels = pgTable(
  'booking_hotels',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    supplierHotelId: varchar('supplier_hotel_id', { length: 80 }).notNull(),
    hotelName: varchar('hotel_name', { length: 200 }).notNull(),
    stars: integer('stars').notNull(),
    address: varchar('address', { length: 300 }).notNull(),
    city: varchar('city', { length: 120 }).notNull(),
    country: varchar('country', { length: 2 }).notNull(),
    destination: varchar('destination', { length: 20 }).notNull(),
    phone: varchar('phone', { length: 40 }),
    photo: text('photo'),
    checkIn: date('check_in').notNull(),
    checkOut: date('check_out').notNull(),
    nights: integer('nights').notNull(),
    checkInFrom: varchar('check_in_from', { length: 5 }).notNull(),
    checkOutUntil: varchar('check_out_until', { length: 5 }).notNull(),
    roomName: varchar('room_name', { length: 120 }).notNull(),
    beds: varchar('beds', { length: 120 }),
    board: varchar('board', { length: 20 }).notNull(),
    /** The supplier's rate key; replaced when the rate check returns a new one. */
    rateKey: text('rate_key').notNull(),
    refundable: boolean('refundable').notNull(),
    /** [{ adults, childAges, leadGuest: { title, firstName, lastName } }] in search order. */
    rooms: jsonb('rooms').notNull(),
    /** [{ from (ISO), amount }] in `supplier_currency`, the whole booking. */
    cancellation: jsonb('cancellation').notNull(),
    payAtHotel: jsonb('pay_at_hotel'),
    specialRequests: varchar('special_requests', { length: 500 }),
    nationality: varchar('nationality', { length: 2 }).notNull(),
    supplierCurrency: varchar('supplier_currency', { length: 3 }).notNull(),
    supplierTotal: numeric('supplier_total', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    testInventory: boolean('test_inventory').notNull().default(false),
    hotelSnapshot: jsonb('hotel_snapshot').notNull(),
    supplierBookingId: varchar('supplier_booking_id', { length: 80 }),
    hotelConfirmation: varchar('hotel_confirmation', { length: 80 }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    /** Set when cancelled with the supplier: its reference, its charge and its refund (supplier currency). */
    cancellationReference: varchar('cancellation_reference', { length: 80 }),
    supplierCharge: numeric('supplier_charge', { precision: 12, scale: 2, mode: 'number' }),
    supplierRefund: numeric('supplier_refund', { precision: 12, scale: 2, mode: 'number' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('booking_hotels_supplier_booking_uq').on(t.supplier, t.supplierBookingId),
    index('booking_hotels_check_in_idx').on(t.checkIn),
    check('booking_hotels_board_chk', sql`${t.board} in ('ROOM_ONLY','BED_AND_BREAKFAST','HALF_BOARD','FULL_BOARD','ALL_INCLUSIVE')`),
    check('booking_hotels_nights_chk', sql`${t.nights} between 1 and 30 and ${t.checkOut} > ${t.checkIn}`),
    check('booking_hotels_total_chk', sql`${t.supplierTotal} > 0`),
    check('booking_hotels_stars_chk', sql`${t.stars} between 0 and 5`),
  ],
);

/**
 * Tours and activities (6.5): a package YatraHyve sells, run by YatraHyve or a partner operator, managed in
 * Operations. Marketing text and photos come from the CMS (`tour` entries with the package code).
 */
export const tourPackages = pgTable(
  'tour_packages',
  {
    id: id(),
    code: varchar('code', { length: 40 }).notNull(),
    slug: varchar('slug', { length: 120 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    category: varchar('category', { length: 12 }).notNull(),
    destination: varchar('destination', { length: 80 }).notNull(),
    region: varchar('region', { length: 80 }),
    country: varchar('country', { length: 2 }).notNull().default('NP'),
    durationDays: integer('duration_days').notNull(),
    /** Activities of a few hours (then `duration_days` is 1). */
    durationHours: integer('duration_hours'),
    difficulty: varchar('difficulty', { length: 12 }),
    summary: varchar('summary', { length: 400 }).notNull(),
    operatorKind: varchar('operator_kind', { length: 8 }).notNull(),
    operatorName: varchar('operator_name', { length: 120 }).notNull(),
    operatorPhone: varchar('operator_phone', { length: 40 }),
    operatorEmail: varchar('operator_email', { length: 120 }),
    meetingPoint: varchar('meeting_point', { length: 300 }).notNull(),
    startTime: varchar('start_time', { length: 5 }).notNull(),
    minAge: integer('min_age').notNull().default(0),
    maxTravellers: integer('max_travellers').notNull().default(12),
    /** [{ day, title, description, overnight, meals }]. */
    itinerary: jsonb('itinerary').notNull(),
    inclusions: jsonb('inclusions').notNull(),
    exclusions: jsonb('exclusions').notNull(),
    guideAvailable: boolean('guide_available').notNull().default(false),
    /** A private guide for the booking, NPR, when offered. */
    guidePrice: numeric('guide_price', { precision: 12, scale: 2, mode: 'number' }),
    guideNote: varchar('guide_note', { length: 300 }),
    cancelFreeDays: integer('cancel_free_days').notNull(),
    cancelChargePercent: integer('cancel_charge_percent').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('DRAFT'),
    /** Sample packages are test inventory, never created in production. */
    sample: boolean('sample').notNull().default(false),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('tour_packages_code_uq').on(t.code),
    uniqueIndex('tour_packages_slug_uq').on(t.slug),
    index('tour_packages_status_idx').on(t.status),
    check('tour_packages_category_chk', sql`${t.category} in ('TOUR','TREK','ADVENTURE','EXPERIENCE')`),
    check('tour_packages_status_chk', sql`${t.status} in ('DRAFT','PUBLISHED','ARCHIVED')`),
    check('tour_packages_operator_chk', sql`${t.operatorKind} in ('OWN','PARTNER')`),
    check('tour_packages_duration_chk', sql`${t.durationDays} between 1 and 60 and (${t.durationHours} is null or ${t.durationHours} between 1 and 24)`),
    check('tour_packages_cancel_chk', sql`${t.cancelFreeDays} between 0 and 90 and ${t.cancelChargePercent} between 0 and 100`),
    check('tour_packages_travellers_chk', sql`${t.maxTravellers} between 1 and 12 and ${t.minAge} between 0 and 80`),
  ],
);

/** A dated departure of a package: capacity and prices (NPR, what YatraHyve charges before the pricing rules). */
export const tourDepartures = pgTable(
  'tour_departures',
  {
    id: id(),
    packageId: uuid('package_id')
      .notNull()
      .references(() => tourPackages.id, { onDelete: 'cascade' }),
    departureDate: date('departure_date').notNull(),
    startTime: varchar('start_time', { length: 5 }).notNull(),
    capacity: integer('capacity').notNull(),
    adultPrice: numeric('adult_price', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    /** Null: children aren't taken on this departure. */
    childPrice: numeric('child_price', { precision: 12, scale: 2, mode: 'number' }),
    /** From this many travellers, every adult pays `group_adult_price`. */
    groupMinSize: integer('group_min_size'),
    groupAdultPrice: numeric('group_adult_price', { precision: 12, scale: 2, mode: 'number' }),
    status: varchar('status', { length: 10 }).notNull().default('OPEN'),
    note: varchar('note', { length: 300 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('tour_departures_slot_uq').on(t.packageId, t.departureDate, t.startTime),
    index('tour_departures_date_idx').on(t.departureDate),
    check('tour_departures_status_chk', sql`${t.status} in ('OPEN','CLOSED','CANCELLED')`),
    check('tour_departures_capacity_chk', sql`${t.capacity} between 1 and 500`),
    check('tour_departures_price_chk', sql`${t.adultPrice} > 0 and (${t.childPrice} is null or ${t.childPrice} >= 0)`),
    check('tour_departures_group_chk', sql`(${t.groupMinSize} is null) = (${t.groupAdultPrice} is null) and (${t.groupMinSize} is null or ${t.groupMinSize} >= 2)`),
  ],
);

/**
 * Places on a departure, by the booking's reference with the supplier (the own-inventory supplier's ledger). Held
 * places count until `held_until`; confirmed places always count; released and cancelled ones don't.
 */
export const tourAllocations = pgTable(
  'tour_allocations',
  {
    id: id(),
    departureId: uuid('departure_id')
      .notNull()
      .references(() => tourDepartures.id, { onDelete: 'restrict' }),
    reference: varchar('reference', { length: 40 }).notNull(),
    /** 7.4: the agency that booked (for its allotment); null for customers. */
    agencyId: uuid('agency_id').references((): AnyPgColumn => agencies.id),
    places: integer('places').notNull(),
    status: varchar('status', { length: 10 }).notNull(),
    heldUntil: timestamp('held_until', { withTimezone: true }),
    confirmation: varchar('confirmation', { length: 20 }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('tour_allocations_reference_uq').on(t.reference),
    index('tour_allocations_departure_idx').on(t.departureId, t.status),
    check('tour_allocations_status_chk', sql`${t.status} in ('HELD','CONFIRMED','RELEASED','CANCELLED')`),
    check('tour_allocations_places_chk', sql`${t.places} between 1 and 50`),
  ],
);

/** The tour a booking is for (one per booking), as booked: package and departure snapshot, travellers, terms. */
export const bookingTours = pgTable(
  'booking_tours',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    packageId: uuid('package_id').notNull(),
    departureId: uuid('departure_id').notNull(),
    packageCode: varchar('package_code', { length: 40 }).notNull(),
    slug: varchar('slug', { length: 120 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    category: varchar('category', { length: 12 }).notNull(),
    destination: varchar('destination', { length: 80 }).notNull(),
    operatorName: varchar('operator_name', { length: 120 }).notNull(),
    operatorPhone: varchar('operator_phone', { length: 40 }),
    meetingPoint: varchar('meeting_point', { length: 300 }).notNull(),
    departureDate: date('departure_date').notNull(),
    startTime: varchar('start_time', { length: 5 }).notNull(),
    endDate: date('end_date').notNull(),
    durationDays: integer('duration_days').notNull(),
    durationHours: integer('duration_hours'),
    adults: integer('adults').notNull(),
    children: integer('children').notNull(),
    guide: boolean('guide').notNull().default(false),
    /** Per unit, NPR, before the pricing rules. */
    adultPrice: numeric('adult_price', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    childPrice: numeric('child_price', { precision: 12, scale: 2, mode: 'number' }),
    guidePrice: numeric('guide_price', { precision: 12, scale: 2, mode: 'number' }),
    groupPriceApplied: boolean('group_price_applied').notNull().default(false),
    /** The tour price before the pricing rules: the cancellation charge is a share of it. */
    supplierTotal: numeric('supplier_total', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    /** [{ type, age }] by passenger position (children's ages on the departure date). */
    travellers: jsonb('travellers').notNull(),
    inclusions: jsonb('inclusions').notNull(),
    itinerary: jsonb('itinerary').notNull(),
    cancelFreeDays: integer('cancel_free_days').notNull(),
    cancelChargePercent: integer('cancel_charge_percent').notNull(),
    sample: boolean('sample').notNull().default(false),
    allocationReference: varchar('allocation_reference', { length: 40 }),
    confirmation: varchar('confirmation', { length: 20 }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    supplierCharge: numeric('supplier_charge', { precision: 12, scale: 2, mode: 'number' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('booking_tours_departure_idx').on(t.departureId),
    index('booking_tours_date_idx').on(t.departureDate),
    check('booking_tours_travellers_chk', sql`${t.adults} >= 1 and ${t.children} >= 0 and ${t.adults} + ${t.children} <= 12`),
  ],
);

// ---------------------------------------------------------------- travel insurance (6.6)

/**
 * Insurance plans quoted to a customer or an agency (6.6), one row per plan: what the browser books by id. The
 * insurer's plan (with its quote key, covers, options and premiums), the trip asked about, and the rules and exchange
 * rate its price came from, so booking charges exactly what was shown. Rows expire with the quote.
 */
export const insuranceOffers = pgTable(
  'insurance_offers',
  {
    id: id(),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    channel: varchar('channel', { length: 3 }).notNull(),
    agencyId: uuid('agency_id').references(() => agencies.id, { onDelete: 'cascade' }),
    query: jsonb('query').notNull(),
    zone: varchar('zone', { length: 20 }).notNull(),
    plan: jsonb('plan').notNull(),
    view: jsonb('view').notNull(),
    pricing: jsonb('pricing').notNull(),
    fx: jsonb('fx'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('insurance_offers_expires_idx').on(t.expiresAt), check('insurance_offers_channel_chk', sql`${t.channel} in ('B2C','B2B')`)],
);

/**
 * The policy an insurance booking is for (one per booking), as booked: insurer and plan, the trip, covers and options
 * chosen, premiums in the insurer's currency, and the policy once issued. Travellers are booking passengers (with date
 * of birth and, for travel abroad, the passport). `linked_booking_id`: the flight or tour it was bought for.
 */
export const bookingInsurance = pgTable(
  'booking_insurance',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    insurerName: varchar('insurer_name', { length: 120 }).notNull(),
    planCode: varchar('plan_code', { length: 40 }).notNull(),
    planName: varchar('plan_name', { length: 120 }).notNull(),
    tier: varchar('tier', { length: 12 }).notNull(),
    zone: varchar('zone', { length: 20 }).notNull(),
    /** ISO codes of the countries visited. */
    countries: jsonb('countries').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    days: integer('days').notNull(),
    /** The insurer's quote key; replaced when the quote check returns a new one. */
    quoteKey: text('quote_key').notNull(),
    /** [{ code, label, premium }] chosen, premiums in `supplier_currency` for every traveller. */
    options: jsonb('options').notNull(),
    covers: jsonb('covers').notNull(),
    excess: jsonb('excess'),
    /** Premium per traveller (base plan), in passenger order. */
    premiums: jsonb('premiums').notNull(),
    freeLookDays: integer('free_look_days').notNull(),
    wordingUrl: text('wording_url'),
    supplierCurrency: varchar('supplier_currency', { length: 3 }).notNull(),
    supplierTotal: numeric('supplier_total', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    testInventory: boolean('test_inventory').notNull().default(false),
    linkedBookingId: uuid('linked_booking_id').references(() => bookings.id, { onDelete: 'set null' }),
    policyNumber: varchar('policy_number', { length: 60 }),
    certificateUrl: text('certificate_url'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    /** Last day of the free-look period (Nepal date), set at issue. */
    freeLookUntil: date('free_look_until'),
    cancellationReference: varchar('cancellation_reference', { length: 80 }),
    supplierRefund: numeric('supplier_refund', { precision: 12, scale: 2, mode: 'number' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('booking_insurance_policy_uq').on(t.supplier, t.policyNumber),
    index('booking_insurance_start_idx').on(t.startDate),
    index('booking_insurance_linked_idx').on(t.linkedBookingId),
    check('booking_insurance_zone_chk', sql`${t.zone} in ('NEPAL','ASIA','WORLDWIDE_EXCL_US','WORLDWIDE')`),
    check('booking_insurance_tier_chk', sql`${t.tier} in ('ESSENTIAL','STANDARD','PREMIUM')`),
    check('booking_insurance_dates_chk', sql`${t.endDate} >= ${t.startDate} and ${t.days} between 1 and 180`),
    check('booking_insurance_total_chk', sql`${t.supplierTotal} > 0`),
  ],
);

// ---------------------------------------------------------------- vehicle rentals (6.7)

/**
 * Rental partners without an API (6.7), managed in Operations: the companies whose vehicles and drivers YatraHyve
 * books, where they pick up, their drivers' terms, what their price includes and their cancellation terms.
 */
export const rentalPartners = pgTable(
  'rental_partners',
  {
    id: id(),
    code: varchar('code', { length: 40 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    phone: varchar('phone', { length: 40 }),
    email: varchar('email', { length: 120 }),
    /** Place codes (RENTAL_PLACES) it picks up from. */
    places: jsonb('places').notNull(),
    driverHoursPerDay: integer('driver_hours_per_day').notNull().default(10),
    driverNote: varchar('driver_note', { length: 300 }),
    inclusions: jsonb('inclusions').notNull(),
    exclusions: jsonb('exclusions').notNull(),
    cancelFreeHours: integer('cancel_free_hours').notNull(),
    cancelChargePercent: integer('cancel_charge_percent').notNull(),
    status: varchar('status', { length: 10 }).notNull().default('ACTIVE'),
    /** Sample partners are test inventory, never created in production. */
    sample: boolean('sample').notNull().default(false),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('rental_partners_code_uq').on(t.code),
    check('rental_partners_status_chk', sql`${t.status} in ('ACTIVE','INACTIVE')`),
    check('rental_partners_cancel_chk', sql`${t.cancelFreeHours} between 0 and 720 and ${t.cancelChargePercent} between 0 and 100`),
    check('rental_partners_hours_chk', sql`${t.driverHoursPerDay} between 4 and 16`),
  ],
);

/** A partner's vehicles of one category: how many it can send on a day, and its rates in rupees. */
export const rentalFleet = pgTable(
  'rental_fleet',
  {
    id: id(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => rentalPartners.id, { onDelete: 'cascade' }),
    category: varchar('category', { length: 10 }).notNull(),
    vehicle: varchar('vehicle', { length: 120 }).notNull(),
    seats: integer('seats').notNull(),
    bags: integer('bags').notNull(),
    airCon: boolean('air_con').notNull().default(true),
    vehicles: integer('vehicles').notNull(),
    dayRate: numeric('day_rate', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    kmPerDay: integer('km_per_day').notNull(),
    extraKmRate: numeric('extra_km_rate', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    perKmRate: numeric('per_km_rate', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    minTransferFare: numeric('min_transfer_fare', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    nightAllowance: numeric('night_allowance', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('rental_fleet_partner_category_uq').on(t.partnerId, t.category),
    check('rental_fleet_category_chk', sql`${t.category} in ('SEDAN','SUV','VAN','MINIBUS')`),
    check('rental_fleet_size_chk', sql`${t.seats} between 1 and 50 and ${t.bags} between 0 and 60 and ${t.vehicles} between 0 and 200`),
    check('rental_fleet_rates_chk', sql`${t.dayRate} > 0 and ${t.perKmRate} > 0 and ${t.minTransferFare} > 0 and ${t.extraKmRate} >= 0 and ${t.nightAllowance} >= 0 and ${t.kmPerDay} between 0 and 1000`),
  ],
);

/**
 * Vehicles booked from a partner's fleet, by the booking's reference (the own-fleet supplier's ledger). Confirmed
 * allocations take one vehicle on every day from `start_date` to `end_date`; cancelled ones don't. The driver is
 * assigned later, in Operations.
 */
export const rentalAllocations = pgTable(
  'rental_allocations',
  {
    id: id(),
    fleetId: uuid('fleet_id')
      .notNull()
      .references(() => rentalFleet.id, { onDelete: 'restrict' }),
    reference: varchar('reference', { length: 40 }).notNull(),
    /** 7.4: the agency that booked (for its allotment); null for customers. */
    agencyId: uuid('agency_id').references((): AnyPgColumn => agencies.id),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    pickupAt: timestamp('pickup_at', { withTimezone: true }).notNull(),
    total: numeric('total', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    cancelFreeHours: integer('cancel_free_hours').notNull(),
    cancelChargePercent: integer('cancel_charge_percent').notNull(),
    status: varchar('status', { length: 10 }).notNull(),
    confirmation: varchar('confirmation', { length: 20 }).notNull(),
    driverName: varchar('driver_name', { length: 120 }),
    driverPhone: varchar('driver_phone', { length: 40 }),
    vehicleNumber: varchar('vehicle_number', { length: 40 }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('rental_allocations_reference_uq').on(t.reference),
    uniqueIndex('rental_allocations_confirmation_uq').on(t.confirmation),
    index('rental_allocations_fleet_idx').on(t.fleetId, t.status, t.startDate),
    check('rental_allocations_status_chk', sql`${t.status} in ('CONFIRMED','CANCELLED')`),
    check('rental_allocations_dates_chk', sql`${t.endDate} >= ${t.startDate}`),
  ],
);

/**
 * Rental offers shown to a customer or an agency (6.7), one row per vehicle offer: what the browser books by id. The
 * supplier's offer (with its key), the trip asked for, and the rules and exchange rate its price came from, so
 * booking charges exactly what was shown. Rows expire with the offer.
 */
export const rentalOffers = pgTable(
  'rental_offers',
  {
    id: id(),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    channel: varchar('channel', { length: 3 }).notNull(),
    agencyId: uuid('agency_id').references(() => agencies.id, { onDelete: 'cascade' }),
    query: jsonb('query').notNull(),
    offer: jsonb('offer').notNull(),
    view: jsonb('view').notNull(),
    pricing: jsonb('pricing').notNull(),
    fx: jsonb('fx'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('rental_offers_expires_idx').on(t.expiresAt), check('rental_offers_channel_chk', sql`${t.channel} in ('B2C','B2B')`)],
);

/**
 * The rental a booking is for (one per booking), as booked: the trip, the partner and vehicle, what is included, the
 * pickup details, the price in the supplier's currency and its cancellation charges, and the supplier's confirmation
 * and driver once known. Passengers count from the search; the lead traveller is the first booking passenger.
 */
export const bookingRentals = pgTable(
  'booking_rentals',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    supplier: varchar('supplier', { length: 40 }).notNull(),
    offerKey: text('offer_key').notNull(),
    kind: varchar('kind', { length: 10 }).notNull(),
    pickup: varchar('pickup', { length: 20 }).notNull(),
    dropoff: varchar('dropoff', { length: 20 }).notNull(),
    pickupDate: date('pickup_date').notNull(),
    pickupTime: varchar('pickup_time', { length: 5 }).notNull(),
    endDate: date('end_date').notNull(),
    days: integer('days').notNull(),
    distanceKm: integer('distance_km').notNull(),
    passengers: integer('passengers').notNull(),
    bags: integer('bags').notNull(),
    partnerName: varchar('partner_name', { length: 120 }).notNull(),
    partnerPhone: varchar('partner_phone', { length: 40 }),
    category: varchar('category', { length: 10 }).notNull(),
    vehicle: varchar('vehicle', { length: 120 }).notNull(),
    seats: integer('seats').notNull(),
    vehicleBags: integer('vehicle_bags').notNull(),
    airCon: boolean('air_con').notNull(),
    inclusions: jsonb('inclusions').notNull(),
    exclusions: jsonb('exclusions').notNull(),
    driverTerms: jsonb('driver_terms').notNull(),
    kmPerDay: integer('km_per_day'),
    extraKmRate: numeric('extra_km_rate', { precision: 12, scale: 2, mode: 'number' }),
    pickupAddress: varchar('pickup_address', { length: 300 }).notNull(),
    dropoffAddress: varchar('dropoff_address', { length: 300 }),
    flightNumber: varchar('flight_number', { length: 10 }),
    notes: varchar('notes', { length: 500 }),
    supplierCurrency: varchar('supplier_currency', { length: 3 }).notNull(),
    supplierTotal: numeric('supplier_total', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    /** [{ from, amount }] in `supplier_currency`: what cancelling costs from each moment on. */
    cancellation: jsonb('cancellation').notNull(),
    testInventory: boolean('test_inventory').notNull().default(false),
    sample: boolean('sample').notNull().default(false),
    supplierReference: varchar('supplier_reference', { length: 60 }),
    confirmation: varchar('confirmation', { length: 40 }),
    driverName: varchar('driver_name', { length: 120 }),
    driverPhone: varchar('driver_phone', { length: 40 }),
    vehicleNumber: varchar('vehicle_number', { length: 40 }),
    driverAssignedAt: timestamp('driver_assigned_at', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    supplierRefund: numeric('supplier_refund', { precision: 12, scale: 2, mode: 'number' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('booking_rentals_supplier_ref_uq').on(t.supplier, t.supplierReference),
    index('booking_rentals_pickup_idx').on(t.pickupDate),
    check('booking_rentals_kind_chk', sql`${t.kind} in ('TRANSFER','HIRE')`),
    check('booking_rentals_category_chk', sql`${t.category} in ('SEDAN','SUV','VAN','MINIBUS')`),
    check('booking_rentals_dates_chk', sql`${t.endDate} >= ${t.pickupDate} and ${t.days} between 1 and 30`),
    check('booking_rentals_pax_chk', sql`${t.passengers} between 1 and 50`),
    check('booking_rentals_total_chk', sql`${t.supplierTotal} > 0`),
  ],
);

export const reservations = pgTable(
  'reservations',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 40 }).notNull(),
    status: varchar('status', { length: 20 }).notNull(), // HELD | EXPIRED | CONSUMED | FAILED
    providerReference: varchar('provider_reference', { length: 60 }),
    pnr: varchar('pnr', { length: 20 }),
    holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }),
    expirySource: varchar('expiry_source', { length: 12 }), // provider | configured
    createdAt: createdAt(),
  },
  (t) => [index('reservations_booking_idx').on(t.bookingId)],
);

export const bookingStatusHistory = pgTable(
  'booking_status_history',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    fromStatus: varchar('from_status', { length: 32 }),
    toStatus: varchar('to_status', { length: 32 }).notNull(),
    actorType: varchar('actor_type', { length: 10 }).notNull(), // customer | admin | system
    actorId: varchar('actor_id', { length: 60 }),
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => [index('booking_status_history_booking_idx').on(t.bookingId, t.createdAt)],
);

// ---------------------------------------------------------------- payments

export const payments = pgTable(
  'payments',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    gateway: varchar('gateway', { length: 20 }).notNull(),
    /** Our unique reference sent to gateway (eSewa transaction_uuid / Khalti purchase_order_id). */
    merchantReference: varchar('merchant_reference', { length: 60 }).notNull().unique(),
    /** Gateway's reference (eSewa ref_id / Khalti pidx). */
    gatewayReference: varchar('gateway_reference', { length: 100 }),
    status: varchar('status', { length: 12 }).notNull(),
    amount: money('amount').notNull(),
    verifiedAmount: money('verified_amount'),
    currency: varchar('currency', { length: 3 }).notNull().default('NPR'),
    failureReason: text('failure_reason'),
    verificationAttempts: integer('verification_attempts').notNull().default(0),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    /** Bank transfer (1.7): what the payer reported. The reported bank reference is `gateway_reference`. */
    depositReportedAt: timestamp('deposit_reported_at', { withTimezone: true }),
    depositDate: date('deposit_date'),
    depositNote: text('deposit_note'),
    /** Staff member who confirmed or rejected a manual payment. */
    decidedBy: uuid('decided_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('payments_booking_idx').on(t.bookingId),
    index('payments_status_idx').on(t.status, t.createdAt),
    uniqueIndex('payments_gateway_ref_uq').on(t.gateway, t.gatewayReference),
    // At most one pending and one successful payment per booking.
    uniqueIndex('payments_one_pending_uq').on(t.bookingId).where(sql`status = 'PENDING'`),
    uniqueIndex('payments_one_success_uq').on(t.bookingId).where(sql`status = 'SUCCESS'`),
  ],
);

/**
 * Which payment methods each channel offers (1.7). A method is offered only when enabled here AND the
 * server has working credentials for it. Rows are created at boot for every known method × channel.
 */
export const paymentGatewayConfigs = pgTable(
  'payment_gateway_configs',
  {
    id: id(),
    gateway: varchar('gateway', { length: 20 }).notNull(),
    channel: varchar('channel', { length: 3 }).notNull(),
    enabled: boolean('enabled').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(100),
    label: varchar('label', { length: 60 }),
    minAmount: money('min_amount'),
    maxAmount: money('max_amount'),
    minHoldMinutes: integer('min_hold_minutes'),
    instructions: text('instructions'),
    version: integer('version').notNull().default(1),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('payment_gateway_configs_uq').on(t.gateway, t.channel),
    check('payment_gateway_configs_channel_chk', sql`${t.channel} in ('B2C','B2B')`),
    check('payment_gateway_configs_amounts_chk', sql`(${t.minAmount} is null or ${t.minAmount} >= 0) and (${t.maxAmount} is null or ${t.minAmount} is null or ${t.maxAmount} >= ${t.minAmount})`),
    check('payment_gateway_configs_hold_chk', sql`${t.minHoldMinutes} is null or ${t.minHoldMinutes} between 0 and 10080`),
  ],
);

export const paymentEvents = pgTable(
  'payment_events',
  {
    id: id(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 30 }).notNull(), // INITIATED | CALLBACK | VERIFIED | VERIFY_FAILED | RECONCILED
    payload: jsonb('payload'),
    createdAt: createdAt(),
  },
  (t) => [index('payment_events_payment_idx').on(t.paymentId)],
);

// ---------------------------------------------------------------- tickets / after-sales

export const tickets = pgTable(
  'tickets',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    passengerId: uuid('passenger_id')
      .notNull()
      .references(() => bookingPassengers.id, { onDelete: 'cascade' }),
    segmentId: uuid('segment_id')
      .notNull()
      .references(() => bookingSegments.id, { onDelete: 'cascade' }),
    ticketNumber: varchar('ticket_number', { length: 30 }),
    pnr: varchar('pnr', { length: 20 }),
    status: varchar('status', { length: 12 }).notNull(), // ISSUED | VOID | REFUNDED
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('tickets_pax_seg_uq').on(t.bookingId, t.passengerId, t.segmentId),
    index('tickets_number_idx').on(t.ticketNumber),
  ],
);

export const cancellations = pgTable(
  'cancellations',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    status: varchar('status', { length: 12 }).notNull(), // REQUESTED | APPROVED | REJECTED
    reason: text('reason'),
    requestedBy: varchar('requested_by', { length: 10 }).notNull(),
    resolutionNote: text('resolution_note'),
    resolvedBy: uuid('resolved_by').references(() => staffUsers.id),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('cancellations_booking_idx').on(t.bookingId),
    uniqueIndex('cancellations_one_open_uq').on(t.bookingId).where(sql`status = 'REQUESTED'`),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    paymentId: uuid('payment_id').references(() => payments.id),
    status: varchar('status', { length: 12 }).notNull(), // PENDING | PROCESSED | REJECTED
    amount: money('amount').notNull(),
    reason: text('reason'),
    gatewayReference: varchar('gateway_reference', { length: 100 }),
    processedBy: uuid('processed_by').references(() => staffUsers.id),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    /** Who started it (3.5): staff | system | customer. Rows before 3.5 read as system. */
    requestedByType: varchar('requested_by_type', { length: 12 }).notNull().default('system'),
    requestedBy: uuid('requested_by').references(() => staffUsers.id),
    /** Set when the approver lowered the amount. */
    requestedAmount: money('requested_amount'),
    approvedBy: uuid('approved_by').references(() => staffUsers.id),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /** Approval note or rejection reason. */
    decisionNote: text('decision_note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('refunds_booking_idx').on(t.bookingId),
    index('refunds_status_idx').on(t.status, t.createdAt),
    check('refunds_status_chk', sql`${t.status} in ('REQUESTED','PENDING','PROCESSED','REJECTED')`),
    check('refunds_amount_chk', sql`${t.amount} > 0`),
  ],
);

/** Every step of a refund (3.5). Append-only: rows can't be changed or deleted (trigger). */
export const refundEvents = pgTable(
  'refund_events',
  {
    id: id(),
    refundId: uuid('refund_id')
      .notNull()
      .references(() => refunds.id),
    action: varchar('action', { length: 12 }).notNull(),
    amount: money('amount').notNull(),
    note: text('note'),
    actorType: varchar('actor_type', { length: 12 }).notNull(),
    actorId: uuid('actor_id'),
    createdAt: createdAt(),
  },
  (t) => [index('refund_events_refund_idx').on(t.refundId, t.createdAt), check('refund_events_action_chk', sql`${t.action} in ('REQUESTED','APPROVED','REJECTED','PAID')`)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'cascade' }),
    channel: varchar('channel', { length: 10 }).notNull(), // EMAIL | SMS
    template: varchar('template', { length: 40 }).notNull(),
    recipient: varchar('recipient', { length: 254 }).notNull(),
    status: varchar('status', { length: 16 }).notNull(), // SENT | FAILED | NOT_CONFIGURED
    error: text('error'),
    /** The outbox message this attempt delivered (1.6+). Older rows have none. */
    outboxId: uuid('outbox_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('notifications_booking_idx').on(t.bookingId),
    index('notifications_outbox_idx').on(t.outboxId),
    // One successful delivery per outbox message.
    uniqueIndex('notifications_sent_once_uq').on(t.outboxId).where(sql`status = 'SENT' and outbox_id is not null`),
  ],
);

// ---------------------------------------------------------------- monitoring / audit

/** Every outbound call to an airline or payment gateway, with masked payloads. */
export const apiTransactions = pgTable(
  'api_transactions',
  {
    id: id(),
    provider: varchar('provider', { length: 40 }).notNull(),
    operation: varchar('operation', { length: 40 }).notNull(),
    bookingId: uuid('booking_id'),
    method: varchar('method', { length: 8 }).notNull(),
    url: text('url').notNull(),
    requestBody: jsonb('request_body'),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body'),
    durationMs: integer('duration_ms'),
    outcome: varchar('outcome', { length: 20 }).notNull(), // SUCCESS | HTTP_ERROR | TIMEOUT | NETWORK_ERROR | INVALID_RESPONSE | AUTH_FAILED
    errorMessage: text('error_message'),
    createdAt: createdAt(),
  },
  (t) => [
    index('api_tx_created_idx').on(t.createdAt),
    index('api_tx_outcome_idx').on(t.outcome, t.createdAt),
    index('api_tx_booking_idx').on(t.bookingId),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    actorType: varchar('actor_type', { length: 10 }).notNull(),
    actorId: varchar('actor_id', { length: 60 }),
    action: varchar('action', { length: 60 }).notNull(),
    entityType: varchar('entity_type', { length: 40 }),
    entityId: varchar('entity_id', { length: 60 }),
    metadata: jsonb('metadata'),
    ip: varchar('ip', { length: 64 }),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_logs_created_idx').on(t.createdAt),
    index('audit_logs_entity_idx').on(t.entityType, t.entityId),
    // Audit log viewer filters (3.7).
    index('audit_logs_action_idx').on(t.action, t.createdAt),
    index('audit_logs_actor_idx').on(t.actorId, t.createdAt),
  ],
);

// ---------------------------------------------------------------- CMS (customer-facing website content)

/**
 * Every content item (banner, page, article, …) is one row. `data` is the working
 * copy editors change; `published_data` is the snapshot the public API serves.
 */
export const cmsEntries = pgTable(
  'cms_entries',
  {
    id: id(),
    type: varchar('type', { length: 20 }).notNull(), // CmsType
    slug: varchar('slug', { length: 120 }),
    title: varchar('title', { length: 200 }).notNull(),
    status: varchar('status', { length: 12 }).notNull(), // CmsStatus
    data: jsonb('data').notNull(),
    publishedData: jsonb('published_data'),
    /**
     * 7.1: translations of the working copy, by language: `{ ne: { title, data } }`. `data` holds only the
     * translated text fields; anything missing falls back to English. Published with the entry.
     */
    translations: jsonb('translations').notNull().default({}),
    publishedTranslations: jsonb('published_translations'),
    publishedTitle: varchar('published_title', { length: 200 }),
    publishedSlug: varchar('published_slug', { length: 120 }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    publishedBy: uuid('published_by').references(() => staffUsers.id),
    /** When a SCHEDULED entry goes live. */
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    /** Display window (banners, promotions). Outside it the live copy is hidden. */
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    displayOrder: integer('display_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    reviewNote: text('review_note'),
    assignedTo: uuid('assigned_to').references(() => staffUsers.id),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('cms_entries_type_idx').on(t.type, t.displayOrder),
    index('cms_entries_status_idx').on(t.status),
    index('cms_entries_scheduled_idx').on(t.scheduledAt),
    uniqueIndex('cms_entries_slug_uq').on(t.type, t.slug).where(sql`deleted_at IS NULL AND slug IS NOT NULL`),
    uniqueIndex('cms_entries_published_slug_uq').on(t.type, t.publishedSlug).where(sql`deleted_at IS NULL AND published_slug IS NOT NULL`),
  ],
);

/** Immutable history: one row per save or workflow transition. */
export const cmsEntryVersions = pgTable(
  'cms_entry_versions',
  {
    id: id(),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => cmsEntries.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    action: varchar('action', { length: 20 }).notNull(), // CREATE | SAVE | SUBMIT | APPROVE | REJECT | PUBLISH | SCHEDULE | UNPUBLISH | ARCHIVE | RESTORE
    status: varchar('status', { length: 12 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    slug: varchar('slug', { length: 120 }),
    data: jsonb('data').notNull(),
    /** 7.1: the entry's translations at this version. */
    translations: jsonb('translations'),
    note: text('note'),
    actorId: uuid('actor_id').references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [index('cms_entry_versions_entry_idx').on(t.entryId, t.createdAt)],
);

/** Uploaded media. Bytes live in object/disk storage, never in the database. */
export const cmsMedia = pgTable(
  'cms_media',
  {
    id: id(),
    storageKey: varchar('storage_key', { length: 200 }).notNull().unique(),
    originalName: varchar('original_name', { length: 255 }).notNull(),
    mimeType: varchar('mime_type', { length: 60 }).notNull(),
    size: integer('size').notNull(),
    width: integer('width'),
    height: integer('height'),
    alt: varchar('alt', { length: 300 }).notNull().default(''),
    folder: varchar('folder', { length: 40 }).notNull().default('general'), // general | banners | destinations | articles | logos
    variants: jsonb('variants').notNull().default(sql`'[]'::jsonb`), // [{ width, key, size }]
    uploadedBy: uuid('uploaded_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('cms_media_created_idx').on(t.createdAt)],
);

/** Key/value CMS configuration (site settings, permission matrix). */
export const cmsSettings = pgTable('cms_settings', {
  key: varchar('key', { length: 40 }).primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => staffUsers.id),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ exchange rates and products (6.1) */

/**
 * Exchange rates: rupees for one unit of a supplier currency, set by Finance through maker-checker. Append-only
 * history; the newest row per currency is in force. Quotes keep the row they used.
 */
export const exchangeRates = pgTable(
  'exchange_rates',
  {
    id: id(),
    currency: varchar('currency', { length: 3 }).notNull(),
    rate: numeric('rate', { precision: 14, scale: 4, mode: 'number' }).notNull(),
    bufferPercent: numeric('buffer_percent', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    /** Quotes are refused once the rate is older than this. */
    maxAgeDays: integer('max_age_days').notNull(),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull().defaultNow(),
    /** Where the rate came from, e.g. "NRB 2026-12-05" or a bank's selling rate. */
    source: varchar('source', { length: 120 }).notNull(),
    note: text('note'),
    setBy: uuid('set_by').references(() => staffUsers.id),
    approvedBy: uuid('approved_by').references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('exchange_rates_currency_idx').on(t.currency, t.effectiveFrom),
    check('exchange_rates_rate_chk', sql`${t.rate} > 0`),
    check('exchange_rates_buffer_chk', sql`${t.bufferPercent} >= 0 and ${t.bufferPercent} <= 10`),
    check('exchange_rates_age_chk', sql`${t.maxAgeDays} between 1 and 31`),
    check('exchange_rates_not_npr_chk', sql`${t.currency} <> 'NPR'`),
  ],
);

/**
 * Product switches: whether an offering (packages/shared OFFERINGS) is sold on the consumer site and the Business
 * portal. No row = on for both.
 */
export const productSwitches = pgTable('product_switches', {
  offering: varchar('offering', { length: 24 }).primaryKey(),
  b2cEnabled: boolean('b2c_enabled').notNull().default(true),
  b2bEnabled: boolean('b2b_enabled').notNull().default(true),
  note: varchar('note', { length: 300 }),
  updatedBy: uuid('updated_by').references(() => staffUsers.id),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ markets (7.2) */

/** A country the consumer site serves: language, display currencies, payment methods, phone format, legal pages. */
export const markets = pgTable(
  'markets',
  {
    code: varchar('code', { length: 2 }).primaryKey(),
    name: varchar('name', { length: 80 }).notNull(),
    active: boolean('active').notNull().default(false),
    isDefault: boolean('is_default').notNull().default(false),
    defaultLanguage: varchar('default_language', { length: 8 }).notNull().default('en'),
    currencies: jsonb('currencies').$type<string[]>().notNull(),
    /** Gateway codes offered to customers in this market; null = every live method. */
    paymentMethods: jsonb('payment_methods').$type<string[] | null>(),
    phoneCode: varchar('phone_code', { length: 6 }).notNull(),
    phoneExample: varchar('phone_example', { length: 30 }).notNull(),
    legal: jsonb('legal').$type<{ terms: string; privacy: string; refunds: string }>().notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('markets_one_default').on(t.isDefault).where(sql`${t.isDefault}`)],
);

/* ------------------------------------------------------------------ suppliers (1.3) */

/** One row per supplier connection (e.g. buddha-air). Endpoint and mode stay in deployment config. */
export const suppliers = pgTable('suppliers', {
  id: id(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  name: varchar('name', { length: 120 }).notNull(),
  productType: varchar('product_type', { length: 16 }).notNull(),
  /** Which adapter implementation serves it (SUPPLIER_DEFINITIONS key). */
  adapter: varchar('adapter', { length: 40 }).notNull(),
  enabled: boolean('enabled').notNull().default(true),
  priority: integer('priority').notNull().default(100),
  settings: jsonb('settings').notNull().default({}),
  updatedBy: uuid('updated_by').references(() => staffUsers.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Encrypted credentials (AES-256-GCM, bound to the supplier code). Never returned by any API. */
export const supplierCredentials = pgTable('supplier_credentials', {
  supplierId: uuid('supplier_id')
    .primaryKey()
    .references(() => suppliers.id, { onDelete: 'cascade' }),
  /** v1.<keyId>.<iv>.<tag>.<ciphertext> */
  encrypted: text('encrypted').notNull(),
  keyId: varchar('key_id', { length: 16 }).notNull(),
  /** Names of the fields that are set (not their values). */
  fields: jsonb('fields').notNull().default([]),
  updatedBy: uuid('updated_by').references(() => staffUsers.id),
  updatedAt: updatedAt(),
});

/** Health probes and circuit-breaker events. */
export const supplierHealth = pgTable(
  'supplier_health',
  {
    id: id(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    /** probe | circuit_open | circuit_closed */
    kind: varchar('kind', { length: 20 }).notNull(),
    ok: boolean('ok').notNull(),
    latencyMs: integer('latency_ms'),
    message: text('message'),
    createdAt: createdAt(),
  },
  (t) => [index('supplier_health_supplier_idx').on(t.supplierId, t.createdAt)],
);

// ---------------------------------------------------------------- pricing (1.4)

/**
 * Markup, fee, discount and commission rules. Drafts are edited freely; publishing and retiring go
 * through maker-checker (`pricing.rule.publish`). An ACTIVE rule is never edited in place — it is
 * retired and replaced, so every quote's rule snapshot stays meaningful.
 */
export const pricingRules = pgTable(
  'pricing_rules',
  {
    id: id(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    /** SUPPLIER_COMMISSION | MARKUP | SERVICE_FEE | DISCOUNT | AGENCY_COMMISSION */
    kind: varchar('kind', { length: 24 }).notNull(),
    /** FIXED (NPR per passenger) | PERCENT */
    calc: varchar('calc', { length: 8 }).notNull(),
    value: numeric('value', { precision: 12, scale: 4, mode: 'number' }).notNull(),
    minAmount: money('min_amount'),
    maxAmount: money('max_amount'),
    productType: varchar('product_type', { length: 16 }).notNull(),
    supplierCode: varchar('supplier_code', { length: 40 }),
    channel: varchar('channel', { length: 8 }),
    agencyId: uuid('agency_id').references(() => agencies.id),
    /** 7.5: an agency rule that also applies to every sub-agent below that agency. */
    includeBranch: boolean('include_branch').notNull().default(false),
    paxType: varchar('pax_type', { length: 8 }),
    origin: varchar('origin', { length: 3 }),
    destination: varchar('destination', { length: 3 }),
    validFrom: timestamp('valid_from', { withTimezone: true }),
    validTo: timestamp('valid_to', { withTimezone: true }),
    priority: integer('priority').notNull().default(0),
    /** DRAFT | ACTIVE | RETIRED */
    status: varchar('status', { length: 10 }).notNull().default('DRAFT'),
    /** Bumped on every draft edit; an approval is only honoured for the version it was requested on. */
    version: integer('version').notNull().default(1),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    publishedBy: uuid('published_by').references(() => staffUsers.id),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('pricing_rules_active_idx').on(t.productType, t.status),
    check('pricing_rules_kind_chk', sql`${t.kind} in ('SUPPLIER_COMMISSION','MARKUP','SERVICE_FEE','DISCOUNT','AGENCY_COMMISSION')`),
    check('pricing_rules_calc_chk', sql`${t.calc} in ('FIXED','PERCENT')`),
    check('pricing_rules_status_chk', sql`${t.status} in ('DRAFT','ACTIVE','RETIRED')`),
    check('pricing_rules_value_chk', sql`${t.value} >= 0 and (${t.calc} = 'FIXED' or ${t.value} <= 100)`),
    check('pricing_rules_caps_chk', sql`(${t.minAmount} is null or ${t.minAmount} >= 0) and (${t.maxAmount} is null or ${t.maxAmount} >= coalesce(${t.minAmount}, 0))`),
    check('pricing_rules_window_chk', sql`${t.validFrom} is null or ${t.validTo} is null or ${t.validTo} > ${t.validFrom}`),
    check('pricing_rules_agency_chk', sql`${t.agencyId} is null or ${t.channel} = 'B2B'`),
    check('pricing_rules_branch_chk', sql`not ${t.includeBranch} or ${t.agencyId} is not null`),
    check('pricing_rules_agency_commission_chk', sql`${t.kind} <> 'AGENCY_COMMISSION' or ${t.channel} = 'B2B'`),
  ],
);

/**
 * Immutable price snapshot for a booking: written when the booking is created and again whenever
 * revalidation re-prices it. The latest one is current. UPDATE/DELETE are blocked by a trigger.
 */
export const priceQuotes = pgTable(
  'price_quotes',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    /** BOOKING | REVALIDATION */
    reason: varchar('reason', { length: 16 }).notNull(),
    channel: varchar('channel', { length: 8 }).notNull(),
    agencyId: uuid('agency_id').references(() => agencies.id),
    currency: varchar('currency', { length: 3 }).notNull(),
    supplierCost: money('supplier_cost').notNull(),
    markup: money('markup').notNull(),
    serviceFee: money('service_fee').notNull(),
    discount: money('discount').notNull(),
    sellingPrice: money('selling_price').notNull(),
    agencyCommission: money('agency_commission').notNull(),
    platformRevenue: money('platform_revenue').notNull(),
    /** Full definitions of the rules that were considered, so revalidation re-prices with the same rules. */
    rules: jsonb('rules').notNull(),
    /** Coupon (4.1): the code and its part of `discount`. */
    couponCode: varchar('coupon_code', { length: 24 }),
    couponDiscount: money('coupon_discount').notNull().default(0),
    /** Foreign-currency supplier (6.1): its price in its currency and the rate that converted it. */
    supplierCurrency: varchar('supplier_currency', { length: 3 }),
    supplierAmount: money('supplier_amount'),
    fxRate: numeric('fx_rate', { precision: 14, scale: 4, mode: 'number' }),
    fxRateId: uuid('fx_rate_id').references(() => exchangeRates.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('price_quotes_booking_idx').on(t.bookingId, t.createdAt),
    check('price_quotes_balance_chk', sql`${t.sellingPrice} = ${t.supplierCost} + ${t.markup} + ${t.serviceFee} - ${t.discount}`),
  ],
);

export const priceQuoteLines = pgTable(
  'price_quote_lines',
  {
    id: id(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => priceQuotes.id),
    paxType: varchar('pax_type', { length: 8 }).notNull(),
    paxCount: integer('pax_count').notNull(),
    /** SUPPLIER_COST | SUPPLIER_COMMISSION | MARKUP | SERVICE_FEE | DISCOUNT | AGENCY_COMMISSION */
    component: varchar('component', { length: 24 }).notNull(),
    ruleId: uuid('rule_id').references(() => pricingRules.id),
    label: varchar('label', { length: 160 }).notNull(),
    amountPerPax: money('amount_per_pax').notNull(),
    amountTotal: money('amount_total').notNull(),
  },
  (t) => [index('price_quote_lines_quote_idx').on(t.quoteId)],
);

// ---------------------------------------------------------------- coupons (4.1)

/** Coupon codes for consumer bookings. Terms are in packages/shared/src/coupons.ts. */
export const coupons = pgTable(
  'coupons',
  {
    id: id(),
    /** Upper-case, unique for ever (a retired code is never reused). */
    code: varchar('code', { length: 24 }).notNull().unique(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    /** DRAFT | ACTIVE | PAUSED | RETIRED */
    status: varchar('status', { length: 10 }).notNull().default('DRAFT'),
    /** PERCENT | FIXED */
    calc: varchar('calc', { length: 8 }).notNull(),
    value: numeric('value', { precision: 12, scale: 2, mode: 'number' }).notNull(),
    maxDiscount: money('max_discount'),
    minSpend: money('min_spend'),
    /** ProductType[]; null = any. */
    products: jsonb('products').$type<string[] | null>(),
    supplierCodes: jsonb('supplier_codes').$type<string[] | null>(),
    origin: varchar('origin', { length: 8 }),
    destination: varchar('destination', { length: 8 }),
    /** EVERYONE | SIGNED_IN | FIRST_BOOKING */
    audience: varchar('audience', { length: 16 }).notNull().default('EVERYONE'),
    validFrom: timestamp('valid_from', { withTimezone: true }),
    validTo: timestamp('valid_to', { withTimezone: true }),
    maxUses: integer('max_uses'),
    maxUsesPerCustomer: integer('max_uses_per_customer'),
    budget: money('budget'),
    /** The CMS entry (type `coupon`) that marketing runs this coupon from (4.2). Null for coupons made in code. */
    cmsEntryId: uuid('cms_entry_id')
      .unique()
      .references(() => cmsEntries.id),
    version: integer('version').notNull().default(1),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('coupons_status_idx').on(t.status),
    check('coupons_status_chk', sql`${t.status} in ('DRAFT','ACTIVE','PAUSED','RETIRED')`),
    check('coupons_calc_chk', sql`${t.calc} in ('FIXED','PERCENT')`),
    check('coupons_audience_chk', sql`${t.audience} in ('EVERYONE','SIGNED_IN','FIRST_BOOKING')`),
    check('coupons_value_chk', sql`${t.value} > 0 and (${t.calc} = 'FIXED' or ${t.value} <= 100)`),
    check('coupons_limits_chk', sql`coalesce(${t.maxUses}, 1) > 0 and coalesce(${t.maxUsesPerCustomer}, 1) > 0 and coalesce(${t.budget}, 1) > 0 and coalesce(${t.maxDiscount}, 1) > 0 and coalesce(${t.minSpend}, 0) >= 0`),
    check('coupons_window_chk', sql`${t.validFrom} is null or ${t.validTo} is null or ${t.validTo} > ${t.validFrom}`),
  ],
);

/**
 * Limits Operations (pricing.manage) sets on every coupon marketing creates (4.2). One row, id 'default';
 * when it is missing the defaults in the shared package apply. Null means no limit.
 */
export const couponLimits = pgTable(
  'coupon_limits',
  {
    id: varchar('id', { length: 16 }).primaryKey().default('default'),
    maxPercent: numeric('max_percent', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    maxDiscountPerBooking: money('max_discount_per_booking'),
    maxBudget: money('max_budget'),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('coupon_limits_percent_chk', sql`${t.maxPercent} > 0 and ${t.maxPercent} <= 100`),
    check('coupon_limits_amounts_chk', sql`coalesce(${t.maxDiscountPerBooking}, 1) > 0 and coalesce(${t.maxBudget}, 1) > 0`),
  ],
);

/** One per booking made with a code. Limits count RESERVED and REDEEMED rows. */
export const couponRedemptions = pgTable(
  'coupon_redemptions',
  {
    id: id(),
    couponId: uuid('coupon_id')
      .notNull()
      .references(() => coupons.id),
    bookingId: uuid('booking_id')
      .notNull()
      .unique()
      .references(() => bookings.id),
    code: varchar('code', { length: 24 }).notNull(),
    customerId: uuid('customer_id').references(() => users.id),
    /** Lower-case contact email: the per-customer key for guests. */
    customerEmail: varchar('customer_email', { length: 254 }).notNull(),
    /** RESERVED | REDEEMED | RELEASED */
    status: varchar('status', { length: 10 }).notNull().default('RESERVED'),
    discount: money('discount').notNull(),
    /** The coupon's terms when the booking was made: a reprice on fare change uses these. */
    terms: jsonb('terms').notNull(),
    createdAt: createdAt(),
    redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
  },
  (t) => [
    index('coupon_redemptions_coupon_idx').on(t.couponId, t.status),
    index('coupon_redemptions_customer_idx').on(t.couponId, t.customerEmail),
    check('coupon_redemptions_status_chk', sql`${t.status} in ('RESERVED','REDEEMED','RELEASED')`),
    check('coupon_redemptions_discount_chk', sql`${t.discount} > 0`),
  ],
);

// ---------------------------------------------------------------- ledger & wallets (1.5)

/**
 * Chart of accounts. `cached_balance` (signed: + debit, − credit) is maintained ONLY by a trigger on
 * ledger_entries; a direct UPDATE of it is rejected by the database.
 */
export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    id: id(),
    /** e.g. PLATFORM_REVENUE, AGENCY_WALLET:<agency id>, SUPPLIER_PAYABLE:buddha-air, GATEWAY_CLEARING:esewa */
    code: varchar('code', { length: 80 }).notNull().unique(),
    type: varchar('type', { length: 24 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    /** DEBIT (assets, expenses) | CREDIT (liabilities, revenue) — only for display. */
    normalSide: varchar('normal_side', { length: 6 }).notNull(),
    agencyId: uuid('agency_id').references(() => agencies.id),
    currency: varchar('currency', { length: 3 }).notNull().default('NPR'),
    cachedBalance: money('cached_balance').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('ledger_accounts_agency_wallet_uq').on(t.agencyId).where(sql`type = 'AGENCY_WALLET'`),
    check('ledger_accounts_normal_chk', sql`${t.normalSide} in ('DEBIT','CREDIT')`),
  ],
);

/** One business event. Append-only; its entries must sum to zero (deferred trigger). */
export const ledgerJournals = pgTable(
  'ledger_journals',
  {
    id: id(),
    /** Human reference shown on statements, e.g. JN7K2M9QXA. */
    reference: varchar('reference', { length: 16 }).notNull().unique(),
    /** The same business event can never be posted twice, e.g. "payment:<id>:captured". */
    idempotencyKey: varchar('idempotency_key', { length: 120 }).notNull().unique(),
    kind: varchar('kind', { length: 32 }).notNull(),
    description: varchar('description', { length: 300 }).notNull(),
    bookingId: uuid('booking_id').references(() => bookings.id),
    paymentId: uuid('payment_id').references(() => payments.id),
    refundId: uuid('refund_id').references(() => refunds.id),
    agencyId: uuid('agency_id').references(() => agencies.id),
    topupId: uuid('topup_id'),
    /** staff | agency | system */
    actorType: varchar('actor_type', { length: 12 }).notNull(),
    actorId: uuid('actor_id'),
    /** Second person, for maker-checker actions. */
    approvedBy: uuid('approved_by').references(() => staffUsers.id),
    metadata: jsonb('metadata'),
    createdAt: createdAt(),
  },
  (t) => [
    index('ledger_journals_created_idx').on(t.createdAt),
    index('ledger_journals_booking_idx').on(t.bookingId),
    index('ledger_journals_agency_idx').on(t.agencyId, t.createdAt),
  ],
);

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: id(),
    journalId: uuid('journal_id')
      .notNull()
      .references(() => ledgerJournals.id),
    accountId: uuid('account_id')
      .notNull()
      .references(() => ledgerAccounts.id),
    /** + debit, − credit. */
    amount: money('amount').notNull(),
    /**
     * The same movement in a supplier's own currency (6.1), same sign as `amount`. Only on foreign-currency
     * supplier payable lines; `amount` (rupees) is what balances.
     */
    foreignCurrency: varchar('foreign_currency', { length: 3 }),
    foreignAmount: money('foreign_amount'),
    memo: varchar('memo', { length: 200 }),
    createdAt: createdAt(),
  },
  (t) => [
    index('ledger_entries_account_idx').on(t.accountId, t.createdAt),
    index('ledger_entries_journal_idx').on(t.journalId),
    check('ledger_entries_nonzero_chk', sql`${t.amount} <> 0`),
    check('ledger_entries_foreign_chk', sql`(${t.foreignCurrency} is null) = (${t.foreignAmount} is null)`),
  ],
);

/** Credit limit history; the latest row per agency is current. Append-only. */
export const creditLimits = pgTable(
  'credit_limits',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    amount: money('amount').notNull(),
    reason: varchar('reason', { length: 300 }).notNull(),
    requestedBy: uuid('requested_by').references(() => staffUsers.id),
    approvedBy: uuid('approved_by').references(() => staffUsers.id),
    /** A sub-agent's limit set by its parent agency (5.6), instead of YatraHyve staff. */
    setByAgencyUser: uuid('set_by_agency_user').references(() => agencyUsers.id),
    createdAt: createdAt(),
  },
  (t) => [index('credit_limits_agency_idx').on(t.agencyId, t.createdAt), check('credit_limits_amount_chk', sql`${t.amount} >= 0`)],
);

/** Agency wallet top-ups (bank transfer, cheque, cash): requested, then verified by finance. */
export const topupRequests = pgTable(
  'topup_requests',
  {
    id: id(),
    reference: varchar('reference', { length: 16 }).notNull().unique(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    amount: money('amount').notNull(),
    method: varchar('method', { length: 16 }).notNull(),
    /** Bank / cheque / receipt number. The same deposit can only be credited once. */
    bankReference: varchar('bank_reference', { length: 80 }).notNull(),
    depositedAt: timestamp('deposited_at', { withTimezone: true }),
    note: text('note'),
    status: varchar('status', { length: 10 }).notNull().default('PENDING'),
    requestedByAgencyUser: uuid('requested_by_agency_user').references(() => agencyUsers.id),
    requestedByStaff: uuid('requested_by_staff').references(() => staffUsers.id),
    decidedBy: uuid('decided_by').references(() => staffUsers.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    journalId: uuid('journal_id').references(() => ledgerJournals.id),
    /** 5.5: TOPUP or REPAYMENT (of credit used). Both credit the wallet. */
    purpose: varchar('purpose', { length: 10 }).notNull().default('TOPUP'),
    /** 5.5 online top-ups (method GATEWAY): the gateway, our reference sent to it, and what it confirmed. */
    gateway: varchar('gateway', { length: 20 }),
    merchantReference: varchar('merchant_reference', { length: 60 }).unique(),
    gatewayReference: varchar('gateway_reference', { length: 100 }),
    verifiedAmount: money('verified_amount'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verificationAttempts: integer('verification_attempts').notNull().default(0),
    /** 5.5: the deposit slip, in private agency storage. */
    slipStorageKey: varchar('slip_storage_key', { length: 200 }),
    slipContentType: varchar('slip_content_type', { length: 60 }),
    slipFileName: varchar('slip_file_name', { length: 200 }),
    slipSize: integer('slip_size'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('topup_requests_status_idx').on(t.status, t.createdAt),
    index('topup_requests_agency_idx').on(t.agencyId, t.createdAt),
    uniqueIndex('topup_requests_deposit_uq').on(t.method, t.bankReference).where(sql`status in ('PENDING','APPROVED')`),
    check('topup_requests_amount_chk', sql`${t.amount} > 0`),
    check('topup_requests_status_chk', sql`${t.status} in ('PENDING','APPROVED','REJECTED','CANCELLED','UNPAID','FAILED')`),
    check('topup_requests_requester_chk', sql`${t.requestedByAgencyUser} is not null or ${t.requestedByStaff} is not null`),
    check('topup_requests_purpose_chk', sql`${t.purpose} in ('TOPUP','REPAYMENT')`),
    check('topup_requests_gateway_chk', sql`(${t.method} = 'GATEWAY') = (${t.gateway} is not null and ${t.merchantReference} is not null)`),
  ],
);

/** Low-balance and credit alerts an agency has chosen (5.5), and whether each is armed (re-armed once it clears). */
export const agencyWalletAlerts = pgTable(
  'agency_wallet_alerts',
  {
    agencyId: uuid('agency_id')
      .primaryKey()
      .references(() => agencies.id),
    lowBalanceBelow: money('low_balance_below'),
    creditUsePercent: integer('credit_use_percent'),
    lowBalanceArmed: boolean('low_balance_armed').notNull().default(true),
    creditUseArmed: boolean('credit_use_armed').notNull().default(true),
    updatedBy: uuid('updated_by').references(() => agencyUsers.id, { onDelete: 'set null' }),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('agency_wallet_alerts_low_chk', sql`${t.lowBalanceBelow} is null or ${t.lowBalanceBelow} >= 0`),
    check('agency_wallet_alerts_pct_chk', sql`${t.creditUsePercent} is null or ${t.creditUsePercent} between 1 and 100`),
  ],
);

/** Results of the ledger reconciliation job. */
export const ledgerChecks = pgTable('ledger_checks', {
  id: id(),
  ok: boolean('ok').notNull(),
  accountsChecked: integer('accounts_checked').notNull(),
  mismatches: jsonb('mismatches').notNull().default([]),
  unbalancedJournals: integer('unbalanced_journals').notNull().default(0),
  posted: integer('posted').notNull().default(0),
  ranAt: timestamp('ran_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------- notifications & jobs (1.6)

/** Editable message per event × channel × locale. Defaults are created from code once; then they are data. */
export const notificationTemplates = pgTable(
  'notification_templates',
  {
    id: id(),
    event: varchar('event', { length: 40 }).notNull(),
    channel: varchar('channel', { length: 10 }).notNull(),
    locale: varchar('locale', { length: 8 }).notNull().default('en'),
    subject: varchar('subject', { length: 200 }),
    body: text('body').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    version: integer('version').notNull().default(1),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('notification_templates_uq').on(t.event, t.channel, t.locale),
    check('notification_templates_channel_chk', sql`${t.channel} in ('EMAIL','SMS','PUSH','WHATSAPP')`),
    check('notification_templates_subject_chk', sql`${t.channel} <> 'EMAIL' or ${t.subject} is not null`),
  ],
);

/**
 * One message to deliver. Written in the same transaction as the business change it describes, so a
 * crash can never lose it. A `jobs` row drives delivery and retries.
 */
export const notificationOutbox = pgTable(
  'notification_outbox',
  {
    id: id(),
    event: varchar('event', { length: 40 }).notNull(),
    channel: varchar('channel', { length: 10 }).notNull(),
    locale: varchar('locale', { length: 8 }).notNull().default('en'),
    recipient: varchar('recipient', { length: 254 }).notNull(),
    /** Template variables. Wiped for sensitive events once the message is delivered or expires. */
    payload: jsonb('payload').notNull(),
    sensitive: boolean('sensitive').notNull().default(false),
    /** Unique per logical message, so retried business code can't send twice. */
    dedupeKey: varchar('dedupe_key', { length: 160 }).notNull(),
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'set null' }),
    agencyId: uuid('agency_id').references(() => agencies.id),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** 7.6: sent for an agency storefront: the message carries its brand and links to its site. */
    storefrontId: uuid('storefront_id').references((): AnyPgColumn => agencyStorefronts.id),
    status: varchar('status', { length: 12 }).notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    /** Rendered subject (never stored for sensitive events). */
    subject: varchar('subject', { length: 200 }),
    templateVersion: integer('template_version'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('notification_outbox_dedupe_uq').on(t.dedupeKey),
    index('notification_outbox_status_idx').on(t.status, t.createdAt),
    index('notification_outbox_booking_idx').on(t.bookingId),
    index('notification_outbox_event_idx').on(t.event, t.createdAt),
    check('notification_outbox_status_chk', sql`${t.status} in ('PENDING','SENT','FAILED','DEAD','SKIPPED','CANCELLED')`),
    check('notification_outbox_channel_chk', sql`${t.channel} in ('EMAIL','SMS','PUSH','WHATSAPP')`),
  ],
);

/**
 * Durable background job queue. Workers claim due rows with SELECT … FOR UPDATE SKIP LOCKED, so any
 * number of API instances can run them; a crashed worker's job is picked up again when its lock expires.
 */
export const jobs = pgTable(
  'jobs',
  {
    id: id(),
    kind: varchar('kind', { length: 60 }).notNull(),
    payload: jsonb('payload').notNull().default({}),
    status: varchar('status', { length: 12 }).notNull().default('QUEUED'),
    runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lockedBy: varchar('locked_by', { length: 80 }),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastError: text('last_error'),
    dedupeKey: varchar('dedupe_key', { length: 160 }),
    createdAt: createdAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('jobs_due_idx').on(t.status, t.runAt),
    uniqueIndex('jobs_dedupe_uq').on(t.dedupeKey),
    check('jobs_status_chk', sql`${t.status} in ('QUEUED','RUNNING','SUCCEEDED','DEAD','CANCELLED')`),
    check('jobs_attempts_chk', sql`${t.maxAttempts} >= 1 and ${t.attempts} >= 0`),
  ],
);

/** Recurring tasks. Exactly one instance runs each due task (compare-and-set on next_run_at). */
export const jobSchedules = pgTable('job_schedules', {
  name: varchar('name', { length: 60 }).primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull().defaultNow(),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  lastStatus: varchar('last_status', { length: 8 }),
  lastDurationMs: integer('last_duration_ms'),
  lastError: text('last_error'),
  lastResult: jsonb('last_result'),
  updatedBy: uuid('updated_by').references(() => staffUsers.id),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------- support (2.4)

/** A customer's question to Operations, usually about one booking. */
export const supportTickets = pgTable(
  'support_tickets',
  {
    id: id(),
    /** SPxxxxxx, quoted in emails. */
    reference: varchar('reference', { length: 12 }).notNull().unique(),
    userId: uuid('user_id').references(() => users.id),
    bookingId: uuid('booking_id').references(() => bookings.id),
    contactName: varchar('contact_name', { length: 120 }).notNull(),
    contactEmail: varchar('contact_email', { length: 254 }).notNull(),
    contactPhone: varchar('contact_phone', { length: 20 }),
    category: varchar('category', { length: 20 }).notNull(),
    subject: varchar('subject', { length: 140 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('OPEN'),
    priority: varchar('priority', { length: 8 }).notNull().default('NORMAL'),
    assignedTo: uuid('assigned_to').references(() => staffUsers.id),
    lastCustomerMessageAt: timestamp('last_customer_message_at', { withTimezone: true }),
    lastStaffMessageAt: timestamp('last_staff_message_at', { withTimezone: true }),
    /** First public staff reply: for response-time reporting. */
    firstResponseAt: timestamp('first_response_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    // ---- 3.6: SLA clocks, escalation, links
    /** First public staff reply is due by. Null for requests staff opened themselves. */
    firstResponseDueAt: timestamp('first_response_due_at', { withTimezone: true }),
    /** Resolution due by if the clock had never paused; the effective due time adds paused_seconds. */
    resolutionDueAt: timestamp('resolution_due_at', { withTimezone: true }),
    /** Seconds spent waiting for the customer or resolved-then-reopened, which don't count. */
    pausedSeconds: integer('paused_seconds').notNull().default(0),
    /** Set while PENDING_CUSTOMER or RESOLVED: the resolution clock is stopped. */
    pausedSince: timestamp('paused_since', { withTimezone: true }),
    firstResponseBreached: boolean('first_response_breached').notNull().default(false),
    resolutionBreached: boolean('resolution_breached').notNull().default(false),
    escalationLevel: integer('escalation_level').notNull().default(0),
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** Closed by the auto-close job rather than a person. */
    autoClosed: boolean('auto_closed').notNull().default(false),
    /** How many times the customer reopened it after it was resolved. */
    reopenCount: integer('reopen_count').notNull().default(0),
    cancellationId: uuid('cancellation_id').references(() => cancellations.id),
    refundId: uuid('refund_id').references(() => refunds.id),
    /** Staff member who opened the request on the customer's behalf. */
    openedBy: uuid('opened_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('support_tickets_status_idx').on(t.status, t.lastCustomerMessageAt),
    index('support_tickets_sla_idx').on(t.status, t.firstResponseDueAt),
    index('support_tickets_created_idx').on(t.createdAt),
    index('support_tickets_cancellation_idx').on(t.cancellationId),
    index('support_tickets_refund_idx').on(t.refundId),
    check('support_tickets_escalation_chk', sql`${t.escalationLevel} between 0 and 2`),
    check('support_tickets_paused_chk', sql`${t.pausedSeconds} >= 0`),
    index('support_tickets_user_idx').on(t.userId),
    index('support_tickets_booking_idx').on(t.bookingId),
    index('support_tickets_assignee_idx').on(t.assignedTo),
    check('support_tickets_status_chk', sql`${t.status} in ('OPEN','PENDING_CUSTOMER','RESOLVED','CLOSED')`),
    check('support_tickets_priority_chk', sql`${t.priority} in ('LOW','NORMAL','HIGH','URGENT')`),
    check('support_tickets_category_chk', sql`${t.category} in ('CANCELLATION','REFUND','BOOKING_CHANGE','PAYMENT','TICKET','OTHER')`),
  ],
);

export const supportTicketMessages = pgTable(
  'support_ticket_messages',
  {
    id: id(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => supportTickets.id, { onDelete: 'cascade' }),
    authorType: varchar('author_type', { length: 8 }).notNull(),
    staffId: uuid('staff_id').references(() => staffUsers.id),
    body: text('body').notNull(),
    /** Staff-only note; never returned to the customer. */
    internal: boolean('internal').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('support_ticket_messages_ticket_idx').on(t.ticketId, t.createdAt),
    check('support_ticket_messages_author_chk', sql`${t.authorType} in ('CUSTOMER','STAFF','SYSTEM')`),
    check('support_ticket_messages_internal_chk', sql`not ${t.internal} or ${t.authorType} = 'STAFF'`),
  ],
);

/** SLA targets per priority (3.6). Seeded with DEFAULT_SLA_TARGETS; edited by a supervisor. */
export const supportSlaPolicies = pgTable(
  'support_sla_policies',
  {
    priority: varchar('priority', { length: 8 }).primaryKey(),
    firstResponseMinutes: integer('first_response_minutes').notNull(),
    resolutionMinutes: integer('resolution_minutes').notNull(),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
  },
  (t) => [
    check('support_sla_priority_chk', sql`${t.priority} in ('LOW','NORMAL','HIGH','URGENT')`),
    check('support_sla_minutes_chk', sql`${t.firstResponseMinutes} between 5 and 20160 and ${t.resolutionMinutes} between 15 and 43200 and ${t.resolutionMinutes} >= ${t.firstResponseMinutes}`),
  ],
);

/** Every change of escalation level (3.6). Append-only. */
export const supportEscalations = pgTable(
  'support_escalations',
  {
    id: id(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => supportTickets.id),
    fromLevel: integer('from_level').notNull(),
    toLevel: integer('to_level').notNull(),
    reason: text('reason').notNull(),
    /** Null when the SLA job escalated it. */
    staffId: uuid('staff_id').references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('support_escalations_ticket_idx').on(t.ticketId, t.createdAt),
    index('support_escalations_created_idx').on(t.createdAt),
    check('support_escalations_levels_chk', sql`${t.fromLevel} between 0 and 2 and ${t.toLevel} between 0 and 2 and ${t.fromLevel} <> ${t.toLevel}`),
  ],
);

/**
 * Internal notes on a booking (3.1). Staff-only and append-only: a note is never edited or deleted, so
 * the booking timeline stays a faithful record. Customers never see these.
 */
export const bookingNotes = pgTable(
  'booking_notes',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => staffUsers.id),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('booking_notes_booking_idx').on(t.bookingId, t.createdAt)],
);

/**
 * Staff deactivating or reactivating a customer account (3.3). `users.is_active` holds the current state;
 * this is the history, with who did it and why.
 */
export const customerAccountEvents = pgTable(
  'customer_account_events',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    action: varchar('action', { length: 12 }).notNull(),
    reason: text('reason').notNull(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [index('customer_account_events_user_idx').on(t.userId, t.createdAt), check('customer_account_events_action_chk', sql`${t.action} in ('DEACTIVATE','REACTIVATE')`)],
);

// ---------------------------------------------------------------- supplier management (3.4)

/**
 * Who the supplier is as a business, whether we've verified them, and how we settle with them. One row
 * per supplier, created on first edit (the suppliers row itself is owned by the integration framework).
 */
export const supplierProfiles = pgTable(
  'supplier_profiles',
  {
    supplierId: uuid('supplier_id')
      .primaryKey()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    legalName: varchar('legal_name', { length: 160 }),
    tradeName: varchar('trade_name', { length: 120 }),
    /** Company registration number (Office of the Company Registrar, or the foreign equivalent). */
    registrationNumber: varchar('registration_number', { length: 40 }),
    /** PAN or VAT number. */
    taxNumber: varchar('tax_number', { length: 20 }),
    country: varchar('country', { length: 2 }).notNull().default('NP'),
    address: text('address'),
    website: varchar('website', { length: 200 }),
    /** PENDING | VERIFIED | SUSPENDED */
    verificationStatus: varchar('verification_status', { length: 10 }).notNull().default('PENDING'),
    verificationNote: text('verification_note'),
    verifiedBy: uuid('verified_by').references(() => staffUsers.id),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    /** PREPAID_DEPOSIT | CREDIT | PAY_PER_BOOKING */
    settlementModel: varchar('settlement_model', { length: 16 }),
    /** DAILY | WEEKLY | FORTNIGHTLY | MONTHLY */
    settlementCycle: varchar('settlement_cycle', { length: 12 }),
    /** Days after the cycle closes that payment is due. */
    paymentTermsDays: integer('payment_terms_days'),
    creditLimit: money('credit_limit'),
    /** The currency we pay this supplier in (6.1). Foreign ones need an exchange rate to sell. */
    settlementCurrency: varchar('settlement_currency', { length: 3 }).notNull().default('NPR'),
    settlementNotes: text('settlement_notes'),
    notes: text('notes'),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('supplier_profiles_verification_chk', sql`${t.verificationStatus} in ('PENDING','VERIFIED','SUSPENDED')`),
    check('supplier_profiles_model_chk', sql`${t.settlementModel} is null or ${t.settlementModel} in ('PREPAID_DEPOSIT','CREDIT','PAY_PER_BOOKING')`),
    check('supplier_profiles_cycle_chk', sql`${t.settlementCycle} is null or ${t.settlementCycle} in ('DAILY','WEEKLY','FORTNIGHTLY','MONTHLY')`),
  ],
);

export const supplierContacts = pgTable(
  'supplier_contacts',
  {
    id: id(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    /** ACCOUNT_MANAGER | OPERATIONS | FINANCE | TECHNICAL | ESCALATION */
    role: varchar('role', { length: 16 }).notNull(),
    email: varchar('email', { length: 254 }),
    phone: varchar('phone', { length: 20 }),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('supplier_contacts_supplier_idx').on(t.supplierId),
    check('supplier_contacts_role_chk', sql`${t.role} in ('ACCOUNT_MANAGER','OPERATIONS','FINANCE','TECHNICAL','ESCALATION')`),
  ],
);

/**
 * The commission the supplier contractually gives us. Pricing rules (SUPPLIER_COMMISSION) decide what we
 * pass on per booking; Operations checks them against these agreements.
 */
export const supplierAgreements = pgTable(
  'supplier_agreements',
  {
    id: id(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    /** Contract or letter reference. */
    reference: varchar('reference', { length: 60 }).notNull(),
    /** PERCENT (of the base fare) | FIXED (NPR per passenger) */
    calc: varchar('calc', { length: 8 }).notNull(),
    value: numeric('value', { precision: 12, scale: 4, mode: 'number' }).notNull(),
    /** Most per passenger, for PERCENT agreements. */
    capPerPax: money('cap_per_pax'),
    /** ADULT | CHILD; null for every passenger. */
    paxType: varchar('pax_type', { length: 8 }),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    notes: text('notes'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('supplier_agreements_supplier_idx').on(t.supplierId, t.validFrom),
    check('supplier_agreements_calc_chk', sql`${t.calc} in ('FIXED','PERCENT')`),
    check('supplier_agreements_value_chk', sql`${t.value} >= 0 and (${t.calc} = 'FIXED' or ${t.value} <= 100)`),
    check('supplier_agreements_dates_chk', sql`${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`),
  ],
);

/** A route Operations has stopped selling on one supplier. Searches skip it; existing bookings are unaffected. */
export const supplierRoutePauses = pgTable(
  'supplier_route_pauses',
  {
    id: id(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    origin: varchar('origin', { length: 8 }).notNull(),
    destination: varchar('destination', { length: 8 }).notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('supplier_route_pauses_uq').on(t.supplierId, t.origin, t.destination)],
);

// ---------------------------------------------------------------- finance (3.5)

/** A gateway's settlement to our bank, imported from its statement (CSV). Posted settlements can't change. */
export const gatewaySettlements = pgTable(
  'gateway_settlements',
  {
    id: id(),
    /** GS + 8 characters. */
    reference: varchar('reference', { length: 16 }).notNull().unique(),
    gateway: varchar('gateway', { length: 20 }).notNull(),
    settlementDate: date('settlement_date').notNull(),
    bankReference: varchar('bank_reference', { length: 100 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('DRAFT'),
    gross: money('gross').notNull(),
    fees: money('fees').notNull(),
    net: money('net').notNull(),
    note: text('note'),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => staffUsers.id),
    postedBy: uuid('posted_by').references(() => staffUsers.id),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    journalId: uuid('journal_id').references(() => ledgerJournals.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('gateway_settlements_gateway_idx').on(t.gateway, t.settlementDate),
    uniqueIndex('gateway_settlements_bank_ref_uq').on(t.gateway, t.bankReference).where(sql`status <> 'DISCARDED'`),
    check('gateway_settlements_status_chk', sql`${t.status} in ('DRAFT','POSTED','DISCARDED')`),
    check('gateway_settlements_net_chk', sql`${t.net} = ${t.gross} - ${t.fees}`),
  ],
);

/** One row of a settlement file and what it matched. Append-only. */
export const gatewaySettlementLines = pgTable(
  'gateway_settlement_lines',
  {
    id: id(),
    settlementId: uuid('settlement_id')
      .notNull()
      .references(() => gatewaySettlements.id),
    rowNumber: integer('row_number').notNull(),
    merchantReference: varchar('merchant_reference', { length: 100 }),
    gatewayReference: varchar('gateway_reference', { length: 100 }),
    amount: money('amount').notNull(),
    fee: money('fee').notNull().default(0),
    match: varchar('match', { length: 16 }).notNull(),
    paymentId: uuid('payment_id').references(() => payments.id),
    refundId: uuid('refund_id').references(() => refunds.id),
    /** 5.5: an agency's online wallet top-up through this gateway. */
    topupId: uuid('topup_id').references(() => topupRequests.id),
    expectedAmount: money('expected_amount'),
  },
  (t) => [
    index('gateway_settlement_lines_settlement_idx').on(t.settlementId),
    index('gateway_settlement_lines_payment_idx').on(t.paymentId),
    index('gateway_settlement_lines_refund_idx').on(t.refundId),
    check('gateway_settlement_lines_match_chk', sql`${t.match} in ('MATCHED','AMOUNT_MISMATCH','NOT_FOUND','ALREADY_SETTLED','DUPLICATE')`),
  ],
);

/**
 * Invoices and credit notes (3.5). Append-only (trigger): a mistake is corrected with a credit note,
 * never by editing. Numbers come from `invoice_sequences`, gapless per fiscal year and kind.
 */
export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    number: varchar('number', { length: 30 }).notNull().unique(),
    kind: varchar('kind', { length: 12 }).notNull(),
    fiscalYear: varchar('fiscal_year', { length: 7 }).notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    refundId: uuid('refund_id').references(() => refunds.id),
    originalInvoiceId: uuid('original_invoice_id'),
    sellerName: varchar('seller_name', { length: 200 }).notNull(),
    sellerPan: varchar('seller_pan', { length: 20 }),
    sellerAddress: varchar('seller_address', { length: 300 }),
    buyerName: varchar('buyer_name', { length: 200 }).notNull(),
    buyerPan: varchar('buyer_pan', { length: 20 }),
    buyerEmail: varchar('buyer_email', { length: 254 }),
    supplierAmount: money('supplier_amount').notNull(),
    serviceAmount: money('service_amount').notNull(),
    taxableAmount: money('taxable_amount').notNull(),
    vatAmount: money('vat_amount').notNull(),
    vatRate: numeric('vat_rate', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    total: money('total').notNull(),
    lines: jsonb('lines').notNull(),
  },
  (t) => [
    index('invoices_issued_idx').on(t.issuedAt),
    index('invoices_booking_idx').on(t.bookingId),
    uniqueIndex('invoices_booking_invoice_uq').on(t.bookingId).where(sql`kind = 'INVOICE'`),
    uniqueIndex('invoices_refund_uq').on(t.refundId).where(sql`kind = 'CREDIT_NOTE'`),
    check('invoices_kind_chk', sql`${t.kind} in ('INVOICE','CREDIT_NOTE')`),
    check('invoices_totals_chk', sql`${t.total} = ${t.supplierAmount} + ${t.serviceAmount} and ${t.serviceAmount} = ${t.taxableAmount} + ${t.vatAmount}`),
    check('invoices_credit_note_chk', sql`${t.kind} = 'INVOICE' or (${t.refundId} is not null and ${t.originalInvoiceId} is not null)`),
  ],
);

export const invoiceSequences = pgTable('invoice_sequences', {
  /** e.g. INVOICE:2026-27 */
  series: varchar('series', { length: 24 }).primaryKey(),
  lastNumber: integer('last_number').notNull(),
  /** The START row's created_at is when invoicing began: bookings ticketed before it get no invoice. */
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- marketing (4.5)

/** Every grant or withdrawal of marketing consent, with where it came from. Append-only. */
export const marketingConsentLog = pgTable(
  'marketing_consent_log',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    granted: boolean('granted').notNull(),
    /** REGISTRATION | ACCOUNT | UNSUBSCRIBE_PAGE | ONE_CLICK | STAFF */
    source: varchar('source', { length: 20 }).notNull(),
    /** The consent wording the customer saw (version), for proof. */
    wording: varchar('wording', { length: 20 }),
    /** The campaign whose unsubscribe link was used. */
    campaignId: uuid('campaign_id'),
    ip: varchar('ip', { length: 64 }),
    userAgent: varchar('user_agent', { length: 200 }),
    createdAt: createdAt(),
  },
  (t) => [index('marketing_consent_log_user_idx').on(t.userId, t.createdAt), index('marketing_consent_log_campaign_idx').on(t.campaignId), check('marketing_consent_log_source_chk', sql`${t.source} in ('REGISTRATION','ACCOUNT','UNSUBSCRIBE_PAGE','ONE_CLICK','STAFF')`)],
);

/** Addresses never sent marketing email, whatever their consent says. Lower-case email. */
export const marketingSuppressions = pgTable(
  'marketing_suppressions',
  {
    email: varchar('email', { length: 254 }).primaryKey(),
    /** UNSUBSCRIBED | MANUAL | BOUNCED | COMPLAINT */
    reason: varchar('reason', { length: 12 }).notNull(),
    note: varchar('note', { length: 300 }),
    campaignId: uuid('campaign_id'),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [check('marketing_suppressions_reason_chk', sql`${t.reason} in ('UNSUBSCRIBED','MANUAL','BOUNCED','COMPLAINT')`)],
);

/** A send of an approved CMS campaign entry. One per entry: a campaign is sent once. */
export const emailCampaigns = pgTable(
  'email_campaigns',
  {
    id: id(),
    entryId: uuid('entry_id')
      .notNull()
      .unique()
      .references(() => cmsEntries.id),
    title: varchar('title', { length: 200 }).notNull(),
    subject: varchar('subject', { length: 200 }).notNull(),
    /** The content as approved, rendered into every message. */
    content: jsonb('content').notNull(),
    audience: varchar('audience', { length: 12 }).notNull(),
    /** PREPARING → SENDING → DONE (every message handed to the outbox), or CANCELLED. */
    status: varchar('status', { length: 10 }).notNull().default('PREPARING'),
    recipientCount: integer('recipient_count'),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [check('email_campaigns_status_chk', sql`${t.status} in ('PREPARING','SENDING','DONE','CANCELLED')`)],
);

export const campaignRecipients = pgTable(
  'campaign_recipients',
  {
    id: id(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => emailCampaigns.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    email: varchar('email', { length: 254 }).notNull(),
    /** PENDING → QUEUED (in the outbox), or SKIPPED. */
    status: varchar('status', { length: 8 }).notNull().default('PENDING'),
    skipReason: varchar('skip_reason', { length: 120 }),
    outboxId: uuid('outbox_id').references(() => notificationOutbox.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('campaign_recipients_uq').on(t.campaignId, t.email),
    index('campaign_recipients_pending_idx').on(t.campaignId, t.status),
    check('campaign_recipients_status_chk', sql`${t.status} in ('PENDING','QUEUED','SKIPPED')`),
  ],
);

/* ------------------------------------------------------------------ public booking API (7.3) */

/**
 * An agency's API client: a program that books through `/api/v1` with the agency's prices, wallet and credit.
 * Calls act as the agency user who created it (its permissions, narrowed to the client's scopes), so the client
 * stops working when that user loses access. A SANDBOX client only reaches test suppliers.
 */
export const apiClients = pgTable(
  'api_clients',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    name: varchar('name', { length: 80 }).notNull(),
    /** LIVE or SANDBOX. */
    environment: varchar('environment', { length: 8 }).notNull(),
    /** The agency user the client acts as (whoever created it, unless reassigned). */
    actingUserId: uuid('acting_user_id')
      .notNull()
      .references(() => agencyUsers.id),
    scopes: jsonb('scopes').$type<string[]>().notNull(),
    /** IPv4/IPv6 addresses or CIDR ranges; empty = any address. */
    ipAllowlist: jsonb('ip_allowlist').$type<string[]>().notNull().default([]),
    rateLimitPerMinute: integer('rate_limit_per_minute').notNull().default(60),
    /** ACTIVE, SUSPENDED (by YatraHyve) or REVOKED (by the agency, final). */
    status: varchar('status', { length: 12 }).notNull().default('ACTIVE'),
    suspendedReason: varchar('suspended_reason', { length: 500 }),
    suspendedBy: uuid('suspended_by').references(() => staffUsers.id),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => agencyUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('api_clients_agency_idx').on(t.agencyId)],
);

/** A client's secret keys. Only a SHA-256 hash of the secret is kept; the key is shown once. Two at a time for rotation. */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: id(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => apiClients.id),
    /** The public part of the key, e.g. `yh_live_3f9a1c2b` (unique; used to find the key). */
    prefix: varchar('prefix', { length: 24 }).notNull().unique(),
    secretHash: varchar('secret_hash', { length: 64 }).notNull(),
    last4: varchar('last4', { length: 4 }).notNull(),
    createdBy: uuid('created_by').references(() => agencyUsers.id),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('api_keys_client_idx').on(t.clientId)],
);

/** Every call to the public API: what, by whom, the answer. No bodies (they hold personal data). Kept 90 days. */
export const apiCallLogs = pgTable(
  'api_call_logs',
  {
    id: id(),
    clientId: uuid('client_id').references(() => apiClients.id),
    keyId: uuid('key_id').references(() => apiKeys.id),
    method: varchar('method', { length: 8 }).notNull(),
    path: varchar('path', { length: 200 }).notNull(),
    status: integer('status').notNull(),
    durationMs: integer('duration_ms').notNull(),
    ip: varchar('ip', { length: 64 }),
    errorCode: varchar('error_code', { length: 60 }),
    idempotencyKey: varchar('idempotency_key', { length: 80 }),
    bookingReference: varchar('booking_reference', { length: 12 }),
    createdAt: createdAt(),
  },
  (t) => [index('api_call_logs_client_idx').on(t.clientId, t.createdAt)],
);

/**
 * Idempotency for the public API's writes: the first answer to a key is stored and replayed for a retry with the
 * same request; the same key with a different request is refused. Kept 7 days.
 */
export const apiIdempotencyKeys = pgTable(
  'api_idempotency_keys',
  {
    id: id(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => apiClients.id),
    key: varchar('key', { length: 80 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    /** Null while the first request is still running. */
    status: integer('status'),
    response: jsonb('response'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('api_idempotency_client_key').on(t.clientId, t.key)],
);

/** Where a client wants booking events sent. The signing secret is encrypted (SecretBox). */
export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: id(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => apiClients.id),
    url: varchar('url', { length: 500 }).notNull(),
    events: jsonb('events').$type<string[]>().notNull(),
    secretEncrypted: text('secret_encrypted').notNull(),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => agencyUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('webhook_endpoints_client_idx').on(t.clientId)],
);

/** One event for one endpoint, delivered by the job queue with retries. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: id(),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id),
    /** The event's id (the same for every endpoint it goes to); receivers use it to ignore repeats. */
    eventId: uuid('event_id').notNull(),
    eventType: varchar('event_type', { length: 40 }).notNull(),
    bookingId: uuid('booking_id').references(() => bookings.id),
    payload: jsonb('payload').notNull(),
    /** PENDING, DELIVERED or FAILED (every attempt used). */
    status: varchar('status', { length: 12 }).notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    lastStatusCode: integer('last_status_code'),
    lastError: varchar('last_error', { length: 500 }),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('webhook_deliveries_endpoint_idx').on(t.endpointId, t.createdAt)],
);

// ---------------------------------------------------------------- 7.4 supplier distribution

/**
 * A distributor's net-rate agreement (7.4): for the products listed, the agency pays the operator's price plus the
 * agreed margin, instead of the usual B2B rules and commission. One open agreement per agency. It is activated by a
 * different staff member from the one who last changed it, and its rates change only while it isn't ACTIVE.
 */
export const distributionAgreements = pgTable(
  'distribution_agreements',
  {
    id: id(),
    code: varchar('code', { length: 20 }).notNull(),
    agencyId: uuid('agency_id')
      .notNull()
      .references(() => agencies.id),
    status: varchar('status', { length: 10 }).notNull().default('DRAFT'),
    /** [{ productType, marginPercent }] */
    rates: jsonb('rates').$type<{ productType: string; marginPercent: number }[]>().notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    notes: varchar('notes', { length: 1000 }),
    /** Why it was suspended or ended (the agency sees it). */
    statusReason: varchar('status_reason', { length: 500 }),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    updatedBy: uuid('updated_by').references(() => staffUsers.id),
    activatedBy: uuid('activated_by').references(() => staffUsers.id),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('distribution_agreements_code_uq').on(t.code),
    uniqueIndex('distribution_agreements_open_uq').on(t.agencyId).where(sql`${t.status} <> 'ENDED'`),
    check('distribution_agreements_status_chk', sql`${t.status} in ('DRAFT','ACTIVE','SUSPENDED','ENDED')`),
    check('distribution_agreements_dates_chk', sql`${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`),
  ],
);

/** Places on a tour departure kept for a distributor until `release_days` before the departure (7.4). */
export const distributionTourAllotments = pgTable(
  'distribution_tour_allotments',
  {
    id: id(),
    agreementId: uuid('agreement_id')
      .notNull()
      .references(() => distributionAgreements.id, { onDelete: 'cascade' }),
    departureId: uuid('departure_id')
      .notNull()
      .references(() => tourDepartures.id, { onDelete: 'cascade' }),
    places: integer('places').notNull(),
    releaseDays: integer('release_days').notNull().default(0),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('distribution_tour_allotments_uq').on(t.agreementId, t.departureId),
    index('distribution_tour_allotments_departure_idx').on(t.departureId),
    check('distribution_tour_allotments_chk', sql`${t.places} between 1 and 500 and ${t.releaseDays} between 0 and 120`),
  ],
);

/** Vehicles a day of a rental fleet kept for a distributor over a date range, released `release_days` before each pickup (7.4). */
export const distributionRentalAllotments = pgTable(
  'distribution_rental_allotments',
  {
    id: id(),
    agreementId: uuid('agreement_id')
      .notNull()
      .references(() => distributionAgreements.id, { onDelete: 'cascade' }),
    fleetId: uuid('fleet_id')
      .notNull()
      .references(() => rentalFleet.id, { onDelete: 'cascade' }),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    vehicles: integer('vehicles').notNull(),
    releaseDays: integer('release_days').notNull().default(0),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('distribution_rental_allotments_fleet_idx').on(t.fleetId, t.startDate),
    check('distribution_rental_allotments_chk', sql`${t.vehicles} between 1 and 200 and ${t.releaseDays} between 0 and 120 and ${t.endDate} >= ${t.startDate}`),
  ],
);

// ---------------------------------------------------------------- white-label storefronts (7.6)

/**
 * An agency's storefront: its own consumer site on the YatraHyve consumer app, at `<subdomain>.<base domain>` or
 * its own domain once the DNS record proves the agency controls it. Live only while ACTIVE (Operations approves
 * it) and the agency is approved.
 */
export const agencyStorefronts = pgTable(
  'agency_storefronts',
  {
    id: id(),
    agencyId: uuid('agency_id')
      .notNull()
      .unique()
      .references(() => agencies.id),
    status: varchar('status', { length: 12 }).notNull().default('DRAFT'),
    subdomain: varchar('subdomain', { length: 40 }).notNull(),
    customDomain: varchar('custom_domain', { length: 253 }),
    /** The value the agency puts in a TXT record at `_yatrahyve.<domain>`. */
    domainToken: varchar('domain_token', { length: 40 }),
    domainVerifiedAt: timestamp('domain_verified_at', { withTimezone: true }),
    displayName: varchar('display_name', { length: 80 }).notNull(),
    tagline: varchar('tagline', { length: 160 }),
    primaryColor: varchar('primary_color', { length: 7 }).notNull(),
    accentColor: varchar('accent_color', { length: 7 }).notNull(),
    contactEmail: varchar('contact_email', { length: 254 }).notNull(),
    contactPhone: varchar('contact_phone', { length: 20 }).notNull(),
    address: text('address'),
    /** Offering codes the storefront sells. */
    products: jsonb('products').$type<string[]>().notNull().default([]),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by').references(() => agencyUsers.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: uuid('reviewed_by').references(() => staffUsers.id),
    reviewNote: text('review_note'),
    version: integer('version').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('agency_storefronts_subdomain_uq').on(t.subdomain),
    uniqueIndex('agency_storefronts_domain_uq').on(t.customDomain),
    index('agency_storefronts_status_idx').on(t.status),
    check('agency_storefronts_status_chk', sql`${t.status} in ('DRAFT','SUBMITTED','ACTIVE','REJECTED','SUSPENDED')`),
    check('agency_storefronts_colour_chk', sql`${t.primaryColor} ~ '^#[0-9a-fA-F]{6}$' and ${t.accentColor} ~ '^#[0-9a-fA-F]{6}$'`),
  ],
);

/** The storefront's logo (PNG, JPEG or WebP, base64), one per storefront. */
export const storefrontLogos = pgTable('storefront_logos', {
  storefrontId: uuid('storefront_id')
    .primaryKey()
    .references(() => agencyStorefronts.id, { onDelete: 'cascade' }),
  contentType: varchar('content_type', { length: 20 }).notNull(),
  data: text('data').notNull(),
  updatedAt: updatedAt(),
});

/** The storefront's own pages (About, Contact, Terms, Privacy, Questions): plain text, shown as paragraphs. */
export const storefrontPages = pgTable(
  'storefront_pages',
  {
    id: id(),
    storefrontId: uuid('storefront_id')
      .notNull()
      .references(() => agencyStorefronts.id, { onDelete: 'cascade' }),
    slug: varchar('slug', { length: 20 }).notNull(),
    title: varchar('title', { length: 120 }).notNull(),
    body: text('body').notNull(),
    published: boolean('published').notNull().default(false),
    updatedByAgencyUser: uuid('updated_by_agency_user').references(() => agencyUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('storefront_pages_uq').on(t.storefrontId, t.slug)],
);

/** Every status change of a storefront, with who made it and why. */
export const storefrontStatusHistory = pgTable(
  'storefront_status_history',
  {
    id: id(),
    storefrontId: uuid('storefront_id')
      .notNull()
      .references(() => agencyStorefronts.id, { onDelete: 'cascade' }),
    fromStatus: varchar('from_status', { length: 12 }),
    toStatus: varchar('to_status', { length: 12 }).notNull(),
    staffId: uuid('staff_id').references(() => staffUsers.id),
    agencyUserId: uuid('agency_user_id').references(() => agencyUsers.id, { onDelete: 'set null' }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('storefront_status_history_idx').on(t.storefrontId, t.createdAt)],
);

// ---------------------------------------------------------------- corporate travel (7.7)

/** A company's departments. The approver, when set, decides the first approval level for its employees' trips. */
export const corporateDepartments = pgTable(
  'corporate_departments',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => agencies.id),
    name: varchar('name', { length: 80 }).notNull(),
    approverId: uuid('approver_id').references(() => agencyUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('corporate_departments_name_uq').on(t.companyId, sql`lower(${t.name})`)],
);

export const corporateCostCentres = pgTable(
  'corporate_cost_centres',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => agencies.id),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 80 }).notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('corporate_cost_centres_code_uq').on(t.companyId, sql`upper(${t.code})`)],
);

/** Travel policies: what employees may book, the highest cabin and hotel stars, price caps and booking lead time. */
export const corporatePolicies = pgTable(
  'corporate_policies',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => agencies.id),
    name: varchar('name', { length: 80 }).notNull(),
    description: text('description'),
    products: text('products').array().notNull(), // OfferingCode[]
    maxCabin: varchar('max_cabin', { length: 16 }),
    maxHotelStars: integer('max_hotel_stars'),
    /** Rupees per traveller (hotels per room-night), by product. */
    priceCaps: jsonb('price_caps').$type<Record<string, number>>().notNull().default({}),
    minLeadDays: integer('min_lead_days'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('corporate_policies_company_idx').on(t.companyId),
    check('corporate_policies_stars_chk', sql`${t.maxHotelStars} is null or ${t.maxHotelStars} between 1 and 5`),
    check('corporate_policies_lead_chk', sql`${t.minLeadDays} is null or ${t.minLeadDays} between 0 and 365`),
  ],
);

/** One row per company: purposes, what a booking must name, the default policy and the approval chain. */
export const corporateSettings = pgTable('corporate_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => agencies.id),
  purposes: text('purposes').array().notNull().default(sql`'{}'::text[]`),
  requirePurpose: boolean('require_purpose').notNull().default(true),
  requireCostCentre: boolean('require_cost_centre').notNull().default(false),
  defaultPolicyId: uuid('default_policy_id').references(() => corporatePolicies.id),
  /** [{level, approverIds}], level 1 first. */
  approvalLevels: jsonb('approval_levels').$type<{ level: number; approverIds: string[] }[]>().notNull().default([]),
  paymentTermsDays: integer('payment_terms_days').notNull().default(15),
  updatedAt: updatedAt(),
});

/**
 * Employees: the company's travellers. ID or passport numbers are encrypted at rest (AGENCY_DATA_KEY), with the last
 * four characters in clear for display.
 */
export const corporateEmployees = pgTable(
  'corporate_employees',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => agencies.id),
    employeeCode: varchar('employee_code', { length: 30 }),
    title: varchar('title', { length: 8 }).notNull(),
    firstName: varchar('first_name', { length: 40 }).notNull(),
    lastName: varchar('last_name', { length: 40 }).notNull(),
    gender: varchar('gender', { length: 6 }).notNull(),
    dateOfBirth: date('date_of_birth'),
    nationality: varchar('nationality', { length: 2 }).notNull(),
    email: varchar('email', { length: 254 }),
    phone: varchar('phone', { length: 20 }),
    departmentId: uuid('department_id').references(() => corporateDepartments.id, { onDelete: 'set null' }),
    costCentreId: uuid('cost_centre_id').references(() => corporateCostCentres.id, { onDelete: 'set null' }),
    policyId: uuid('policy_id').references(() => corporatePolicies.id),
    documentType: varchar('document_type', { length: 12 }),
    documentNumberEncrypted: text('document_number_encrypted'),
    documentNumberLast4: varchar('document_number_last4', { length: 4 }),
    documentCountry: varchar('document_country', { length: 2 }),
    documentExpiry: date('document_expiry'),
    active: boolean('active').notNull().default(true),
    lastTravelledAt: timestamp('last_travelled_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('corporate_employees_company_idx').on(t.companyId, t.lastName),
    uniqueIndex('corporate_employees_code_uq').on(t.companyId, t.employeeCode),
    check('corporate_employees_gender_chk', sql`${t.gender} in ('MALE','FEMALE')`),
  ],
);

/** A company booking: who travels, the cost centre and purpose, the policy check and where its approval stands. */
export const corporateTrips = pgTable(
  'corporate_trips',
  {
    bookingId: uuid('booking_id')
      .primaryKey()
      .references(() => bookings.id),
    companyId: uuid('company_id')
      .notNull()
      .references(() => agencies.id),
    employeeIds: uuid('employee_ids').array().notNull(),
    costCentreId: uuid('cost_centre_id').references(() => corporateCostCentres.id),
    purpose: varchar('purpose', { length: 120 }),
    policyId: uuid('policy_id').references(() => corporatePolicies.id),
    travelDate: date('travel_date'),
    violations: jsonb('violations').$type<{ code: string; message: string }[]>().notNull().default([]),
    status: varchar('status', { length: 14 }).notNull(), // TripApprovalStatus
    reason: text('reason'),
    /** The level waiting for a decision while PENDING. */
    currentLevel: integer('current_level'),
    bookedBy: uuid('booked_by').references(() => agencyUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('corporate_trips_company_idx').on(t.companyId, t.createdAt),
    index('corporate_trips_status_idx').on(t.companyId, t.status),
    check('corporate_trips_status_chk', sql`${t.status} in ('IN_POLICY','REASON_NEEDED','PENDING','APPROVED','DECLINED')`),
  ],
);

export const corporateTripDecisions = pgTable(
  'corporate_trip_decisions',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => corporateTrips.bookingId),
    level: integer('level').notNull(),
    approved: boolean('approved').notNull(),
    decidedBy: uuid('decided_by')
      .notNull()
      .references(() => agencyUsers.id),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('corporate_trip_decisions_idx').on(t.bookingId, t.createdAt)],
);

/** Monthly invoices: the month's issued company bookings less refunds, with the cost-centre breakdown. */
export const corporateInvoices = pgTable(
  'corporate_invoices',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => agencies.id),
    period: varchar('period', { length: 7 }).notNull(), // YYYY-MM
    number: varchar('number', { length: 30 }).notNull().unique(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    dueDate: date('due_date').notNull(),
    total: money('total').notNull(),
    lines: jsonb('lines').notNull(), // CorporateInvoiceLine[]
    createdBy: uuid('created_by').references(() => staffUsers.id),
  },
  (t) => [uniqueIndex('corporate_invoices_period_uq').on(t.companyId, t.period)],
);

// ---------------------------------------------------------------------------------------------- 7.8 analytics

/**
 * First-party funnel events. Anonymous: a random per-tab visit id, never a user, IP address or booking. Recorded only
 * when the visitor allows it (see docs/analytics.md) and pruned after ANALYTICS_RETENTION_DAYS.
 */
export const analyticsEvents = pgTable(
  'analytics_events',
  {
    id: id(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    visitId: varchar('visit_id', { length: 32 }).notNull(),
    channel: varchar('channel', { length: 8 }).notNull(), // WEB | B2B2C | B2B
    stage: varchar('stage', { length: 10 }).notNull(), // SEARCH | OFFER | CHECKOUT | PAYMENT | BOOKED
    product: varchar('product', { length: 20 }).notNull(),
    route: varchar('route', { length: 60 }),
    results: integer('results'),
    amount: money('amount'),
    agencyId: uuid('agency_id').references(() => agencies.id),
    storefrontId: uuid('storefront_id').references(() => agencyStorefronts.id),
    market: varchar('market', { length: 8 }),
    device: varchar('device', { length: 8 }), // MOBILE | DESKTOP
  },
  (t) => [
    index('analytics_events_time_idx').on(t.occurredAt),
    index('analytics_events_agency_idx').on(t.agencyId, t.occurredAt),
    check('analytics_events_channel_chk', sql`${t.channel} in ('WEB','B2B2C','B2B')`),
    check('analytics_events_stage_chk', sql`${t.stage} in ('SEARCH','OFFER','CHECKOUT','PAYMENT','BOOKED')`),
  ],
);

/** Reports saved by Operations staff or by an agency, optionally emailed as CSV on a schedule. */
export const savedReports = pgTable(
  'saved_reports',
  {
    id: id(),
    ownerKind: varchar('owner_kind', { length: 6 }).notNull(), // STAFF | AGENCY
    agencyId: uuid('agency_id').references(() => agencies.id),
    createdByStaff: uuid('created_by_staff').references(() => staffUsers.id),
    createdByAgencyUser: uuid('created_by_agency_user').references(() => agencyUsers.id),
    name: varchar('name', { length: 120 }).notNull(),
    kind: varchar('kind', { length: 30 }).notNull(),
    window: varchar('window', { length: 12 }).notNull(),
    filters: jsonb('filters').notNull().default({}),
    schedule: varchar('schedule', { length: 8 }).notNull().default('NONE'),
    recipients: text('recipients').array().notNull().default(sql`'{}'::text[]`),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastStatus: varchar('last_status', { length: 10 }),
    lastError: text('last_error'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('saved_reports_owner_idx').on(t.ownerKind, t.agencyId),
    index('saved_reports_due_idx').on(t.nextRunAt),
    check('saved_reports_owner_chk', sql`(${t.ownerKind} = 'STAFF' and ${t.agencyId} is null) or (${t.ownerKind} = 'AGENCY' and ${t.agencyId} is not null)`),
    check('saved_reports_schedule_chk', sql`${t.schedule} in ('NONE','DAILY','WEEKLY','MONTHLY')`),
  ],
);
