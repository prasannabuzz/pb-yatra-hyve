/** Domestic flights for an agency's customer: search, choose, passengers, review, then hold and pay. */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Clock, Luggage, Plane, RefreshCcw } from 'lucide-react';
import type { Airport, B2bMoney, PricedOffer, SearchResponse } from '@yatrahyve/shared';
import { AirlineMonogram, npr } from '@yatrahyve/ui';
import { ApiError, day, get, idempotencyKey, message, nepalToday, post, postOnce } from '../../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Select, Tag, cx } from '../../ui';
import { MoneyBreakdown, Section, Steps, emptyContact, issueMap, type Contact } from './parts';
import { CustomerSection, TravellerFill, customerFields, noCustomer, type CustomerChoice, CustomerTitle } from './CustomerPicker';

import { tt, tx } from '../../i18n';
type Pax = { paxType: 'ADULT' | 'CHILD'; title: string; firstName: string; lastName: string; gender: 'MALE' | 'FEMALE'; nationality: string; dateOfBirth: string };
const TITLES = { ADULT: ['Mr', 'Mrs', 'Ms', 'Miss'], CHILD: ['Mstr', 'Miss'] } as const;
const STEPS = ['Search', 'Choose a flight', 'Passengers', 'Review and pay'];

interface Query {
  origin: string;
  destination: string;
  departureDate: string;
  returnDate: string;
  tripType: 'ONE_WAY' | 'ROUND_TRIP';
  adults: number;
  children: number;
  /** Fares differ for Nepali, Indian and other passengers; everyone on one booking shares it. */
  nationality: string;
}

const moneyOf = (o: PricedOffer): B2bMoney => ({
  total: o.totalAmount,
  commission: o.agencyCommission ?? 0,
  net: Math.round((o.totalAmount - (o.agencyCommission ?? 0)) * 100) / 100,
  currency: o.currency,
  agencyMarkup: o.agencyMarkup ?? 0,
  customerPrice: o.customerPrice ?? o.totalAmount,
});
const mins = (m: number | null) => (m == null ? '' : `${Math.floor(m / 60) ? `${Math.floor(m / 60)}h ` : ''}${m % 60}m`);

function OfferCard({ o, selected, onSelect }: { o: PricedOffer; selected: boolean; onSelect: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={cx('flex w-full flex-col gap-3 rounded-xl border bg-white p-4 text-left transition sm:flex-row sm:items-center', selected ? 'border-brand-600 ring-2 ring-brand-200' : 'border-line hover:border-brand-300')}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <AirlineMonogram code={o.airlineCode} />
          <div className="min-w-0">
            <p className="font-bold text-ink">
              {o.departureTime ?? '—'} <ArrowRight className="inline h-3.5 w-3.5 text-ink-faint" aria-label="to" /> {o.arrivalTime ?? '—'}
              {o.durationMinutes != null && <span className="ml-2 text-xs font-normal text-ink-faint">{mins(o.durationMinutes)}</span>}
            </p>
            <p className="truncate text-xs text-ink-soft">
              {o.airlineName} · {o.flightNumber}
              {o.fareClass ? tt(' · Class {0}', o.fareClass) : ''}
            </p>
            <p className="mt-1 flex flex-wrap gap-1.5">
              {o.refundable === false ? <Tag tone="warning">{tt('Non-refundable')}</Tag> : o.refundable ? <Tag tone="success">{tt('Refundable')}</Tag> : null}
              {o.baggage && (
                <Tag>
                  <Luggage className="mr-1 h-3 w-3" aria-hidden /> {o.baggage}
                </Tag>
              )}
              {o.seatsAvailable != null && o.seatsAvailable <= 5 && <Tag tone="danger">{tx('{0} left', o.seatsAvailable)}</Tag>}
            </p>
          </div>
        </div>
        <MoneyBreakdown money={moneyOf(o)} compact />
      </button>
    </li>
  );
}

function blankPax(paxType: Pax['paxType'], nationality: string): Pax {
  return { paxType, title: paxType === 'ADULT' ? 'Mr' : 'Mstr', firstName: '', lastName: '', gender: 'MALE', nationality, dateOfBirth: '' };
}

export function FlightBooking() {
  const nav = useNavigate();
  const [airports, setAirports] = useState<Airport[] | null>(null);
  const [q, setQ] = useState<Query>({ origin: 'KTM', destination: 'PKR', departureDate: nepalToday(), returnDate: '', tripType: 'ONE_WAY', adults: 1, children: 0, nationality: 'NP' });
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [out, setOut] = useState<PricedOffer | null>(null);
  const [back, setBack] = useState<PricedOffer | null>(null);
  const [pax, setPax] = useState<Pax[]>([]);
  const [contact, setContact] = useState<Contact>(emptyContact);
  const [cust, setCust] = useState<CustomerChoice>(noCustomer);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [quote, setQuote] = useState<B2bMoney | null>(null);
  const [key, setKey] = useState(idempotencyKey);

  useEffect(() => {
    get<{ airports: Airport[] }>('/airports')
      .then((r) => setAirports(r.airports))
      .catch((e) => setErr(message(e)));
  }, []);

  const search = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setErr(null);
    setOut(null);
    setBack(null);
    try {
      const r = await post<SearchResponse>('/flights/search', { ...q, returnDate: q.tripType === 'ROUND_TRIP' ? q.returnDate : null });
      setResult(r);
      setPax([...Array.from({ length: q.adults }, () => blankPax('ADULT', q.nationality)), ...Array.from({ length: q.children }, () => blankPax('CHILD', q.nationality))]);
      setStep(1);
    } catch (x) {
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };

  const toReview = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ quote: B2bMoney }>('/flights/quote', { outboundOfferId: out!.offerId, inboundOfferId: back?.offerId ?? null });
      setQuote(r.quote);
      setStep(3);
    } catch (x) {
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };

  const book = async () => {
    setBusy(true);
    setErr(null);
    setIssues({});
    try {
      const r = await postOnce<{ booking: { reference: string }; reservationError: { message: string } | null }>(
        '/flights/bookings',
        {
          outboundOfferId: out!.offerId,
          inboundOfferId: back?.offerId ?? null,
          passengers: pax.map((p) => ({ ...p, dateOfBirth: p.dateOfBirth || null })),
          contact,
          ...customerFields(cust),
        },
        key,
      );
      nav(`/bookings/${r.booking.reference}`, { state: { justBooked: true, reservationError: r.reservationError?.message ?? null } });
    } catch (x) {
      if (x instanceof ApiError && x.code === 'VALIDATION_ERROR') {
        setIssues(issueMap(x.details));
        setStep(2);
      }
      if (x instanceof ApiError && x.code === 'OFFER_EXPIRED') setStep(0);
      setKey(idempotencyKey());
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };

  const ready = !!out && (q.tripType === 'ONE_WAY' || !!back);
  const opt = (a: Airport) => (
    <option key={a.code} value={a.code}>
      {a.city ?? a.name} ({a.code})
    </option>
  );
  const sorted = useMemo(() => [...(airports ?? [])].sort((a, b) => (a.city ?? a.name).localeCompare(b.city ?? b.name)), [airports]);

  return (
    <div className="space-y-5">
      <Steps steps={STEPS} current={step} />
      <ErrorNote msg={err} />

      {step === 0 && (
        <Section title={tt('Search domestic flights')}>
          {!airports ? (
            <Loading rows={2} />
          ) : (
            <form onSubmit={search} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label={tt('Trip')} required>
                {(p) => (
                  <Select {...p} value={q.tripType} onChange={(e) => setQ({ ...q, tripType: e.target.value as Query['tripType'] })}>
                    <option value="ONE_WAY">{tt('One way')}</option>
                    <option value="ROUND_TRIP">{tt('Return')}</option>
                  </Select>
                )}
              </Field>
              <Field label={tt('From')} required>
                {(p) => (
                  <Select {...p} value={q.origin} onChange={(e) => setQ({ ...q, origin: e.target.value })}>
                    {sorted.map(opt)}
                  </Select>
                )}
              </Field>
              <Field label={tt('To')} required>
                {(p) => (
                  <Select {...p} value={q.destination} onChange={(e) => setQ({ ...q, destination: e.target.value })}>
                    {sorted.map(opt)}
                  </Select>
                )}
              </Field>
              <Field label={tt('Departure')} required>
                {(p) => <Input {...p} type="date" min={nepalToday()} value={q.departureDate} onChange={(e) => setQ({ ...q, departureDate: e.target.value })} />}
              </Field>
              {q.tripType === 'ROUND_TRIP' && (
                <Field label={tt('Return')} required>
                  {(p) => <Input {...p} type="date" min={q.departureDate} value={q.returnDate} onChange={(e) => setQ({ ...q, returnDate: e.target.value })} />}
                </Field>
              )}
              <Field label={tt('Adults (12+)')} required>
                {(p) => <Input {...p} type="number" min={1} max={9} value={q.adults} onChange={(e) => setQ({ ...q, adults: Math.max(1, Math.min(9, Number(e.target.value) || 1)) })} />}
              </Field>
              <Field label={tt('Children (2–11)')} required>
                {(p) => <Input {...p} type="number" min={0} max={8} value={q.children} onChange={(e) => setQ({ ...q, children: Math.max(0, Math.min(8, Number(e.target.value) || 0)) })} />}
              </Field>
              <Field label={tt('Passengers\' nationality')} required hint={tt('Airlines price Nepali, Indian and other passengers differently.')}>
                {(p) => (
                  <Select {...p} value={['NP', 'IN'].includes(q.nationality) ? q.nationality : 'OTHER'} onChange={(e) => setQ({ ...q, nationality: e.target.value === 'OTHER' ? '' : e.target.value })}>
                    <option value="NP">{tt('Nepali')}</option>
                    <option value="IN">{tt('Indian')}</option>
                    <option value="OTHER">{tt('Other (foreign national)')}</option>
                  </Select>
                )}
              </Field>
              {!['NP', 'IN'].includes(q.nationality) && (
                <Field label={tt('Country code')} required hint={tt('2 letters, e.g. US, GB, CN')}>
                  {(p) => <Input {...p} maxLength={2} value={q.nationality} onChange={(e) => setQ({ ...q, nationality: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} />}
                </Field>
              )}
              <div className="flex items-end sm:col-span-2 lg:col-span-1">
                <Btn type="submit" loading={busy} className="h-11 w-full">
                  <Plane className="h-4 w-4" aria-hidden /> {tt('Search flights')}
                </Btn>
              </div>
              <p className="text-xs text-ink-faint sm:col-span-2 lg:col-span-4">{tt('Infants travel on a lap ticket that the airline adds; contact YatraHyve support to add one after booking.')}</p>
            </form>
          )}
        </Section>
      )}

      {step === 1 && result && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-soft">
              {tx('{0} · {1}{2} · {3} adult{4}{5}', <span className="font-bold text-ink">
                {q.origin} → {q.destination}
              </span>, day(q.departureDate), q.tripType === 'ROUND_TRIP' && tt(' · return {0}', day(q.returnDate)), q.adults, q.adults > 1 ? 's' : '', q.children ? tt(', {0} child{1}', q.children, q.children > 1 ? 'ren' : '') : '')}
            </p>
            <Btn variant="secondary" size="sm" onClick={() => setStep(0)}>
              {tt('Change search')}
            </Btn>
          </div>
          {result.warnings.map((w) => (
            <Note key={w} tone="warning">
              {w}
            </Note>
          ))}
          <Section title={tt('Outbound flight')} aside={<span className="text-xs text-ink-faint">{tt('Prices for all passengers')}</span>}>
            {result.outbound.length === 0 ? (
              <p className="text-sm text-ink-soft">{tt('No flights on this date. Try another date.')}</p>
            ) : (
              <ul className="space-y-2">
                {result.outbound.map((o) => (
                  <OfferCard key={o.offerId} o={o} selected={out?.offerId === o.offerId} onSelect={() => setOut(o)} />
                ))}
              </ul>
            )}
          </Section>
          {q.tripType === 'ROUND_TRIP' && (
            <Section title={tt('Return flight')}>
              {result.inbound.filter((o) => !out || o.provider === out.provider).length === 0 ? (
                <p className="text-sm text-ink-soft">{tt('No return flights with this airline on that date.')}</p>
              ) : (
                <ul className="space-y-2">
                  {result.inbound
                    .filter((o) => !out || o.provider === out.provider)
                    .map((o) => (
                      <OfferCard key={o.offerId} o={o} selected={back?.offerId === o.offerId} onSelect={() => setBack(o)} />
                    ))}
                </ul>
              )}
            </Section>
          )}
          <div className="flex justify-end">
            <Btn disabled={!ready} onClick={() => setStep(2)}>
              {tt('Continue to passengers')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </>
      )}

      {step === 2 && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void toReview();
          }}
        >
          <Section title={<CustomerTitle />} aside={<span className="text-xs text-ink-faint">{tt('Tickets and updates go to the customer')}</span>}>
            <CustomerSection choice={cust} onChoice={setCust} contact={contact} onContact={setContact} errors={{ name: issues['contact.name'], email: issues['contact.email'], phone: issues['contact.phone'] }} />
          </Section>
          <Section title={tt('Passengers')} aside={<span className="text-xs text-ink-faint">{tt('Names exactly as on their ID, in English letters')}</span>}>
            <div className="space-y-5">
              {pax.map((p, i) => {
                const set = (patch: Partial<Pax>) => setPax(pax.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                const e = (f: string) => issues[`passengers.${i}.${f}`];
                return (
                  <fieldset key={i} className="grid gap-4 border-t border-line pt-4 first:border-0 first:pt-0 sm:grid-cols-6">
                    <legend className="mb-2 text-sm font-bold text-ink sm:col-span-6">
                      {tx('Passenger {0} · {1}', i + 1, p.paxType === 'ADULT' ? tt('Adult') : tt('Child'))}
                    </legend>
                    <TravellerFill
                      className="sm:col-span-6"
                      travellers={cust.customer?.travellers ?? []}
                      onPick={(t) =>
                        set({
                          title: (TITLES[p.paxType] as readonly string[]).includes(t.title) ? t.title : p.title,
                          firstName: t.firstName,
                          lastName: t.lastName,
                          gender: t.gender,
                          dateOfBirth: t.dateOfBirth ?? '',
                        })
                      }
                    />
                    <Field label={tt('Title')} required className="sm:col-span-1" error={e('title')}>
                      {(f) => (
                        <Select {...f} value={p.title} onChange={(ev) => set({ title: ev.target.value })}>
                          {TITLES[p.paxType].map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label={tt('First name')} required className="sm:col-span-2" error={e('firstName')}>
                      {(f) => <Input {...f} autoComplete="off" value={p.firstName} onChange={(ev) => set({ firstName: ev.target.value })} />}
                    </Field>
                    <Field label={tt('Last name')} required className="sm:col-span-2" error={e('lastName')}>
                      {(f) => <Input {...f} autoComplete="off" value={p.lastName} onChange={(ev) => set({ lastName: ev.target.value })} />}
                    </Field>
                    <Field label={tt('Gender')} required className="sm:col-span-1" error={e('gender')}>
                      {(f) => (
                        <Select {...f} value={p.gender} onChange={(ev) => set({ gender: ev.target.value as Pax['gender'] })}>
                          <option value="MALE">{tt('Male')}</option>
                          <option value="FEMALE">{tt('Female')}</option>
                        </Select>
                      )}
                    </Field>
                    <Field label={tt('Nationality')} required className="sm:col-span-2" hint={tt('The fare was searched for this nationality.')} error={e('nationality')}>
                      {(f) => <Input {...f} value={p.nationality} readOnly />}
                    </Field>
                    {p.paxType === 'CHILD' && (
                      <Field label={tt('Date of birth')} required className="sm:col-span-2" error={e('dateOfBirth')}>
                        {(f) => <Input {...f} type="date" max={nepalToday()} value={p.dateOfBirth} onChange={(ev) => set({ dateOfBirth: ev.target.value })} />}
                      </Field>
                    )}
                  </fieldset>
                );
              })}
            </div>
          </Section>
          <div className="flex flex-wrap justify-between gap-2">
            <Btn type="button" variant="secondary" onClick={() => setStep(1)}>
              {tt('Back to flights')}
            </Btn>
            <Btn type="submit" loading={busy}>
              {tt('Review')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </form>
      )}

      {step === 3 && out && quote && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title={tt('Flights')}>
              <ul className="space-y-3 text-sm">
                {[out, ...(back ? [back] : [])].map((o) => (
                  <li key={o.offerId} className="flex items-center gap-3">
                    <AirlineMonogram code={o.airlineCode} size="sm" />
                    <div>
                      <p className="font-semibold text-ink">
                        {o.origin} → {o.destination} · {day(o.departureDate)}
                      </p>
                      <p className="text-xs text-ink-soft">
                        {o.airlineName} {o.flightNumber} · {o.departureTime}–{o.arrivalTime}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
            <Section title={tt('Passengers and customer')} aside={<Btn variant="ghost" size="sm" onClick={() => setStep(2)}>{tt('Edit')}</Btn>}>
              <ul className="space-y-1 text-sm">
                {pax.map((p, i) => (
                  <li key={i}>
                    {p.title} {p.firstName} {p.lastName} <span className="text-ink-faint">· {p.paxType === 'ADULT' ? tt('Adult') : tt('Child')} · {p.nationality}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-ink-soft">
                {contact.name} · {contact.email} · {contact.phone}
              </p>
            </Section>
            {[out, back].some((o) => o?.conditions.length) && (
              <Section title={tt('Fare rules')}>
                <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
                  {[...new Set([...(out.conditions ?? []), ...(back?.conditions ?? [])])].map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </Section>
            )}
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title={tt('Price')}>
              <MoneyBreakdown money={quote} />
            </Section>
            <Note tone="info" icon={<Clock className="h-4 w-4" />}>
              {tt('We hold the seats with the airline first, then you pay from your wallet or another method on the next screen.')}
            </Note>
            <Btn className="h-11 w-full" loading={busy} onClick={book}>
              {tt('Hold seats and continue to payment')}
            </Btn>
            <button type="button" className="flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-ink-soft hover:text-ink" onClick={() => void search()}>
              <RefreshCcw className="h-3.5 w-3.5" aria-hidden /> {tx('Search again for fresh prices ({0} now)', npr(quote.total))}
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
