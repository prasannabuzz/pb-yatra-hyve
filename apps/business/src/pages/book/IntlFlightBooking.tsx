/** International flights for an agency's customer (6.3): search, choose, travellers with passports, review, then pay from the wallet. */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Clock, Globe2 } from 'lucide-react';
import { CABIN_CLASSES, CABIN_LABELS, MAX_INTL_PASSENGERS, formatDuration, type Airport, type B2bMoney, type CabinClass, type IntlOfferView, type IntlPriceCheck, type IntlSearchResponse, type IntlSliceView } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { ApiError, day, get, idempotencyKey, message, nepalToday, post, postOnce } from '../../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Select, Tag, cx } from '../../ui';
import { MoneyBreakdown, Section, Steps, emptyContact, issueMap, type Contact } from './parts';
import { CustomerSection, TravellerFill, customerFields, noCustomer, type CustomerChoice, CustomerTitle } from './CustomerPicker';

import { tt, tx } from '../../i18n';
const STEPS = ['Search', 'Choose a flight', 'Travellers', 'Review and pay'];
const TITLES = { ADULT: ['Mr', 'Mrs', 'Ms', 'Miss'], CHILD: ['Mstr', 'Miss'] } as const;

interface Query {
  origin: string;
  destination: string;
  departureDate: string;
  returnDate: string;
  roundTrip: boolean;
  adults: number;
  children: number;
  cabin: CabinClass;
}
interface Pax {
  paxType: 'ADULT' | 'CHILD';
  title: string;
  firstName: string;
  lastName: string;
  gender: 'MALE' | 'FEMALE';
  nationality: string;
  dateOfBirth: string;
  document: { type: 'PASSPORT'; number: string; country: string; expiry: string };
}
const blank = (paxType: Pax['paxType']): Pax => ({ paxType, title: paxType === 'ADULT' ? 'Mr' : 'Mstr', firstName: '', lastName: '', gender: 'MALE', nationality: 'NP', dateOfBirth: '', document: { type: 'PASSPORT', number: '', country: 'NP', expiry: '' } });

export const intlMoney = (o: IntlOfferView): B2bMoney => ({
  total: o.price,
  commission: o.agencyCommission ?? 0,
  net: Math.round((o.price - (o.agencyCommission ?? 0)) * 100) / 100,
  currency: 'NPR',
  agencyMarkup: o.agencyMarkup ?? 0,
  customerPrice: o.customerPrice ?? o.price,
});
const stops = (n: number) => (n === 0 ? 'Direct' : `${n} stop${n > 1 ? 's' : ''}`);

/** One direction: times, duration, stops; with `detail`, every flight and connection. */
export function SliceLine({ s, label, detail = false }: { s: IntlSliceView; label?: string; detail?: boolean }) {
  const first = s.segments[0];
  const last = s.segments[s.segments.length - 1];
  return (
    <div className="text-sm">
      <p className="font-bold text-ink">
        {label && <span className="mr-2 text-[11px] font-bold uppercase tracking-wider text-ink-faint">{label}</span>}
        {first.departureTime} {s.origin} → {last.arrivalTime} {s.destination}
        {last.arrivalDate !== first.departureDate && <span className="ml-1 text-xs text-rose-700">{tx('(arrives {0})', day(last.arrivalDate))}</span>}
      </p>
      <p className="text-xs text-ink-soft">
        {day(first.departureDate)} · {formatDuration(s.durationMinutes)} · {stops(s.stops)}
        {s.stops ? tt(' via {0}', s.layovers.map((l) => l.airport).join(', ')) : ''}
      </p>
      {detail && (
        <ol className="mt-2 space-y-1.5 border-l-2 border-line pl-3">
          {s.segments.map((g, i) => (
            <li key={i}>
              <p className="text-ink">
                {g.departureTime} {g.origin} → {g.arrivalTime} {g.destination} · {g.marketingCarrierName} {g.flightNumber}
              </p>
              <p className="text-xs text-ink-faint">
                {day(g.departureDate)} · {formatDuration(g.durationMinutes)} · {CABIN_LABELS[g.cabin]}
                {g.operatingCarrierName ? tt(' · operated by {0}', g.operatingCarrierName) : ''}
              </p>
              {s.layovers[i] && (
                <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-amber-700">
                  <Clock className="h-3 w-3" aria-hidden /> {tx('{0} connection in {1}{2}', formatDuration(s.layovers[i].minutes), s.layovers[i].airport, s.layovers[i].changeOfAirport ? tt(' — change of airport') : '')}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function IntlFlightBooking() {
  const nav = useNavigate();
  const today = nepalToday();
  const [airports, setAirports] = useState<Airport[] | null>(null);
  const [q, setQ] = useState<Query>({ origin: 'KTM', destination: '', departureDate: '', returnDate: '', roundTrip: false, adults: 1, children: 0, cabin: 'ECONOMY' });
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<IntlSearchResponse | null>(null);
  const [offer, setOffer] = useState<IntlOfferView | null>(null);
  const [check, setCheck] = useState<IntlPriceCheck | null>(null);
  const [pax, setPax] = useState<Pax[]>([]);
  const [contact, setContact] = useState<Contact>(emptyContact);
  const [cust, setCust] = useState<CustomerChoice>(noCustomer);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [key, setKey] = useState(idempotencyKey);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    get<{ airports: Airport[] }>('/intl-flights/places')
      .then((r) => setAirports(r.airports))
      .catch((e) => setErr(message(e)));
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (x) {
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };

  const search = (e?: FormEvent) => {
    e?.preventDefault();
    return run(async () => {
      const r = await post<IntlSearchResponse>('/intl-flights/search', {
        origin: q.origin,
        destination: q.destination,
        departureDate: q.departureDate,
        returnDate: q.roundTrip ? q.returnDate : null,
        adults: q.adults,
        children: q.children,
        cabin: q.cabin,
      });
      setResult(r);
      setOffer(null);
      setStep(1);
    });
  };

  const choose = (o: IntlOfferView) =>
    run(async () => {
      const c = await post<IntlPriceCheck>(`/intl-flights/offers/${o.offerId}/price`);
      setOffer(c.offer);
      setCheck(c);
      const count = (t: Pax['paxType']) => c.offer.breakdown.find((b) => b.paxType === t)?.count ?? 0;
      setPax((prev) => {
        const want = [...Array.from({ length: count('ADULT') }, () => 'ADULT' as const), ...Array.from({ length: count('CHILD') }, () => 'CHILD' as const)];
        return want.map((t, i) => (prev[i]?.paxType === t ? prev[i] : blank(t)));
      });
      setStep(2);
    });

  const book = () =>
    run(async () => {
      setIssues({});
      try {
        const passengers = pax.map((p) => ({ ...p, firstName: p.firstName.trim(), lastName: p.lastName.trim(), nationality: p.nationality.trim().toUpperCase(), document: { ...p.document, number: p.document.number.replace(/\s/g, '').toUpperCase(), country: p.document.country.trim().toUpperCase() } }));
        const r = await postOnce<{ booking: { reference: string }; reservationError: { message: string } | null }>('/intl-flights/bookings', { offerId: offer!.offerId, passengers, contact, ...customerFields(cust) }, key);
        nav(`/bookings/${r.booking.reference}`, { state: { justBooked: true, reservationError: r.reservationError?.message ?? null } });
      } catch (x) {
        setKey(idempotencyKey());
        if (x instanceof ApiError && x.code === 'VALIDATION_ERROR') {
          setIssues(issueMap(x.details));
          setStep(2);
        }
        throw x;
      }
    });

  const sorted = useMemo(() => [...(result?.offers ?? [])].sort((a, b) => a.price - b.price), [result]);
  const ready = !!q.origin && !!q.destination && q.origin !== q.destination && !!q.departureDate && (!q.roundTrip || (!!q.returnDate && q.returnDate >= q.departureDate));

  return (
    <div className="space-y-5">
      <Steps steps={STEPS} current={step} />
      <ErrorNote msg={err} />

      {step === 0 && (
        <Section title={tt('Where is your customer flying?')}>
          {!airports ? (
            <Loading rows={2} />
          ) : (
            <form onSubmit={search} className="grid gap-4 sm:grid-cols-6">
              <Field label={tt('From')} required className="sm:col-span-3">
                {(f) => (
                  <Select {...f} value={q.origin} onChange={(e) => setQ({ ...q, origin: e.target.value })}>
                    {airports.map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.city ?? a.name} ({a.code})
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={tt('To')} required className="sm:col-span-3">
                {(f) => (
                  <Select {...f} value={q.destination} onChange={(e) => setQ({ ...q, destination: e.target.value })}>
                    <option value="">{tt('Choose…')}</option>
                    {airports
                      .filter((a) => a.code !== q.origin)
                      .map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.city ?? a.name} ({a.code})
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              <Field label={tt('Trip')} required className="sm:col-span-2">
                {(f) => (
                  <Select {...f} value={q.roundTrip ? 'rt' : 'ow'} onChange={(e) => setQ({ ...q, roundTrip: e.target.value === 'rt' })}>
                    <option value="ow">{tt('One way')}</option>
                    <option value="rt">{tt('Return')}</option>
                  </Select>
                )}
              </Field>
              <Field label={tt('Departure')} required className="sm:col-span-2">
                {(f) => <Input {...f} type="date" min={today} value={q.departureDate} onChange={(e) => setQ({ ...q, departureDate: e.target.value })} />}
              </Field>
              {q.roundTrip && (
                <Field label={tt('Return')} required className="sm:col-span-2">
                  {(f) => <Input {...f} type="date" min={q.departureDate || today} value={q.returnDate} onChange={(e) => setQ({ ...q, returnDate: e.target.value })} />}
                </Field>
              )}
              <Field label={tt('Adults (12+)')} required className="sm:col-span-2">
                {(f) => <Input {...f} type="number" min={1} max={MAX_INTL_PASSENGERS - q.children} value={q.adults} onChange={(e) => setQ({ ...q, adults: Math.max(1, Number(e.target.value) || 1) })} />}
              </Field>
              <Field label={tt('Children (2–11)')} className="sm:col-span-2" hint={tt('Infants can’t be booked online yet.')}>
                {(f) => <Input {...f} type="number" min={0} max={Math.min(MAX_INTL_PASSENGERS - q.adults, q.adults * 2)} value={q.children} onChange={(e) => setQ({ ...q, children: Math.max(0, Number(e.target.value) || 0) })} />}
              </Field>
              <Field label={tt('Cabin')} required className="sm:col-span-2">
                {(f) => (
                  <Select {...f} value={q.cabin} onChange={(e) => setQ({ ...q, cabin: e.target.value as CabinClass })}>
                    {CABIN_CLASSES.map((c) => (
                      <option key={c} value={c}>
                        {CABIN_LABELS[c]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <div className="flex items-end sm:col-span-6 sm:justify-end">
                <Btn type="submit" loading={busy} disabled={!ready} className="h-11 w-full sm:w-auto">
                  <Globe2 className="h-4 w-4" aria-hidden /> {tt('Search flights')}
                </Btn>
              </div>
            </form>
          )}
        </Section>
      )}

      {step === 1 && result && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-soft">
              {tx('{0} · {1}{2} · {3} traveller{4} · prices for all travellers', <span className="font-bold text-ink">
                {q.origin} → {q.destination}
              </span>, day(q.departureDate), q.roundTrip ? tt(' – {0}', day(q.returnDate)) : '', q.adults + q.children, q.adults + q.children > 1 ? 's' : '')}
            </p>
            <Btn variant="secondary" size="sm" onClick={() => setStep(0)}>
              {tt('Change search')}
            </Btn>
          </div>
          {sorted.some((o) => o.testInventory) && <Note tone="warning">{tt('Test supplier: made-up airlines and tickets that can’t be used to travel.')}</Note>}
          {sorted.length === 0 ? (
            <Note>{tt('No flights for this search. Try other dates.')}</Note>
          ) : (
            <ul className="space-y-2">
              {sorted.map((o) => (
                <li key={o.offerId} className="rounded-xl border border-line bg-white p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-ink">
                        {o.validatingCarrierName} <Tag>{o.fareBrand}</Tag>
                        {o.conditions.refundable ? <Tag tone="success">{tt('Refundable')}</Tag> : <Tag tone="warning">{tt('Non-refundable')}</Tag>}
                      </p>
                      {o.slices.map((s, i) => (
                        <SliceLine key={i} s={s} label={o.slices.length > 1 ? (i ? tt('Return') : tt('Depart')) : undefined} detail={open === o.offerId} />
                      ))}
                      <button type="button" className="text-xs font-semibold text-brand-700" aria-expanded={open === o.offerId} onClick={() => setOpen(open === o.offerId ? null : o.offerId)}>
                        {open === o.offerId ? tt('Hide details') : tt('Flights, baggage and rules')}
                      </button>
                      {open === o.offerId && (
                        <div className="rounded-lg bg-mist p-3 text-xs text-ink-soft">
                          <p>
                            {tx('Baggage per traveller: cabin {0}, checked {1}', o.baggage.cabin ?? 'none', o.baggage.checked ?? 'none')}
                          </p>
                          <ul className="mt-1 list-disc pl-4">
                            {o.conditions.summary.map((l) => (
                              <li key={l}>{l}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                      <MoneyBreakdown money={intlMoney(o)} compact />
                      <Btn size="sm" loading={busy} onClick={() => void choose(o)}>
                        {tt('Select')}
                      </Btn>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {step === 2 && offer && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            setStep(3);
          }}
        >
          {check?.priceChanged && (
            <Note tone="warning" title={tt('The airline changed the fare')}>
              {tx('It was {0}; it’s now {1}.', npr(check.previousPrice), npr(offer.price))}
            </Note>
          )}
          <Section title={<CustomerTitle />} aside={<span className="text-xs text-ink-faint">{tt('The e-ticket goes to the customer')}</span>}>
            <CustomerSection choice={cust} onChoice={setCust} contact={contact} onContact={setContact} errors={{ name: issues['contact.name'], email: issues['contact.email'], phone: issues['contact.phone'] }} />
          </Section>
          <Section title={tt('Travellers')} aside={<span className="text-xs text-ink-faint">{tt('Exactly as in each passport')}</span>}>
            <div className="space-y-5">
              {pax.map((p, i) => {
                const set = (patch: Partial<Pax>) => setPax(pax.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                const doc = (patch: Partial<Pax['document']>) => set({ document: { ...p.document, ...patch } });
                const e = (f: string) => issues[`passengers.${i}.${f}`];
                return (
                  <fieldset key={i} className="grid gap-4 border-t border-line pt-4 first:border-0 first:pt-0 sm:grid-cols-6">
                    <legend className="mb-2 text-sm font-bold text-ink sm:col-span-6">
                      {tx('Traveller {0} · {1}', i + 1, p.paxType === 'ADULT' ? tt('Adult') : tt('Child (2–11)'))}
                    </legend>
                    <TravellerFill
                      className="sm:col-span-6"
                      travellers={cust.customer?.travellers ?? []}
                      onPick={(t) => set({ title: (TITLES[p.paxType] as readonly string[]).includes(t.title) ? t.title : p.title, firstName: t.firstName, lastName: t.lastName, gender: t.gender, dateOfBirth: t.dateOfBirth ?? '', nationality: t.nationality ?? p.nationality })}
                    />
                    <Field label={tt('Title')} required className="sm:col-span-1" error={e('title')}>
                      {(f) => (
                        <Select {...f} value={p.title} onChange={(ev) => set({ title: ev.target.value, gender: ['Mrs', 'Ms', 'Miss'].includes(ev.target.value) ? 'FEMALE' : 'MALE' })}>
                          {TITLES[p.paxType].map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label={tt('Given names')} required className="sm:col-span-2" error={e('firstName')}>
                      {(f) => <Input {...f} autoComplete="off" value={p.firstName} onChange={(ev) => set({ firstName: ev.target.value })} />}
                    </Field>
                    <Field label={tt('Surname')} required className="sm:col-span-2" error={e('lastName')}>
                      {(f) => <Input {...f} autoComplete="off" value={p.lastName} onChange={(ev) => set({ lastName: ev.target.value })} />}
                    </Field>
                    <Field label={tt('Gender')} required className="sm:col-span-1">
                      {(f) => (
                        <Select {...f} value={p.gender} onChange={(ev) => set({ gender: ev.target.value as Pax['gender'] })}>
                          <option value="MALE">{tt('Male')}</option>
                          <option value="FEMALE">{tt('Female')}</option>
                        </Select>
                      )}
                    </Field>
                    <Field label={tt('Date of birth')} required className="sm:col-span-2" error={e('dateOfBirth')}>
                      {(f) => <Input {...f} type="date" max={today} value={p.dateOfBirth} onChange={(ev) => set({ dateOfBirth: ev.target.value })} />}
                    </Field>
                    <Field label={tt('Nationality')} required className="sm:col-span-1" hint={tt('e.g. NP')} error={e('nationality')}>
                      {(f) => <Input {...f} maxLength={2} className="uppercase" value={p.nationality} onChange={(ev) => set({ nationality: ev.target.value })} />}
                    </Field>
                    <Field label={tt('Passport number')} required className="sm:col-span-2" error={e('document.number')}>
                      {(f) => <Input {...f} autoComplete="off" className="uppercase" value={p.document.number} onChange={(ev) => doc({ number: ev.target.value })} />}
                    </Field>
                    <Field label={tt('Issued by')} required className="sm:col-span-1" hint={tt('e.g. NP')} error={e('document.country')}>
                      {(f) => <Input {...f} maxLength={2} className="uppercase" value={p.document.country} onChange={(ev) => doc({ country: ev.target.value })} />}
                    </Field>
                    <Field label={tt('Passport expiry')} required className="sm:col-span-2" hint={tt('Valid 6 months after the trip')} error={e('document.expiry')}>
                      {(f) => <Input {...f} type="date" min={today} value={p.document.expiry} onChange={(ev) => doc({ expiry: ev.target.value })} />}
                    </Field>
                  </fieldset>
                );
              })}
            </div>
          </Section>
          <div className="flex flex-wrap justify-between gap-2">
            <Btn type="button" variant="secondary" onClick={() => setStep(1)}>
              {tt('Back to flights')}
            </Btn>
            <Btn type="submit">
              {tt('Review')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </form>
      )}

      {step === 3 && offer && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title={tt('{0} · {1} · {2}', offer.validatingCarrierName, offer.fareBrand, CABIN_LABELS[offer.cabin])} aside={<Btn variant="ghost" size="sm" onClick={() => setStep(2)}>{tt('Edit')}</Btn>}>
              <div className="space-y-3">
                {offer.slices.map((s, i) => (
                  <SliceLine key={i} s={s} label={offer.slices.length > 1 ? (i ? tt('Return') : tt('Depart')) : undefined} detail />
                ))}
              </div>
              <ul className={cx('mt-4 divide-y divide-line border-t border-line text-sm')}>
                {pax.map((p, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
                    <span className="font-semibold text-ink">
                      {p.title} {p.firstName} {p.lastName}
                    </span>
                    <span className="text-ink-soft">
                      {tx('Passport {0} ••••{1} · exp {2}', p.document.country.toUpperCase(), p.document.number.slice(-4).toUpperCase(), day(p.document.expiry))}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-ink-soft">
                {contact.name} · {contact.email} · {contact.phone}
              </p>
            </Section>
            <Note tone="info">
              {tx('Booking checks the fare once more and holds the seats; you then pay from your wallet. {0} Visas and entry rules are the travellers’ responsibility.', offer.conditions.summary[0])}
            </Note>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title={tt('Price')}>
              <MoneyBreakdown money={intlMoney(offer)} />
            </Section>
            <Btn className="h-11 w-full" loading={busy} onClick={() => void book()}>
              {tt('Book and continue to payment')}
            </Btn>
          </aside>
        </div>
      )}
    </div>
  );
}
