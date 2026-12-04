/**
 * Marketing consent and email campaigns (4.5).
 *
 * Customers opt in at registration or in their account; every change is logged. A campaign is a CMS entry
 * (type `campaign`) that goes through review; publishing an approved campaign sends it, once, to customers who
 * have consented and aren't on the suppression list, in batches through the notification outbox.
 */

/** The consent wording shown at registration and in the account. Bump the version when the words change. */
export const MARKETING_CONSENT_WORDING = {
  version: '2026-12',
  text: 'Email me YatraHyve offers, travel ideas and news. I can unsubscribe at any time.',
} as const;

export const CONSENT_SOURCES = ['REGISTRATION', 'ACCOUNT', 'UNSUBSCRIBE_PAGE', 'ONE_CLICK', 'STAFF'] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];
export const CONSENT_SOURCE_LABELS: Record<ConsentSource, string> = {
  REGISTRATION: 'At registration',
  ACCOUNT: 'In their account',
  UNSUBSCRIBE_PAGE: 'Unsubscribe link',
  ONE_CLICK: 'One-click unsubscribe (email app)',
  STAFF: 'By staff',
};

export const SUPPRESSION_REASONS = ['UNSUBSCRIBED', 'MANUAL', 'BOUNCED', 'COMPLAINT'] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];
export const SUPPRESSION_REASON_LABELS: Record<SuppressionReason, string> = {
  UNSUBSCRIBED: 'Unsubscribed',
  MANUAL: 'Added by staff',
  BOUNCED: 'Address bounced',
  COMPLAINT: 'Marked as spam',
};

/** Who a campaign goes to, always among customers who consented and aren't suppressed. */
export const CAMPAIGN_AUDIENCES = ['ALL', 'BOOKED', 'NOT_BOOKED'] as const;
export type CampaignAudience = (typeof CAMPAIGN_AUDIENCES)[number];
export const CAMPAIGN_AUDIENCE_LABELS: Record<CampaignAudience, string> = {
  ALL: 'Everyone who agreed to marketing emails',
  BOOKED: '…who have a confirmed booking',
  NOT_BOOKED: '…who have never booked',
};

/** CMS entry data for a campaign. Plain text: emails use the same escaped layout as every other email. */
export interface CampaignData {
  subject: string;
  /** Plain text; blank lines start paragraphs; links are made clickable. */
  body: string;
  ctaLabel?: string;
  ctaUrl?: string;
  audience: CampaignAudience;
}

export const CAMPAIGN_STATUSES = ['PREPARING', 'SENDING', 'DONE', 'CANCELLED'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/** A campaign's send, for the CMS. Counts come from the outbox, so they move as messages are delivered. */
export interface CampaignSendView {
  id: string;
  entryId: string;
  status: CampaignStatus;
  audience: CampaignAudience;
  recipients: number | null;
  /** Handed to the outbox and waiting or retrying. */
  pending: number;
  sent: number;
  failed: number;
  /** Not sent: unsubscribed meanwhile, suppressed, email switched off or not configured. */
  skipped: number;
  /** Customers who unsubscribed through this campaign's link. */
  unsubscribed: number;
  startedAt: string | null;
  finishedAt: string | null;
  cancelledAt: string | null;
  createdByName: string | null;
}

export interface MarketingPreferences {
  marketingConsent: boolean;
  consentedAt: string | null;
  wording: string;
}
