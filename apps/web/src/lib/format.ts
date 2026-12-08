
import { dateLocale } from './i18n';export const npr = (n: number) => `NPR ${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** A fare in its own currency. Domestic flights quote foreign nationals in USD. */
export const money = (n: number, currency = 'NPR') =>
  currency === 'NPR' ? npr(n) : `${currency} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function fmtDate(d: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return new Date(`${d}T00:00:00`).toLocaleDateString(dateLocale(), opts);
}

export function fmtDuration(min: number | null) {
  if (!min) return null;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m ? `${m}m` : ''}`.trim() : `${m}m`;
}

/** Today's date in Nepal (UTC+5:45). */
/** Departure date of a booking's first leg, any product. */
export const bookingDepartureDate = (b: { segments: { departureDate: string }[]; bus?: { departureDate: string } | null }) => b.bus?.departureDate ?? b.segments[0]?.departureDate ?? '';

export const nepalToday = () => new Date(Date.now() + 5.75 * 3600_000).toISOString().slice(0, 10);

export const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export function newIdempotencyKey() {
  return crypto.randomUUID();
}
