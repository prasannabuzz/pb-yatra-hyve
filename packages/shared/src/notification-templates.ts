import { NOTIFICATION_EVENT_INFO, type NotificationChannel, type NotificationEvent } from './notifications';
import { EMAIL_FOOTERS } from './notification-templates-ne';

/**
 * Templates are plain text with {{variable}} placeholders. Staff can't write HTML: the email HTML is built
 * here from the text (paragraphs, line breaks, links), with every value escaped. That keeps templates safe
 * to edit in Operations and keeps all emails on one layout.
 */
export interface TemplateSeed {
  event: NotificationEvent;
  channel: NotificationChannel;
  subject?: string;
  body: string;
  enabled?: boolean;
}

const SIGN = '\n\n— YatraHyve';

export const DEFAULT_TEMPLATES: TemplateSeed[] = [
  {
    event: 'REGISTRATION',
    channel: 'EMAIL',
    subject: 'Welcome to YatraHyve, {{name}}',
    body: 'Namaste {{name}},\n\nYour YatraHyve account is ready. Sign in with {{email}} to see your bookings, save travellers and check out faster.\n\n{{webUrl}}' + SIGN,
  },
  {
    event: 'PASSWORD_RESET_CODE',
    channel: 'EMAIL',
    subject: '{{code}} is your YatraHyve password reset code',
    body: 'Your YatraHyve password reset code is\n\n{{code}}\n\nIt expires in {{minutes}} minutes. If you didn’t ask for this, you can ignore this email.' + SIGN,
  },
  { event: 'PASSWORD_RESET_CODE', channel: 'SMS', body: '{{code}} is your YatraHyve password reset code. It expires in {{minutes}} min.', enabled: false },
  {
    event: 'EMAIL_VERIFICATION_CODE',
    channel: 'EMAIL',
    subject: '{{code}} is your YatraHyve verification code',
    body: 'Namaste {{name}},\n\nEnter this code in YatraHyve to verify your email address:\n\n{{code}}\n\nIt expires in {{minutes}} minutes. If you didn’t create a YatraHyve account, you can ignore this email.' + SIGN,
  },
  { event: 'PHONE_VERIFICATION_CODE', channel: 'SMS', body: '{{code}} is your YatraHyve verification code. It expires in {{minutes}} min.' },
  {
    event: 'BOOKING_CONFIRMED',
    channel: 'EMAIL',
    subject: 'Seats held for {{reference}}: pay by {{payBy}}',
    body: 'Namaste {{name}},\n\nThe airline is holding your seats.\n\n{{itinerary}}\n\nBooking: {{reference}}\nTotal: {{total}}\nPay by: {{payBy}}\n\nIf payment isn’t completed by then, the airline releases the seats. Pay or check your booking here:\n{{manageUrl}}' + SIGN,
  },
  {
    event: 'PAYMENT_CONFIRMED',
    channel: 'EMAIL',
    subject: 'Payment received for {{reference}}',
    body: 'Namaste {{name}},\n\nWe’ve received your payment of {{total}} for booking {{reference}}. We’re issuing your ticket now and will email it to you shortly.\n\n{{itinerary}}\n\n{{manageUrl}}' + SIGN,
  },
  { event: 'PAYMENT_CONFIRMED', channel: 'SMS', body: 'YatraHyve: payment of {{total}} received for {{reference}}. Your e-ticket follows by email.', enabled: false },
  {
    event: 'TICKET_ISSUED',
    channel: 'EMAIL',
    subject: 'Your YatraHyve e-ticket — PNR {{pnr}} ({{reference}})',
    body: 'Namaste {{name}},\n\nYour ticket is issued.\n\nPNR: {{pnr}}\nBooking: {{reference}}\n\n{{itinerary}}\n\nYour e-ticket is attached. You can also download it any time from Manage booking:\n{{manageUrl}}' + SIGN,
  },
  { event: 'TICKET_ISSUED', channel: 'SMS', body: 'YatraHyve: ticket issued for {{reference}}, PNR {{pnr}}. {{manageUrl}}', enabled: false },
  {
    event: 'ESIM_DELIVERED',
    channel: 'EMAIL',
    subject: 'Your travel eSIM is ready ({{reference}})',
    body: 'Namaste {{name}},\n\nYour eSIM is ready to install.\n\n{{itinerary}}\n\nThe attached PDF has the QR code and the steps. Install it on Wi-Fi before you travel, and keep it: an eSIM can be installed only once. Turn it on for mobile data and roaming when you arrive.\n\nYou can also see the QR code any time in Manage booking:\n{{manageUrl}}' + SIGN,
  },
  { event: 'ESIM_DELIVERED', channel: 'SMS', body: 'YatraHyve: your eSIM for {{reference}} is ready. Install it from {{manageUrl}}', enabled: false },
  {
    event: 'ESIM_DELIVERY_DELAYED',
    channel: 'EMAIL',
    subject: 'Your eSIM for {{reference}} is delayed',
    body: 'Namaste {{name}},\n\nWe’re sorry: we couldn’t get your eSIM from our supplier yet.\n\n{{itinerary}}\n\nOur team is on it. If we can’t deliver it within {{refundHours}} hours, we’ll refund you in full. You don’t need to do anything; we’ll email you either way.\n\n{{manageUrl}}' + SIGN,
  },
  {
    event: 'HOTEL_CONFIRMED',
    channel: 'EMAIL',
    subject: 'Your hotel is confirmed ({{reference}})',
    body: 'Namaste {{name}},\n\nThe hotel has confirmed your stay.\n\n{{itinerary}}\n\nConfirmation: {{pnr}}\nBooking: {{reference}}\n\nYour hotel voucher is attached: show it, with a photo ID, at check-in. The cancellation terms are on the voucher and in Manage booking:\n{{manageUrl}}' + SIGN,
  },
  {
    event: 'TOUR_CONFIRMED',
    channel: 'EMAIL',
    subject: 'Your tour is confirmed ({{reference}})',
    body: 'Namaste {{name}},\n\nYour places are confirmed.\n\n{{itinerary}}\n\nConfirmation: {{pnr}}\nBooking: {{reference}}\n\nYour tour voucher is attached: show it at the meeting point. The meeting point, what is included and the cancellation terms are on the voucher and in Manage booking:\n{{manageUrl}}' + SIGN,
  },
  {
    event: 'POLICY_ISSUED',
    channel: 'EMAIL',
    subject: 'Your travel insurance policy ({{reference}})',
    body: 'Namaste {{name}},\n\nYour travel insurance policy has been issued.\n\n{{itinerary}}\n\nPolicy number: {{pnr}}\nBooking: {{reference}}\n\nYour policy schedule is attached: keep it with you while you travel, with the insurer’s emergency number. The covers, the free-look period and how to claim are on the schedule and in Manage booking:\n{{manageUrl}}' + SIGN,
  },
  {
    event: 'RENTAL_CONFIRMED',
    channel: 'EMAIL',
    subject: 'Your vehicle rental is confirmed ({{reference}})',
    body: 'Namaste {{name}},\n\nYour vehicle with driver is confirmed.\n\n{{itinerary}}\n\nConfirmation: {{pnr}}\nBooking: {{reference}}\n{{driver}}\n\nYour rental voucher is attached: show it to the driver at pickup. What is included and the cancellation terms are on the voucher and in Manage booking:\n{{manageUrl}}' + SIGN,
  },
  { event: 'RENTAL_CONFIRMED', channel: 'SMS', body: 'YatraHyve: your vehicle rental for {{reference}} is confirmed, ref {{pnr}}. {{manageUrl}}', enabled: false },
  {
    event: 'RENTAL_DRIVER_ASSIGNED',
    channel: 'EMAIL',
    subject: 'Your driver for {{reference}}',
    body: 'Namaste {{name}},\n\nYour driver has been assigned.\n\n{{itinerary}}\n\nDriver: {{driver}}\nConfirmation: {{pnr}}\n\nThe driver will meet you at the pickup address. Manage booking:\n{{manageUrl}}' + SIGN,
  },
  { event: 'RENTAL_DRIVER_ASSIGNED', channel: 'SMS', body: 'YatraHyve: driver for {{reference}}: {{driver}}. {{manageUrl}}' },
  { event: 'POLICY_ISSUED', channel: 'SMS', body: 'YatraHyve: your travel insurance for {{reference}} is issued, policy {{pnr}}. {{manageUrl}}', enabled: false },
  { event: 'TOUR_CONFIRMED', channel: 'SMS', body: 'YatraHyve: your tour for {{reference}} is confirmed, ref {{pnr}}. {{manageUrl}}', enabled: false },
  { event: 'HOTEL_CONFIRMED', channel: 'SMS', body: 'YatraHyve: your hotel for {{reference}} is confirmed, ref {{pnr}}. {{manageUrl}}', enabled: false },
  {
    event: 'BOOKING_CANCELLED',
    channel: 'EMAIL',
    subject: 'Booking {{reference}} is cancelled',
    body: 'Namaste {{name}},\n\nYour booking {{reference}} has been cancelled.\n\n{{itinerary}}\n\nIf a refund is due, we’ll email you as soon as it’s approved.\n\n{{manageUrl}}' + SIGN,
  },
  {
    event: 'REFUND_UPDATE',
    channel: 'EMAIL',
    subject: 'Refund {{refundStatus}} for {{reference}}',
    body: 'Namaste {{name}},\n\nYour refund of {{refundAmount}} for booking {{reference}} has been {{refundStatus}}.\n\n{{refundDetail}}\n\n{{manageUrl}}' + SIGN,
  },
  {
    event: 'SUPPORT_TICKET_RECEIVED',
    channel: 'EMAIL',
    subject: 'We’ve got your request {{ticketReference}}: {{subject}}',
    body: 'Namaste {{name}},\n\nThanks for getting in touch. Your request {{ticketReference}} is with our support team and we’ll reply by email. We usually answer within one working day.\n\nYou can read and reply to it here:\n{{ticketUrl}}' + SIGN,
  },
  {
    event: 'SUPPORT_TICKET_REPLY',
    channel: 'EMAIL',
    subject: 'Re: {{subject}} [{{ticketReference}}]',
    body: 'Namaste {{name}},\n\nOur support team replied to your request {{ticketReference}}:\n\n{{message}}\n\nReply here:\n{{ticketUrl}}' + SIGN,
  },
  {
    event: 'TRAVEL_REMINDER',
    channel: 'EMAIL',
    subject: 'See you tomorrow: {{reference}}',
    body: 'Namaste {{name}},\n\nA reminder that you fly soon.\n\n{{itinerary}}\n\nPNR: {{pnr}}\nFirst departure: {{departure}}\n\nPlease be at the airport at least an hour before departure with a photo ID. Your e-ticket is in Manage booking:\n{{manageUrl}}' + SIGN,
  },
  { event: 'TRAVEL_REMINDER', channel: 'SMS', body: 'YatraHyve: you fly {{departure}}, PNR {{pnr}}. Arrive 1 hour early with photo ID.', enabled: false },
  {
    event: 'AGENCY_APPLICATION_RECEIVED',
    channel: 'EMAIL',
    subject: 'We’ve received the application for {{agencyName}}',
    body: 'Namaste,\n\nThank you. We’ve received the YatraHyve Business application for {{agencyName}} ({{agencyCode}}) and will review your documents, usually within two working days.\n\nYou can follow it, or answer any questions we ask, here:\n{{portalUrl}}' + SIGN,
  },
  {
    event: 'AGENCY_CHANGES_REQUESTED',
    channel: 'EMAIL',
    subject: 'Your YatraHyve Business application needs a change',
    body: 'Namaste,\n\nWe’ve looked at the application for {{agencyName}} ({{agencyCode}}) and need something from you before we can approve it:\n\n{{reason}}\n\nSign in, make the change and send the application again:\n{{portalUrl}}' + SIGN,
  },
  {
    event: 'AGENCY_APPROVED',
    channel: 'EMAIL',
    subject: '{{agencyName}} is approved on YatraHyve Business',
    body: 'Namaste,\n\n{{agencyName}} ({{agencyCode}}) is approved. Your team can now sign in to YatraHyve Business:\n{{portalUrl}}\n\nTo pay for bookings from your wallet, transfer funds to our account and record the deposit in the portal.' + SIGN,
  },
  {
    event: 'AGENCY_REJECTED',
    channel: 'EMAIL',
    subject: 'Your YatraHyve Business application',
    body: 'Namaste,\n\nWe couldn’t approve {{agencyName}} ({{agencyCode}}) for YatraHyve Business.\n\nReason: {{reason}}\n\nIf you can fix this, sign in, update the application and send it again:\n{{portalUrl}}' + SIGN,
  },
  {
    event: 'AGENCY_SUSPENDED',
    channel: 'EMAIL',
    subject: '{{agencyName}} is suspended on YatraHyve Business',
    body: 'Namaste,\n\nWe’ve suspended {{agencyName}} ({{agencyCode}}) on YatraHyve Business, so your team can’t make bookings for now.\n\nReason: {{reason}}\n\nReply to this email to sort it out with us.' + SIGN,
  },
  {
    event: 'AGENCY_DEACTIVATED',
    channel: 'EMAIL',
    subject: 'Your YatraHyve Business account is closed',
    body: 'Namaste,\n\nThe YatraHyve Business account for {{agencyName}} ({{agencyCode}}) is now closed.\n\nReason: {{reason}}\n\nReply to this email if you think this is a mistake.' + SIGN,
  },
  {
    event: 'AGENCY_PASSWORD_RESET_CODE',
    channel: 'EMAIL',
    subject: 'Your YatraHyve Business password reset code',
    body: 'Namaste,\n\nYour code to reset your YatraHyve Business password is {{code}}. It expires in {{minutes}} minutes.\n\nIf you didn’t ask for this, you can ignore this email; your password hasn’t changed.' + SIGN,
  },
  {
    event: 'WALLET_TRANSACTION',
    channel: 'EMAIL',
    subject: '{{what}}: {{amount}} ({{agencyCode}})',
    body: 'Namaste,\n\n{{what}} on the {{agencyName}} wallet.\n\nAmount: {{amount}}\nBalance now: {{balance}}\nReference: {{reference}}\n{{note}}\n\nThe full statement is in YatraHyve Business.' + SIGN,
  },
  {
    event: 'WALLET_ALERT',
    channel: 'EMAIL',
    subject: 'Wallet alert: {{alert}} ({{agencyCode}})',
    body: 'Namaste,\n\n{{alert}} on the {{agencyName}} wallet.\n\nAvailable to spend: {{available}}\nBalance: {{balance}}\nCredit limit: {{creditLimit}}\nCredit in use: {{outstanding}}\n\nTop up or repay in YatraHyve Business: {{portalUrl}}\n\nYou can change these alerts on the Wallet page.' + SIGN,
  },
  {
    event: 'MARKETING_CAMPAIGN',
    channel: 'EMAIL',
    subject: '{{subject}}',
    body: 'Namaste {{name}},\n\n{{content}}' + SIGN + '\n\nYou’re getting this because you agreed to offers and news from YatraHyve. Unsubscribe: {{unsubscribeUrl}}',
  },
  {
    event: 'TRIP_APPROVAL_REQUESTED',
    channel: 'EMAIL',
    subject: 'Approval needed: {{reference}} for {{travellers}}',
    body: 'Namaste,\n\nA {{product}} booking for {{travellers}} ({{amount}}) is outside the {{companyName}} travel policy and needs your approval (level {{level}}).\n\nOutside the policy: {{violations}}\nReason given: {{reason}}\n\nThe booking can’t be paid until it is approved, and a held fare may expire, so please decide soon:\n{{portalUrl}}' + SIGN,
  },
  {
    event: 'TRIP_APPROVED',
    channel: 'EMAIL',
    subject: 'Approved: {{reference}} for {{travellers}}',
    body: 'Namaste,\n\nThe booking {{reference}} for {{travellers}} is approved. You can pay for it now.\n\nNote: {{note}}\n\n{{portalUrl}}' + SIGN,
  },
  {
    event: 'TRIP_DECLINED',
    channel: 'EMAIL',
    subject: 'Declined: {{reference}} for {{travellers}}',
    body: 'Namaste,\n\nThe booking {{reference}} for {{travellers}} was declined, and the unpaid booking is cancelled.\n\nNote: {{note}}\n\n{{portalUrl}}' + SIGN,
  },
  {
    event: 'SCHEDULED_REPORT',
    channel: 'EMAIL',
    subject: '{{reportName}}: {{period}}',
    body: 'Namaste,\n\nYour saved report {{reportName}} for {{period}} is attached as a CSV ({{rows}} rows).\n\nChange it or stop the emails here:\n{{appUrl}}' + SIGN,
  },
  {
    event: 'CORPORATE_INVOICE_ISSUED',
    channel: 'EMAIL',
    subject: 'Invoice {{number}} for {{period}}',
    body: 'Namaste,\n\nThe {{companyName}} invoice {{number}} for {{period}} is ready: {{total}}, due by {{dueDate}}.\n\nSee it with the cost-centre breakdown, and download the PDF or CSV, in YatraHyve Business:\n{{portalUrl}}' + SIGN,
  },
];

const VAR = /\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g;

/** Variables used by a template string. */
export const usedVariables = (text: string) => [...text.matchAll(VAR)].map((m) => m[1]);

/** What's wrong with a template, in plain words, or null when it's fine. */
export function templateProblem(event: NotificationEvent, channel: NotificationChannel, subject: string | null, body: string): string | null {
  const allowed = Object.keys(NOTIFICATION_EVENT_INFO[event].variables);
  const unknown = [...new Set(usedVariables(`${subject ?? ''}\n${body}`))].filter((v) => !allowed.includes(v));
  if (unknown.length) return `Unknown variable${unknown.length > 1 ? 's' : ''}: ${unknown.map((v) => `{{${v}}}`).join(', ')}. Available: ${allowed.map((v) => `{{${v}}}`).join(', ')}`;
  if (/\{\{|\}\}/.test(`${subject ?? ''}${body}`.replace(VAR, ''))) return 'A placeholder is not closed: use {{name}}';
  if (channel === 'EMAIL' && !subject?.trim()) return 'Emails need a subject';
  // Marketing email must always offer a way out (4.5).
  if (NOTIFICATION_EVENT_INFO[event].marketing && !usedVariables(body).includes('unsubscribeUrl')) return 'Marketing emails must include {{unsubscribeUrl}}';
  return null;
}

/** Fill placeholders. Missing values render as empty. */
export const fill = (text: string, vars: Record<string, unknown>) => text.replace(VAR, (_, k: string) => (vars[k] == null ? '' : String(vars[k])));

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const linkify = (escaped: string) => escaped.replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#0f6b5c">${u}</a>`);

/** Email HTML from the filled text: escaped, paragraphs on blank lines, links clickable, one layout. */
/**
 * 7.6: a message for an agency storefront's customer carries the agency's brand: its name in the header and wherever
 * the text says YatraHyve, its colour, and a footer naming YatraHyve as the booking platform.
 */
export interface EmailBrand {
  name: string;
  color: string;
  /** Contact line: email and phone. */
  contact: string;
}

const PLATFORM_LINE = {
  en: (name: string) => `${name} sells travel through YatraHyve, the booking platform that issues your tickets, takes your payment and handles refunds.`,
  ne: (name: string) => `${name} ले YatraHyve बुकिङ प्लेटफर्ममार्फत यात्रा बेच्छ। टिकट, भुक्तानी र फिर्ता YatraHyve ले सम्हाल्छ।`,
};

export function emailHtml(text: string, subject: string, footer: string = EMAIL_FOOTERS.en.account, lang = 'en', brand?: EmailBrand) {
  const paras = text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${linkify(esc(p)).replace(/\n/g, '<br/>')}</p>`)
    .join('');
  const colour = brand && /^#[0-9a-fA-F]{6}$/.test(brand.color) ? brand.color : '#0f6b5c';
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><title>${esc(subject)}</title></head><body style="margin:0;background:#f4f6f5;font-family:Arial,Helvetica,sans-serif;color:#1d2b28"><div style="max-width:560px;margin:0 auto;padding:24px"><div style="font-size:20px;font-weight:700;color:${colour};margin-bottom:16px">${esc(brand?.name ?? 'YatraHyve')}</div><div style="background:#ffffff;border-radius:12px;padding:24px;font-size:15px;line-height:1.55">${paras}</div><div style="font-size:12px;color:#6b7a76;margin-top:16px">${esc(footer)}</div></div></body></html>`;
}

/** The brand's name in place of YatraHyve's in a message's own text (links and references are left alone). */
const rebrand = (s: string, brand: EmailBrand) => s.replace(/\bYatraHyve\b(?![.\w/-]*\.(?:com|np|net|org)\b)/g, brand.name);

/** Render a template. `locale` picks the email footer's language (7.1); the template itself is already in it. */
export function render(t: { channel: string; subject: string | null; body: string; event?: string }, vars: Record<string, unknown>, locale = 'en', brand?: EmailBrand) {
  let subject = t.subject ? fill(t.subject, vars).replace(/\s+/g, ' ').trim().slice(0, 200) : null;
  let text = fill(t.body, vars).replace(/\n{3,}/g, '\n\n').trim();
  const marketing = !!NOTIFICATION_EVENT_INFO[t.event as NotificationEvent]?.marketing;
  const footers = locale === 'ne' ? EMAIL_FOOTERS.ne : EMAIL_FOOTERS.en;
  const lang = locale === 'ne' ? 'ne' : 'en';
  if (brand) {
    subject = subject ? rebrand(subject, brand).slice(0, 200) : null;
    text = rebrand(text, brand);
    // A text message stays short: the platform is named once, in a few words.
    if (t.channel !== 'EMAIL') text = `${text}\n(${lang === 'ne' ? 'YatraHyve मार्फत' : 'via YatraHyve'})`;
  }
  const footer = brand ? `${brand.name} · ${brand.contact}\n${PLATFORM_LINE[lang](brand.name)}` : marketing ? footers.marketing : footers.account;
  return { subject, text, html: t.channel === 'EMAIL' ? emailHtml(text, subject ?? '', footer, lang, brand) : null };
}
