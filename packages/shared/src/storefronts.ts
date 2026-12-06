/**
 * White-label storefronts (7.6): an approved agency's own consumer site on the YatraHyve consumer app, at a
 * subdomain or its own domain, with its brand, contact details, the products it sells and a few pages of its own.
 * Bookings made there are on the B2B2C channel: priced at the agency's B2B price plus its own markup, paid to
 * YatraHyve through its gateways, with the agency's markup and commission credited to its wallet when issued.
 */
import type { OfferingCode } from './products';

/** A booking's channel: the consumer site, the agency portal or API, or an agency's storefront. */
export const BOOKING_CHANNELS = ['B2C', 'B2B', 'B2B2C'] as const;
export type BookingChannel = (typeof BOOKING_CHANNELS)[number];

export const STOREFRONT_STATUSES = ['DRAFT', 'SUBMITTED', 'ACTIVE', 'REJECTED', 'SUSPENDED'] as const;
export type StorefrontStatus = (typeof STOREFRONT_STATUSES)[number];

export const STOREFRONT_STATUS_LABEL: Record<StorefrontStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Waiting for review',
  ACTIVE: 'Live',
  REJECTED: 'Changes needed',
  SUSPENDED: 'Taken down',
};

/** Pages an agency can add to its storefront. */
export const STOREFRONT_PAGE_SLUGS = ['about', 'contact', 'terms', 'privacy', 'faq'] as const;
export type StorefrontPageSlug = (typeof STOREFRONT_PAGE_SLUGS)[number];
export const STOREFRONT_PAGE_LABEL: Record<StorefrontPageSlug, string> = {
  about: 'About us',
  contact: 'Contact',
  terms: 'Terms',
  privacy: 'Privacy',
  faq: 'Questions',
};

export const STOREFRONT_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const STOREFRONT_LOGO_MAX_BYTES = 300 * 1024;
/** `a-z`, digits and inner hyphens, 3–40 characters. */
export const SUBDOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
/** Subdomains nobody can take. */
export const RESERVED_SUBDOMAINS = ['www', 'api', 'admin', 'ops', 'cms', 'business', 'app', 'mail', 'static', 'cdn', 'help', 'support', 'yatrahyve', 'shop', 'shops', 'status'] as const;
export const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/;

export interface StorefrontBrand {
  displayName: string;
  tagline: string | null;
  primaryColor: string;
  accentColor: string;
  /** Path to the logo (served by the API), with a version so it can be cached; null without one. */
  logoUrl: string | null;
}

export interface StorefrontContact {
  email: string;
  phone: string;
  address: string | null;
}

export interface StorefrontPageView {
  slug: StorefrontPageSlug;
  title: string;
  body: string;
  published: boolean;
  updatedAt: string;
}

/** What the agency and Operations see. */
export interface StorefrontView {
  id: string;
  agency: { id: string; code: string; name: string; status: string };
  status: StorefrontStatus;
  subdomain: string;
  /** The full address at the subdomain, e.g. https://everest.shops.yatrahyve.com */
  subdomainUrl: string;
  customDomain: string | null;
  /** The DNS TXT record proving the agency controls its domain: `_yatrahyve.<domain>` = token. */
  domainVerification: { recordName: string; recordValue: string; verifiedAt: string | null } | null;
  brand: StorefrontBrand;
  contact: StorefrontContact;
  products: OfferingCode[];
  pages: StorefrontPageView[];
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  /** Operations' note when it asked for changes or took the storefront down. */
  reviewNote: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface StorefrontInput {
  subdomain: string;
  customDomain?: string | null;
  displayName: string;
  tagline?: string | null;
  primaryColor: string;
  accentColor: string;
  contactEmail: string;
  contactPhone: string;
  address?: string | null;
  products: OfferingCode[];
  version?: number;
}

export interface StorefrontPageInput {
  title: string;
  body: string;
  published: boolean;
}

/** The consumer site's view of the storefront it is serving (null on YatraHyve's own site). */
export interface PublicStorefront {
  id: string;
  brand: StorefrontBrand;
  contact: StorefrontContact;
  products: OfferingCode[];
  pages: { slug: StorefrontPageSlug; title: string }[];
  /** The agency's legal name and licence, shown in the footer. */
  operator: { legalName: string; licenceNumber: string | null; panVatNumber: string | null };
}

export interface StorefrontListItem {
  id: string;
  agency: { id: string; code: string; name: string };
  displayName: string;
  status: StorefrontStatus;
  subdomain: string;
  customDomain: string | null;
  domainVerified: boolean;
  submittedAt: string | null;
  updatedAt: string;
}

/** A storefront booking, for the agency and Operations. */
export interface StorefrontBookingRow {
  id: string;
  reference: string;
  productType: string;
  status: string;
  createdAt: string;
  contactName: string;
  /** What the customer paid. */
  totalAmount: number;
  agencyMarkup: number;
  commission: number;
  /** Markup + commission, credited to the wallet when the booking is issued. */
  earnings: number;
  /** Whether the earnings have been credited (and not taken back). */
  credited: boolean;
}

export interface StorefrontSales {
  from: string;
  to: string;
  bookings: number;
  issued: number;
  cancelled: number;
  /** What customers paid for issued bookings. */
  sales: number;
  earnings: number;
  rows: StorefrontBookingRow[];
}
