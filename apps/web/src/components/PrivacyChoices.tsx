/**
 * Privacy choices (7.8): turn anonymous usage measurement on or off on this device. When off, or when the browser sends
 * Global Privacy Control or Do Not Track, the site sends no visit id and the server records nothing. See docs/analytics.md.
 */
import { useEffect, useRef, useState } from 'react';
import { analyticsOptedOut, setAnalyticsOptOut } from '@yatrahyve/shared';
import { tt } from '../lib/i18n';

export function PrivacyChoices() {
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState(analyticsOptedOut);
  const ref = useRef<HTMLSpanElement>(null);
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { globalPrivacyControl?: boolean }) : null;
  const browserSignal = !!nav && (nav.globalPrivacyControl === true || nav.doNotTrack === '1');
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <span ref={ref} className="relative inline-block">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="text-brand-200 underline-offset-2 hover:text-white hover:underline">
        {tt('Privacy choices')}
      </button>
      {open && (
        <span role="dialog" aria-label={tt('Privacy choices')} className="absolute block bottom-full left-0 z-30 mb-2 w-72 rounded-xl bg-white p-4 text-left text-sm text-ink shadow-xl">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 accent-brand-700"
              checked={!off && !browserSignal}
              disabled={browserSignal}
              onChange={(e) => {
                setAnalyticsOptOut(!e.target.checked);
                setOff(!e.target.checked);
              }}
            />
            <span>
              <span className="font-semibold">{tt('Anonymous usage measurement')}</span>
              <span className="mt-1 block text-xs text-ink-soft">
                {browserSignal
                  ? tt('Your browser asks sites not to track you, so nothing is measured.')
                  : tt('Counts searches and bookings to improve the site, with a random id that ends when you close the tab. Never your name, contact details or bookings.')}
              </span>
            </span>
          </label>
        </span>
      )}
    </span>
  );
}
