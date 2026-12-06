/** Cars and vans with a driver for an agency's customer (6.7): trip, vehicle, pickup details, review, then pay from the wallet. */
import { Approx } from '../../display-currency';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Car } from 'lucide-react';
import { RENTAL_MAX_BAGS, RENTAL_MAX_DAYS_AHEAD, RENTAL_MAX_HIRE_DAYS, RENTAL_MAX_PASSENGERS, RENTAL_PLACES, rentalDays, rentalPlace, type B2bMoney, type RentalOfferView, type RentalSearchRequest, type RentalSearchResponse, type RentalTripView } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { ApiError, day, idempotencyKey, message, nepalToday, post, postOnce } from '../../api';
import { Btn, ErrorNote, Field, Input, Note, Select, Tag, Textarea, cx } from '../../ui';
import { MoneyBreakdown, Section, Steps, emptyContact, issueMap, type Contact } from './parts';
import { CustomerSection, customerFields, noCustomer, type CustomerChoice, CustomerTitle } from './CustomerPicker';

import { tt, tx } from '../../i18n';
const STEPS = ['Trip', 'Choose a vehicle', 'Pickup details', 'Review and pay'];
const TITLES = ['Mr', 'Mrs', 'Ms', 'Miss', 'Dr'];
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const isTest = (o: RentalOfferView) => o.testInventory || o.sample;

export const rentalMoney = (o: RentalOfferView): B2bMoney => ({
  total: o.price,
  commission: o.agencyCommission ?? 0,
  net: Math.round((o.price - (o.agencyCommission ?? 0)) * 100) / 100,
  currency: 'NPR',
  agencyMarkup: o.agencyMarkup ?? 0,
  customerPrice: o.customerPrice ?? o.price,
});

function PlaceSelect(props: { id: string; value: string; onChange: (v: string) => void }) {
  const cities = [...new Set(RENTAL_PLACES.map((p) => p.city))];
  return (
    <Select id={props.id} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
      {cities.map((c) => (
        <optgroup key={c} label={c}>
          {RENTAL_PLACES.filter((p) => p.city === c).map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

export function RentalBooking() {
  const nav = useNavigate();
  const today = nepalToday();
  const [q, setQ] = useState<RentalSearchRequest>({ kind: 'TRANSFER', pickup: 'KTM-AIRPORT', dropoff: 'KTM-CITY', pickupDate: addDays(today, 7), pickupTime: '09:00', endDate: addDays(today, 7), passengers: 2, bags: 2 });
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<RentalSearchResponse | null>(null);
  const [check, setCheck] = useState<{ trip: RentalTripView; offer: RentalOfferView; priceChanged: boolean; previousPrice: number } | null>(null);
  const [lead, setLead] = useState({ title: 'Mr', firstName: '', lastName: '' });
  const [pickup, setPickup] = useState({ address: '', dropoff: '', flight: '', notes: '' });
  const [contact, setContact] = useState<Contact>(emptyContact);
  const [cust, setCust] = useState<CustomerChoice>(noCustomer);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [key, setKey] = useState(idempotencyKey);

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

  const hire = q.kind === 'HIRE';
  const days = hire && q.endDate >= q.pickupDate ? rentalDays(q.pickupDate, q.endDate) : 1;
  const search = (e?: FormEvent) => {
    e?.preventDefault();
    if (!hire && q.pickup === q.dropoff) return setErr('Choose a different drop-off place.');
    if (hire && q.endDate < q.pickupDate) return setErr('The last day must be on or after the pickup date.');
    if (hire && days > RENTAL_MAX_HIRE_DAYS) return setErr(`A hire can be at most ${RENTAL_MAX_HIRE_DAYS} days.`);
    return run(async () => {
      setResult(await post<RentalSearchResponse>('/rentals/search', { ...q, endDate: hire ? q.endDate : q.pickupDate }));
      setStep(1);
    });
  };
  const choose = (o: RentalOfferView) =>
    run(async () => {
      setCheck(await post(`/rentals/offers/${o.offerId}/check`));
      setStep(2);
    });

  const airport = check ? rentalPlace(check.trip.pickup.code)?.kind === 'AIRPORT' : false;
  const book = () =>
    run(async () => {
      setIssues({});
      const { saveTravellers: _ignored, ...who } = customerFields(cust) as { saveTravellers?: boolean };
      try {
        const r = await postOnce<{ booking: { reference: string } }>(
          '/rentals/bookings',
          {
            offerId: check!.offer.offerId,
            lead: { title: lead.title, firstName: lead.firstName.trim(), lastName: lead.lastName.trim() },
            pickupAddress: pickup.address.trim(),
            dropoffAddress: pickup.dropoff.trim() || null,
            flightNumber: pickup.flight.trim() || null,
            notes: pickup.notes.trim() || null,
            contact,
            ...who,
          },
          key,
        );
        nav(`/bookings/${r.booking.reference}`, { state: { justBooked: true } });
      } catch (x) {
        setKey(idempotencyKey());
        if (x instanceof ApiError && x.code === 'VALIDATION_ERROR') {
          setIssues(issueMap(x.details));
          setStep(2);
        }
        if (x instanceof ApiError && x.code === 'FARE_CHANGED') {
          // The rental company changed the price: show the new one before anything is paid.
          setCheck(await post(`/rentals/offers/${check!.offer.offerId}/check`).catch(() => check));
        }
        throw x;
      }
    });

  return (
    <div className="space-y-5">
      <Steps steps={STEPS} current={step} />
      <ErrorNote msg={err} />

      {step === 0 && (
        <Section title={tt('Where and when does your customer need a vehicle?')}>
          <form onSubmit={search} className="space-y-4">
            <div role="radiogroup" aria-label={tt('Kind of trip')} className="inline-flex rounded-lg border border-line bg-mist p-1">
              {(
                [
                  ['TRANSFER', 'One-way transfer'],
                  ['HIRE', 'By the day'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" role="radio" aria-checked={q.kind === k} onClick={() => setQ({ ...q, kind: k, dropoff: k === 'HIRE' ? q.pickup : q.dropoff })} className={cx('rounded-md px-3 py-1.5 text-sm font-semibold', q.kind === k ? 'bg-white text-brand-800 shadow-sm' : 'text-ink-soft')}>
                  {label}
                </button>
              ))}
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label={tt('Pickup')} required>
                {(p) => <PlaceSelect id={p.id} value={q.pickup} onChange={(v) => setQ({ ...q, pickup: v })} />}
              </Field>
              <Field label={hire ? tt('The hire ends at') : tt('Drop-off')} required>
                {(p) => <PlaceSelect id={p.id} value={q.dropoff} onChange={(v) => setQ({ ...q, dropoff: v })} />}
              </Field>
              <Field label={tt('Pickup date')} required>
                {(p) => <Input {...p} type="date" min={today} max={addDays(today, RENTAL_MAX_DAYS_AHEAD)} value={q.pickupDate} onChange={(e) => setQ({ ...q, pickupDate: e.target.value, endDate: q.endDate < e.target.value ? e.target.value : q.endDate })} />}
              </Field>
              <Field label={tt('Time')} hint={tt('Nepal time')} required>
                {(p) => (
                  <Select {...p} value={q.pickupTime} onChange={(e) => setQ({ ...q, pickupTime: e.target.value })}>
                    {TIMES.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              {hire && (
                <Field label={tt('Last day')} required hint={tt('{0} day{1} with the driver', days, days === 1 ? '' : 's')}>
                  {(p) => <Input {...p} type="date" min={q.pickupDate} value={q.endDate} onChange={(e) => setQ({ ...q, endDate: e.target.value })} />}
                </Field>
              )}
              <Field label={tt('Passengers')} required>
                {(p) => <Input {...p} type="number" min={1} max={RENTAL_MAX_PASSENGERS} value={q.passengers} onChange={(e) => setQ({ ...q, passengers: Math.max(1, Math.min(RENTAL_MAX_PASSENGERS, Number(e.target.value) || 1)) })} />}
              </Field>
              <Field label={tt('Bags')} filter>
                {(p) => <Input {...p} type="number" min={0} max={RENTAL_MAX_BAGS} value={q.bags} onChange={(e) => setQ({ ...q, bags: Math.max(0, Math.min(RENTAL_MAX_BAGS, Number(e.target.value) || 0)) })} />}
              </Field>
            </div>
            <div className="flex justify-end">
              <Btn type="submit" loading={busy}>
                <Car className="h-4 w-4" aria-hidden /> {tt('Find vehicles')}
              </Btn>
            </div>
          </form>
        </Section>
      )}

      {step === 1 && result && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-soft">
              {tx('{0} · {1} at {2}{3} · {4} passengers · one vehicle, whole trip', <span className="font-bold text-ink">
                {result.trip.pickup.name} → {result.trip.dropoff.name}
              </span>, day(result.trip.pickupDate), result.trip.pickupTime, result.trip.kind === 'HIRE' ? tt(' to {0} ({1} days)', day(result.trip.endDate), result.trip.days) : tt(' · about {0} km', result.trip.distanceKm), result.trip.passengers)}
            </p>
            <Btn variant="secondary" size="sm" onClick={() => setStep(0)}>
              {tt('Change search')}
            </Btn>
          </div>
          {result.providerErrors.length > 0 && <Note tone="warning">{tt('One rental supplier didn’t answer; some vehicles may be missing.')}</Note>}
          {result.offers.some(isTest) && <Note tone="warning">{tt('Some of these vehicles are test data: booking them works, but no vehicle or driver is sent.')}</Note>}
          {result.offers.length === 0 ? (
            <Note>{tt('No vehicle is free for this trip. Try another time or fewer passengers.')}</Note>
          ) : (
            <ul className="space-y-2">
              {result.offers.map((o) => (
                <li key={o.offerId} className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-start">
                  <div>
                    <p className="flex flex-wrap items-center gap-2 font-bold text-ink">
                      {tx('{0} with driver {1}', o.categoryLabel, o.testInventory ? <Tag tone="warning">{tt('Test supplier')}</Tag> : o.sample ? <Tag tone="warning">{tt('Sample')}</Tag> : null)}
                    </p>
                    <p className="text-sm text-ink-soft">
                      {tx('{0} · {1} seats, {2} bags{3}', o.vehicle, o.seats, o.bags, o.airCon ? tt(' · AC') : '')}
                    </p>
                    <p className="text-sm text-ink-soft">{o.partnerName}</p>
                  </div>
                  <div className="text-sm">
                    <p className="text-ink-soft">{o.inclusions.join(' · ')}</p>
                    <p className="mt-1 text-xs text-ink-faint">{o.cancellation.summary[0]}</p>
                  </div>
                  <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                    <div className="text-right">
                      <p className="text-lg font-extrabold tabular-nums text-ink">{npr(o.price)}</p>
                      {(o.agencyCommission ?? 0) > 0 && <p className="text-xs font-semibold text-emerald-700">{tx('{0} commission', npr(o.agencyCommission!))}</p>}
                      {(o.agencyMarkup ?? 0) > 0 && <p className="text-xs text-ink-soft">{tx('Customer pays {0}', npr(o.customerPrice ?? o.price))}<Approx npr={o.customerPrice ?? o.price} /></p>}
                    </div>
                    <Btn size="sm" loading={busy} onClick={() => void choose(o)}>
                      {tt('Choose')}
                    </Btn>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {step === 2 && check && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            setStep(3);
          }}
        >
          {check.priceChanged && (
            <Note tone="warning" title={tt('The rental company changed the price')}>
              {tx('It was {0} when you searched; it’s now {1}.', npr(check.previousPrice), npr(check.offer.price))}
            </Note>
          )}
          <Section title={tt('Lead passenger')} aside={<Btn type="button" variant="secondary" size="sm" onClick={() => setStep(1)}>{tt('Other vehicles')}</Btn>}>
            <p className="mb-3 text-sm text-ink-soft">{tt('The driver asks for this person at pickup.')}</p>
            <div className="grid gap-3 sm:grid-cols-[7rem_1fr_1fr] sm:items-end">
              <Field label={tt('Title')} filter>
                {(p) => (
                  <Select {...p} value={lead.title} onChange={(e) => setLead({ ...lead, title: e.target.value })}>
                    {TITLES.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={tt('First name')} required error={issues['lead.firstName']}>
                {(p) => <Input {...p} autoComplete="off" required value={lead.firstName} onChange={(e) => setLead({ ...lead, firstName: e.target.value })} />}
              </Field>
              <Field label={tt('Last name')} required error={issues['lead.lastName']}>
                {(p) => <Input {...p} autoComplete="off" required value={lead.lastName} onChange={(e) => setLead({ ...lead, lastName: e.target.value })} />}
              </Field>
            </div>
          </Section>
          <Section title={tt('Where to meet')}>
            <p className="mb-3 text-sm text-ink-soft">
              {tx('{0}, {1} at {2}.', check.trip.pickup.name, day(check.trip.pickupDate), check.trip.pickupTime)}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={airport ? tt('Meeting point at the airport') : tt('Pickup address')} required hint={airport ? tt('e.g. Arrivals hall') : tt('Hotel name or street address')} error={issues.pickupAddress}>
                {(p) => <Input {...p} required minLength={5} maxLength={300} value={pickup.address} onChange={(e) => setPickup({ ...pickup, address: e.target.value })} />}
              </Field>
              {airport ? (
                <Field label={tt('Arriving flight')} hint={tt('So the driver can follow a delay')} error={issues.flightNumber}>
                  {(p) => <Input {...p} maxLength={8} className="uppercase" value={pickup.flight} onChange={(e) => setPickup({ ...pickup, flight: e.target.value })} />}
                </Field>
              ) : (
                <div />
              )}
              <Field label={tt('Drop-off address')} error={issues.dropoffAddress}>
                {(p) => <Input {...p} maxLength={300} value={pickup.dropoff} onChange={(e) => setPickup({ ...pickup, dropoff: e.target.value })} />}
              </Field>
              <Field label={tt('Notes for the driver')} hint={tt('Child seats, a stop on the way…')} error={issues.notes}>
                {(p) => <Textarea {...p} maxLength={500} value={pickup.notes} onChange={(e) => setPickup({ ...pickup, notes: e.target.value })} />}
              </Field>
            </div>
          </Section>
          <Section title={<CustomerTitle />} aside={<span className="text-xs text-ink-faint">{tt('The voucher goes to the customer’s email; the driver may call this number')}</span>}>
            <CustomerSection choice={cust} onChoice={setCust} contact={contact} onContact={setContact} errors={{ name: issues['contact.name'], email: issues['contact.email'], phone: issues['contact.phone'] }} />
          </Section>
          <div className="flex justify-end">
            <Btn type="submit">
              {tt('Review')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </form>
      )}

      {step === 3 && check && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title={tt('Rental')} aside={<Btn variant="ghost" size="sm" onClick={() => setStep(2)}>{tt('Edit')}</Btn>}>
              <p className="text-sm font-semibold text-ink">
                {tx('{0} with driver · {1} · {2}', check.offer.categoryLabel, check.offer.vehicle, check.offer.partnerName)}
              </p>
              <p className="text-sm text-ink-soft">
                {tx('{0}: {1} → {2} · {3} at {4}{5}', check.trip.kindLabel, check.trip.pickup.name, check.trip.dropoff.name, day(check.trip.pickupDate), check.trip.pickupTime, check.trip.kind === 'HIRE' ? tt(' to {0} ({1} days)', day(check.trip.endDate), check.trip.days) : '')}
              </p>
              <p className="mt-2 text-sm text-ink-soft">
                {lead.title} {lead.firstName} {lead.lastName} · {pickup.address}
                {pickup.flight ? tt(' · flight {0}', pickup.flight.toUpperCase()) : ''}
              </p>
              <p className="mt-3 text-sm text-ink-soft">
                {contact.name} · {contact.email} · {contact.phone}
              </p>
            </Section>
            <Section title={tt('Included and not included')}>
              <p className="text-sm text-ink-soft">{tx('Included: {0}.', check.offer.inclusions.join(' · '))}</p>
              <p className="mt-1 text-sm text-ink-soft">{tx('Paid on the spot or not included: {0}.', check.offer.exclusions.join(' · '))}</p>
            </Section>
            <Section title={tt('Cancellation')}>
              <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
                {check.offer.cancellation.summary.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </Section>
            <Note tone="info">{tt('You pay from your wallet; the vehicle is confirmed with the rental company straight after. If it can’t be confirmed, the full amount goes back to your wallet.')}</Note>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title={tt('Price')}>
              <MoneyBreakdown money={rentalMoney(check.offer)} />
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
