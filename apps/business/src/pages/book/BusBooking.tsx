/** Buses for an agency's customer: search, pick seats and points, passengers, review, then hold and pay. */
import { Approx } from '../../display-currency';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bus, Snowflake } from 'lucide-react';
import type { B2bMoney, BusCity, BusSeat, BusSeatLayout, BusSearchResponse, BusTrip } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { ApiError, day, get, idempotencyKey, message, nepalToday, post, postOnce } from '../../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Select, Tag, cx } from '../../ui';
import { MoneyBreakdown, Section, Steps, emptyContact, issueMap, type Contact } from './parts';
import { CustomerSection, TravellerFill, ageOn, customerFields, noCustomer, type CustomerChoice, CustomerTitle } from './CustomerPicker';

import { tt, tx } from '../../i18n';
type SeatPax = { seatNumber: string; title: string; firstName: string; lastName: string; gender: 'MALE' | 'FEMALE'; age: string };
const STEPS = ['Search', 'Choose a bus', 'Seats', 'Passengers', 'Review and pay'];
const mins = (m: number | null) => (m == null ? '' : `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim());

function SeatMap({ layout, chosen, toggle }: { layout: BusSeatLayout; chosen: string[]; toggle: (s: BusSeat) => void }) {
  return (
    <div className="flex flex-wrap gap-6">
      {layout.decks.map((d) => (
        <div key={d.deck}>
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-faint">{d.deck === 'LOWER' ? (layout.decks.length > 1 ? tt('Lower deck') : tt('Seats')) : tt('Upper deck')}</p>
          <div className="inline-grid gap-1.5 rounded-xl border border-line bg-mist/50 p-3" style={{ gridTemplateColumns: `repeat(${d.cols}, 2.5rem)`, gridAutoRows: '2.5rem' }}>
            {layout.seats
              .filter((s) => s.deck === d.deck)
              .map((s) => {
                const on = chosen.includes(s.number);
                const free = s.status === 'AVAILABLE';
                return (
                  <button
                    key={s.number}
                    type="button"
                    disabled={!free}
                    onClick={() => toggle(s)}
                    aria-pressed={on}
                    aria-label={tt('Seat {0}, {1}{2}', s.number, free ? npr(s.fare) : 'booked', s.womenOnly ? ', women only' : '')}
                    title={free ? tt('{0} · {1}{2}', s.number, npr(s.fare), s.womenOnly ? ' · women only' : '') : tt('{0} · booked', s.number)}
                    style={{ gridColumn: s.col + 1, gridRow: `${s.row + 1} / span ${s.kind === 'SLEEPER' ? 2 : 1}` }}
                    className={cx(
                      'rounded-md text-[11px] font-bold ring-1 ring-inset transition',
                      !free && 'cursor-not-allowed bg-line text-ink-faint ring-line',
                      free && !on && (s.womenOnly ? 'bg-rhodo-50 text-rhodo-700 ring-rhodo-200 hover:bg-rhodo-100' : 'bg-white text-ink ring-line-strong hover:bg-brand-50'),
                      on && 'bg-brand-700 text-white ring-brand-700',
                    )}
                  >
                    {s.number}
                  </button>
                );
              })}
          </div>
        </div>
      ))}
      <ul className="space-y-1.5 self-end text-xs text-ink-soft">
        <li className="flex items-center gap-2">{tx('{0} Available', <span className="h-3.5 w-3.5 rounded bg-white ring-1 ring-line-strong" aria-hidden />)}</li>
        <li className="flex items-center gap-2">{tx('{0} Women only', <span className="h-3.5 w-3.5 rounded bg-rhodo-50 ring-1 ring-rhodo-200" aria-hidden />)}</li>
        <li className="flex items-center gap-2">{tx('{0} Your choice', <span className="h-3.5 w-3.5 rounded bg-brand-700" aria-hidden />)}</li>
        <li className="flex items-center gap-2">{tx('{0} Booked', <span className="h-3.5 w-3.5 rounded bg-line" aria-hidden />)}</li>
      </ul>
    </div>
  );
}

export function BusBooking() {
  const nav = useNavigate();
  const [cities, setCities] = useState<BusCity[] | null>(null);
  const [q, setQ] = useState({ origin: '', destination: '', date: nepalToday() });
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<BusSearchResponse | null>(null);
  const [trip, setTrip] = useState<BusTrip | null>(null);
  const [layout, setLayout] = useState<BusSeatLayout | null>(null);
  const [seats, setSeats] = useState<string[]>([]);
  const [boarding, setBoarding] = useState('');
  const [dropping, setDropping] = useState('');
  const [pax, setPax] = useState<SeatPax[]>([]);
  const [contact, setContact] = useState<Contact>(emptyContact);
  const [cust, setCust] = useState<CustomerChoice>(noCustomer);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [quote, setQuote] = useState<B2bMoney | null>(null);
  const [key, setKey] = useState(idempotencyKey);

  useEffect(() => {
    get<{ cities: BusCity[] }>('/bus/cities')
      .then((r) => {
        setCities(r.cities);
        const has = (c: string) => r.cities.some((x) => x.code === c);
        setQ((v) => ({ ...v, origin: has('KTM') ? 'KTM' : (r.cities[0]?.code ?? ''), destination: has('PKR') ? 'PKR' : (r.cities[1]?.code ?? '') }));
      })
      .catch((e) => setErr(message(e)));
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (x) {
      if (x instanceof ApiError && x.code === 'OFFER_EXPIRED') setStep(0);
      setErr(message(x));
    } finally {
      setBusy(false);
    }
  };

  const search = (e?: FormEvent) => {
    e?.preventDefault();
    return run(async () => {
      setResult(await get<BusSearchResponse>(`/bus/search?${new URLSearchParams(q)}`));
      setTrip(null);
      setStep(1);
    });
  };

  const pickTrip = (t: BusTrip) =>
    run(async () => {
      setTrip(t);
      setLayout(await get<BusSeatLayout>(`/bus/trips/${t.tripId}/seats`));
      setSeats([]);
      setBoarding(t.boardingPoints[0]?.id ?? '');
      setDropping(t.droppingPoints.at(-1)?.id ?? '');
      setStep(2);
    });

  const toggle = (s: BusSeat) => {
    if (seats.includes(s.number)) setSeats(seats.filter((n) => n !== s.number));
    else if (seats.length < (layout?.maxSeatsPerBooking ?? 6)) setSeats([...seats, s.number]);
  };

  const toPassengers = () => {
    setPax(seats.map((n) => pax.find((p) => p.seatNumber === n) ?? { seatNumber: n, title: 'Mr', firstName: '', lastName: '', gender: layout?.seats.find((s) => s.number === n)?.womenOnly ? 'FEMALE' : 'MALE', age: '' }));
    setStep(3);
  };

  const toReview = () =>
    run(async () => {
      setQuote((await post<{ quote: B2bMoney }>('/bus/quote', { tripId: trip!.tripId, seatNumbers: seats })).quote);
      setStep(4);
    });

  const book = () =>
    run(async () => {
      setIssues({});
      try {
        const r = await postOnce<{ booking: { reference: string } }>(
          '/bus/bookings',
          { tripId: trip!.tripId, boardingPointId: boarding, droppingPointId: dropping, passengers: pax.map((p) => ({ ...p, age: Number(p.age) })), contact, ...customerFields(cust) },
          key,
        );
        nav(`/bookings/${r.booking.reference}`, { state: { justBooked: true } });
      } catch (x) {
        setKey(idempotencyKey());
        if (x instanceof ApiError && x.code === 'VALIDATION_ERROR') {
          setIssues(issueMap(x.details));
          setStep(3);
        }
        if (x instanceof ApiError && x.code === 'SEAT_UNAVAILABLE' && trip) {
          setLayout(await get<BusSeatLayout>(`/bus/trips/${trip.tripId}/seats`));
          setSeats([]);
          setStep(2);
        }
        throw x;
      }
    });

  const cityOpts = useMemo(
    () =>
      (cities ?? []).map((c) => (
        <option key={c.code} value={c.code}>
          {c.name}
        </option>
      )),
    [cities],
  );
  const seatTotal = layout ? seats.reduce((n, s) => n + (layout.seats.find((x) => x.number === s)?.fare ?? 0), 0) : 0;

  return (
    <div className="space-y-5">
      <Steps steps={STEPS} current={step} />
      <ErrorNote msg={err} />

      {step === 0 && (
        <Section title={tt('Search buses')}>
          {!cities ? (
            <Loading rows={2} />
          ) : (
            <form onSubmit={search} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label={tt('From')} required>
                {(p) => (
                  <Select {...p} value={q.origin} onChange={(e) => setQ({ ...q, origin: e.target.value })}>
                    {cityOpts}
                  </Select>
                )}
              </Field>
              <Field label={tt('To')} required>
                {(p) => (
                  <Select {...p} value={q.destination} onChange={(e) => setQ({ ...q, destination: e.target.value })}>
                    {cityOpts}
                  </Select>
                )}
              </Field>
              <Field label={tt('Travel date')} required>
                {(p) => <Input {...p} type="date" min={nepalToday()} value={q.date} onChange={(e) => setQ({ ...q, date: e.target.value })} />}
              </Field>
              <div className="flex items-end">
                <Btn type="submit" loading={busy} className="h-11 w-full">
                  <Bus className="h-4 w-4" aria-hidden /> {tt('Search buses')}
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
              <span className="font-bold text-ink">
                {cities?.find((c) => c.code === q.origin)?.name} → {cities?.find((c) => c.code === q.destination)?.name}
              </span>{' '}
              · {day(q.date)}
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
          {result.trips.length === 0 ? (
            <Note>{tt('No buses on this date. Try another date.')}</Note>
          ) : (
            <ul className="space-y-2">
              {result.trips.map((t) => (
                <li key={t.tripId}>
                  <button type="button" onClick={() => void pickTrip(t)} disabled={busy} className="flex w-full flex-col gap-3 rounded-xl border border-line bg-white p-4 text-left transition hover:border-brand-300 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-ink">
                        {t.departureTime} <ArrowRight className="inline h-3.5 w-3.5 text-ink-faint" aria-label="to" /> {t.arrivalTime}
                        <span className="ml-2 text-xs font-normal text-ink-faint">{mins(t.durationMinutes)}</span>
                      </p>
                      <p className="truncate text-sm text-ink-soft">
                        {t.operatorName} · {t.busType}
                      </p>
                      <p className="mt-1 flex flex-wrap gap-1.5">
                        {t.ac && (
                          <Tag tone="info">
                            <Snowflake className="mr-1 h-3 w-3" aria-hidden /> {tt('AC')}
                          </Tag>
                        )}
                        {t.sleeper && <Tag>{tt('Sleeper')}</Tag>}
                        {t.seatsAvailable != null && <Tag tone={t.seatsAvailable <= 5 ? 'danger' : 'neutral'}>{tx('{0} seats left', t.seatsAvailable)}</Tag>}
                        {t.testInventory && <Tag tone="warning">{tt('Test operator')}</Tag>}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-ink-faint">{tt('Seats from')}</p>
                      <p className="text-lg font-extrabold tabular-nums text-ink">{npr(t.fareFrom)}</p>
                      {(t.agencyCommissionFrom ?? 0) > 0 && <p className="text-xs font-semibold text-emerald-700">{tx('{0} commission a seat', npr(t.agencyCommissionFrom))}</p>}
                      {(t.agencyMarkupFrom ?? 0) > 0 && <p className="text-xs text-ink-soft">{tx('Customer pays {0}', npr(t.fareFrom + (t.agencyMarkupFrom ?? 0)))}<Approx npr={t.fareFrom + (t.agencyMarkupFrom ?? 0)} /></p>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {step === 2 && trip && layout && (
        <>
          <Section title={tt('{0} · {1} {2}', trip.operatorName, trip.departureTime, day(trip.departureDate))} aside={<Btn variant="secondary" size="sm" onClick={() => setStep(1)}>{tt('Other buses')}</Btn>}>
            <p className="mb-4 text-sm text-ink-soft">{tx('Choose up to {0} seats. Pink seats are for women only.', layout.maxSeatsPerBooking)}</p>
            <SeatMap layout={layout} chosen={seats} toggle={toggle} />
          </Section>
          <Section title={tt('Boarding and dropping')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tt('Boarding point')} required>
                {(p) => (
                  <Select {...p} value={boarding} onChange={(e) => setBoarding(e.target.value)}>
                    {trip.boardingPoints.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.time} · {b.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={tt('Dropping point')} required>
                {(p) => (
                  <Select {...p} value={dropping} onChange={(e) => setDropping(e.target.value)}>
                    {trip.droppingPoints.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.time} · {b.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
          </Section>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {seats.length > 0 && (
              <p className="text-sm text-ink-soft">
                {tx('Seats {0} · {1}', seats.join(', '), <span className="font-bold text-ink">{npr(seatTotal)}</span>)}
              </p>
            )}
            <Btn disabled={!seats.length || !boarding || !dropping} onClick={toPassengers}>
              {tt('Continue to passengers')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </>
      )}

      {step === 3 && (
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
          <Section title={tt('Passengers')} aside={<span className="text-xs text-ink-faint">{tt('Names in English letters')}</span>}>
            <div className="space-y-5">
              {pax.map((p, i) => {
                const set = (patch: Partial<SeatPax>) => setPax(pax.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                const e = (f: string) => issues[`passengers.${i}.${f}`];
                const womenOnly = layout?.seats.find((s) => s.number === p.seatNumber)?.womenOnly;
                return (
                  <fieldset key={p.seatNumber} className="grid gap-4 border-t border-line pt-4 first:border-0 first:pt-0 sm:grid-cols-6">
                    <legend className="mb-2 text-sm font-bold text-ink sm:col-span-6">
                      {tx('Seat {0}{1}', p.seatNumber, womenOnly && <span className="ml-2 text-xs font-semibold text-rhodo-700">{tt('Women only')}</span>)}
                    </legend>
                    <TravellerFill
                      className="sm:col-span-6"
                      travellers={(cust.customer?.travellers ?? []).filter((t) => !womenOnly || t.gender === 'FEMALE')}
                      onPick={(t) =>
                        set({
                          title: t.title,
                          firstName: t.firstName,
                          lastName: t.lastName,
                          gender: womenOnly ? 'FEMALE' : t.gender,
                          age: t.dateOfBirth && trip ? String(Math.max(1, ageOn(t.dateOfBirth, trip.departureDate))) : p.age,
                        })
                      }
                    />
                    <Field label={tt('Title')} required error={e('title')}>
                      {(f) => (
                        <Select {...f} value={p.title} onChange={(ev) => set({ title: ev.target.value })}>
                          {['Mr', 'Mrs', 'Ms', 'Miss', 'Mstr'].map((t) => (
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
                    <Field label={tt('Age')} required error={e('age')}>
                      {(f) => <Input {...f} type="number" min={1} max={120} value={p.age} onChange={(ev) => set({ age: ev.target.value })} />}
                    </Field>
                    <Field label={tt('Gender')} required className="sm:col-span-2" error={e('gender')}>
                      {(f) => (
                        <Select {...f} value={p.gender} disabled={womenOnly} onChange={(ev) => set({ gender: ev.target.value as SeatPax['gender'] })}>
                          <option value="MALE">{tt('Male')}</option>
                          <option value="FEMALE">{tt('Female')}</option>
                        </Select>
                      )}
                    </Field>
                  </fieldset>
                );
              })}
            </div>
          </Section>
          <div className="flex flex-wrap justify-between gap-2">
            <Btn type="button" variant="secondary" onClick={() => setStep(2)}>
              {tt('Back to seats')}
            </Btn>
            <Btn type="submit" loading={busy}>
              {tt('Review')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </form>
      )}

      {step === 4 && trip && quote && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title={tt('Trip')}>
              <p className="text-sm font-semibold text-ink">
                {trip.originName} → {trip.destinationName} · {day(trip.departureDate)}
              </p>
              <p className="text-sm text-ink-soft">
                {tx('{0} · {1} · departs {2}', trip.operatorName, trip.busType, trip.departureTime)}
              </p>
              <p className="mt-2 text-sm text-ink-soft">
                {tx('Boarding: {0} · Dropping: {1}', trip.boardingPoints.find((b) => b.id === boarding)?.name, trip.droppingPoints.find((b) => b.id === dropping)?.name)}
              </p>
            </Section>
            <Section title={tt('Passengers and customer')} aside={<Btn variant="ghost" size="sm" onClick={() => setStep(3)}>{tt('Edit')}</Btn>}>
              <ul className="space-y-1 text-sm">
                {pax.map((p) => (
                  <li key={p.seatNumber}>
                    {tx('Seat {0}: {1} {2} {3} {4}', p.seatNumber, p.title, p.firstName, p.lastName, <span className="text-ink-faint">· {p.age}</span>)}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-ink-soft">
                {contact.name} · {contact.email} · {contact.phone}
              </p>
            </Section>
            {trip.cancellationPolicy.length > 0 && (
              <Section title={tt('Operator’s cancellation rules')} aside={<span className="text-xs text-ink-faint">{tt('YatraHyve’s service fee isn’t refunded')}</span>}>
                <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
                  {[...trip.cancellationPolicy]
                    .sort((a, b) => b.hoursBeforeDeparture - a.hoursBeforeDeparture)
                    .map((r) => (
                      <li key={r.hoursBeforeDeparture}>
                        {r.chargePercent >= 100
                          ? tt('Under {0} hours before departure: no cancellation', Math.min(...trip.cancellationPolicy.filter((x) => x.chargePercent < 100).map((x) => x.hoursBeforeDeparture)))
                          : tt('{0} hours or more before departure: {1}% charge', r.hoursBeforeDeparture, r.chargePercent)}
                      </li>
                    ))}
                </ul>
              </Section>
            )}
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title={tt('Price')}>
              <MoneyBreakdown money={quote} />
            </Section>
            <Btn className="h-11 w-full" loading={busy} onClick={() => void book()}>
              {tt('Hold seats and continue to payment')}
            </Btn>
          </aside>
        </div>
      )}
    </div>
  );
}
