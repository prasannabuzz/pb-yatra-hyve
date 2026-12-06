import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { FlaskConical, Globe2, Info, Search, Smartphone } from 'lucide-react';
import type { Airport, EsimDestination } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { AirportPicker } from './SearchForm';
import { Button } from './ui';

import { tt, tx } from '../lib/i18n';
let destinationsOnce: Promise<EsimDestination[]> | null = null;
/** eSIM destinations, fetched once per page load. */
export function useEsimDestinations() {
  const [destinations, setDestinations] = useState<EsimDestination[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    destinationsOnce ??= api.esimDestinations().then((r) => r.destinations);
    destinationsOnce.then(setDestinations).catch((e) => {
      destinationsOnce = null;
      setError(e.message);
    });
  }, []);
  return { destinations, error };
}

/** True when the consumer site sells eSIMs now (6.2): built, a supplier open, not switched off. */
export function useEsimAvailability() {
  const { meta } = useApp();
  const o = meta?.products?.find((p) => p.code === 'ESIM');
  return { available: !!o?.available };
}

export function EsimTestNote({ className }: { className?: string }) {
  return (
    <p className={cx('flex items-start gap-2 rounded-2xl bg-marigold-50 px-4 py-3 text-sm text-marigold-700 ring-1 ring-marigold-200', className)} role="note">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        {tx('{0} These eSIMs come from a test supplier while we connect a real one. Booking works end to end, but the QR codes can’t be installed on a phone.', <b>{tt('Test inventory.')}</b>)}
      </span>
    </p>
  );
}

const KIND_LABEL = { LOCAL: tt('Country'), REGIONAL: tt('Region'), GLOBAL: tt('Worldwide') } as const;

export function EsimSearchForm({ initial, compact = false }: { initial?: string | null; compact?: boolean }) {
  const navigate = useNavigate();
  const { destinations, error: loadError } = useEsimDestinations();
  const [destination, setDestination] = useState(initial ?? '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (initial) setDestination(initial);
  }, [initial]);
  // The picker takes airport-shaped options: code, name, and a sub-line.
  const places: Airport[] = destinations.map((d) => ({ code: d.code, name: d.name, city: d.countries.length > 1 ? tt('{0} · {1} countries', KIND_LABEL[d.kind], d.countries.length) : KIND_LABEL[d.kind], country: d.kind === 'LOCAL' ? d.code : '' }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!destination) return setError(tt('Choose the country or region you’re travelling to.'));
    setError(null);
    navigate(`/esim?${new URLSearchParams({ destination })}`);
  };

  return (
    <form onSubmit={submit} noValidate aria-label={tt('Search travel eSIMs')} className={cx('rounded-[28px] bg-white', compact ? 'p-3 sm:p-4' : 'p-4 shadow-[var(--shadow-float)] ring-1 ring-black/5 sm:p-6')}>
      <div className={cx('grid gap-2.5', compact ? 'sm:grid-cols-[1fr_auto]' : '')}>
        <AirportPicker kind="city" label={tt('Where are you travelling?')} icon={<Globe2 className="h-3.5 w-3.5" />} value={destination} onChange={(c) => (setDestination(c), setError(null))} airports={places} invalid={!!error} placeholder={tt('Country or region')} />
        {compact && (
          <Button type="submit" variant="accent" className="h-auto min-h-14 px-6">
            <Search className="h-4 w-4" /> {tt('Show plans')}
          </Button>
        )}
      </div>
      {(error || loadError) && (
        <p className="mt-3 text-sm font-semibold text-rhodo-600" role="alert">
          {error ?? loadError}
        </p>
      )}
      {!compact && (
        <div className="mt-4 flex flex-col-reverse items-stretch justify-between gap-3 sm:mt-5 sm:flex-row sm:items-center">
          <p className="flex items-center justify-center gap-1.5 text-xs text-ink-faint sm:justify-start">
            <Smartphone className="h-3.5 w-3.5" /> {tt('Data on arrival · Install by QR code before you fly')}
            <Info className="ml-1 h-3.5 w-3.5" aria-hidden /> {tt('Needs an eSIM-ready, unlocked phone')}
          </p>
          <Button type="submit" variant="accent" size="lg" className="sm:min-w-56">
            <Search className="h-5 w-5" /> {tt('Find eSIM plans')}
          </Button>
        </div>
      )}
    </form>
  );
}
