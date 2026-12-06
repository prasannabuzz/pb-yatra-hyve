/** Hotels for an agency's customer (6.4): search, choose a hotel and a room, lead guests, review, then pay from the wallet. */
import { Approx } from '../../display-currency';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, BedDouble, Plus, Star, X } from 'lucide-react';
import { HOTEL_MAX_NIGHTS, MAX_CHILD_AGE, MAX_HOTEL_ROOMS, MAX_ROOM_ADULTS, MAX_ROOM_CHILDREN, hotelNights, roomsLabel, type B2bMoney, type HotelDestination, type HotelRateCheck, type HotelRateView, type HotelRatesResponse, type HotelRoomRequest, type HotelSearchRequest, type HotelSearchResponse, type HotelSummaryView } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { ApiError, day, get, idempotencyKey, message, nepalToday, post, postOnce } from '../../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Select, Tag, cx } from '../../ui';
import { MoneyBreakdown, Section, Steps, emptyContact, issueMap, type Contact } from './parts';
import { CustomerSection, customerFields, noCustomer, type CustomerChoice, CustomerTitle } from './CustomerPicker';

import { tt, tx } from '../../i18n';
const STEPS = ['Search', 'Choose a hotel', 'Choose a room', 'Guests', 'Review and pay'];
const TITLES = ['Mr', 'Mrs', 'Ms', 'Miss', 'Dr'];
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const rateMoney = (r: HotelRateView): B2bMoney => ({
  total: r.price,
  commission: r.agencyCommission ?? 0,
  net: Math.round((r.price - (r.agencyCommission ?? 0)) * 100) / 100,
  currency: 'NPR',
  agencyMarkup: r.agencyMarkup ?? 0,
  customerPrice: r.customerPrice ?? r.price,
});

function StarRow({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span className="inline-flex text-amber-500" role="img" aria-label={tt('{0}-star', n)}>
      {Array.from({ length: n }, (_, i) => (
        <Star key={i} className="h-3 w-3 fill-current" aria-hidden />
      ))}
    </span>
  );
}

export function HotelBooking() {
  const nav = useNavigate();
  const today = nepalToday();
  const [destinations, setDestinations] = useState<HotelDestination[] | null>(null);
  const [q, setQ] = useState<HotelSearchRequest>({ destination: '', checkIn: addDays(today, 14), checkOut: addDays(today, 16), rooms: [{ adults: 2, childAges: [] }] });
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<HotelSearchResponse | null>(null);
  const [hotel, setHotel] = useState<HotelRatesResponse | null>(null);
  const [check, setCheck] = useState<HotelRateCheck | null>(null);
  const [guests, setGuests] = useState<{ title: string; firstName: string; lastName: string }[]>([]);
  const [nationality, setNationality] = useState('NP');
  const [requests, setRequests] = useState('');
  const [contact, setContact] = useState<Contact>(emptyContact);
  const [cust, setCust] = useState<CustomerChoice>(noCustomer);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [key, setKey] = useState(idempotencyKey);

  useEffect(() => {
    get<{ destinations: HotelDestination[] }>('/hotels/destinations')
      .then((r) => {
        setDestinations(r.destinations);
        setQ((x) => ({ ...x, destination: x.destination || r.destinations[0]?.code || '' }));
      })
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

  const nights = hotelNights(q.checkIn, q.checkOut);
  const search = (e?: FormEvent) => {
    e?.preventDefault();
    if (nights < 1) return setErr('The check-out date must be after check-in.');
    if (nights > HOTEL_MAX_NIGHTS) return setErr(`A stay can be at most ${HOTEL_MAX_NIGHTS} nights.`);
    return run(async () => {
      setResult(await post<HotelSearchResponse>('/hotels/search', q));
      setHotel(null);
      setStep(1);
    });
  };
  const openHotel = (h: HotelSummaryView) =>
    run(async () => {
      setHotel(await post<HotelRatesResponse>(`/hotels/${encodeURIComponent(h.hotelId)}/rates`, result!.query));
      setStep(2);
    });
  const chooseRate = (r: HotelRateView) =>
    run(async () => {
      const c = await post<HotelRateCheck>(`/hotels/rates/${r.offerId}/check`);
      setCheck(c);
      setGuests((g) => (g.length === c.query.rooms.length ? g : c.query.rooms.map(() => ({ title: 'Mr', firstName: '', lastName: '' }))));
      setStep(3);
    });

  const book = () =>
    run(async () => {
      setIssues({});
      const { saveTravellers: _ignored, ...who } = customerFields(cust) as { saveTravellers?: boolean };
      try {
        const r = await postOnce<{ booking: { reference: string } }>(
          '/hotels/bookings',
          {
            offerId: check!.rate.offerId,
            rooms: guests.map((g) => ({ leadGuest: { title: g.title, firstName: g.firstName.trim(), lastName: g.lastName.trim() } })),
            nationality: nationality.trim().toUpperCase(),
            specialRequests: requests.trim() || null,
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
          setStep(3);
        }
        if (x instanceof ApiError && x.code === 'FARE_CHANGED') {
          // The hotel changed the price: show the new one before anything is paid.
          setCheck(await post<HotelRateCheck>(`/hotels/rates/${check!.rate.offerId}/check`).catch(() => check));
        }
        throw x;
      }
    });

  const sortedHotels = useMemo(() => [...(result?.hotels ?? [])].sort((a, b) => a.priceFrom - b.priceFrom), [result]);
  const setRoom = (i: number, r: Partial<HotelRoomRequest>) => setQ((x) => ({ ...x, rooms: x.rooms.map((y, j) => (j === i ? { ...y, ...r } : y)) }));

  return (
    <div className="space-y-5">
      <Steps steps={STEPS} current={step} />
      <ErrorNote msg={err} />

      {step === 0 && (
        <Section title={tt('Where and when is your customer staying?')}>
          {!destinations ? (
            <Loading rows={2} />
          ) : destinations.length === 0 ? (
            <Note>{tt('No hotels are on sale right now.')}</Note>
          ) : (
            <form onSubmit={search} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label={tt('Destination')} required>
                  {(p) => (
                    <Select {...p} value={q.destination} onChange={(e) => setQ({ ...q, destination: e.target.value })}>
                      {destinations.map((d) => (
                        <option key={d.code} value={d.code}>
                          {d.name}, {d.countryName}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label={tt('Check-in')} required>
                  {(p) => <Input {...p} type="date" min={today} value={q.checkIn} onChange={(e) => setQ({ ...q, checkIn: e.target.value, checkOut: q.checkOut <= e.target.value ? addDays(e.target.value, 1) : q.checkOut })} />}
                </Field>
                <Field label={tt('Check-out')} required hint={nights > 0 ? tt('{0} night{1}', nights, nights === 1 ? '' : 's') : undefined}>
                  {(p) => <Input {...p} type="date" min={addDays(q.checkIn, 1)} value={q.checkOut} onChange={(e) => setQ({ ...q, checkOut: e.target.value })} />}
                </Field>
              </div>
              <div className="space-y-3">
                {q.rooms.map((r, i) => (
                  <fieldset key={i} className="flex flex-wrap items-end gap-3 rounded-lg bg-mist/60 p-3">
                    <legend className="sr-only">{tx('Room {0}', i + 1)}</legend>
                    <span className="w-16 pb-2.5 text-sm font-bold text-ink">{tx('Room {0}', i + 1)}</span>
                    <Field label={tt('Adults')} filter>
                      {(p) => (
                        <Select {...p} value={r.adults} onChange={(e) => setRoom(i, { adults: Number(e.target.value) })} className="w-20">
                          {Array.from({ length: MAX_ROOM_ADULTS }, (_, n) => (
                            <option key={n + 1}>{n + 1}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label={tt('Children')} filter>
                      {(p) => (
                        <Select {...p} value={r.childAges.length} onChange={(e) => { const n = Number(e.target.value); setRoom(i, { childAges: n > r.childAges.length ? [...r.childAges, ...Array(n - r.childAges.length).fill(8)] : r.childAges.slice(0, n) }); }} className="w-20">
                          {Array.from({ length: MAX_ROOM_CHILDREN + 1 }, (_, n) => (
                            <option key={n}>{n}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    {r.childAges.map((age, k) => (
                      <Field key={k} label={tt('Child {0} age', k + 1)} filter>
                        {(p) => (
                          <Select {...p} value={age} onChange={(e) => setRoom(i, { childAges: r.childAges.map((a, m) => (m === k ? Number(e.target.value) : a)) })} className="w-24">
                            {Array.from({ length: MAX_CHILD_AGE + 1 }, (_, n) => (
                              <option key={n} value={n}>
                                {n === 0 ? tt('Under 1') : n}
                              </option>
                            ))}
                          </Select>
                        )}
                      </Field>
                    ))}
                    {q.rooms.length > 1 && (
                      <Btn type="button" variant="ghost" size="sm" aria-label={tt('Remove room {0}', i + 1)} onClick={() => setQ({ ...q, rooms: q.rooms.filter((_, j) => j !== i) })}>
                        <X className="h-4 w-4" />
                      </Btn>
                    )}
                  </fieldset>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Btn type="button" variant="secondary" size="sm" disabled={q.rooms.length >= MAX_HOTEL_ROOMS} onClick={() => setQ({ ...q, rooms: [...q.rooms, { adults: 2, childAges: [] }] })}>
                  <Plus className="h-4 w-4" aria-hidden /> {tt('Add a room')}
                </Btn>
                <Btn type="submit" loading={busy}>
                  <BedDouble className="h-4 w-4" aria-hidden /> {tt('Search hotels')}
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
              {tx('{0} · {1} – {2} · {3} night{4} · {5} · whole stay, every room', <span className="font-bold text-ink">{result.destination?.name ?? q.destination}</span>, day(result.query.checkIn), day(result.query.checkOut), result.nights, result.nights === 1 ? '' : 's', roomsLabel(result.query.rooms))}
            </p>
            <Btn variant="secondary" size="sm" onClick={() => setStep(0)}>
              {tt('Change search')}
            </Btn>
          </div>
          {result.providerErrors.length > 0 && <Note tone="warning">{tt('One supplier didn’t answer; some hotels may be missing.')}</Note>}
          {sortedHotels.length === 0 ? (
            <Note>{tt('No rooms for this stay. Try other dates or fewer guests per room.')}</Note>
          ) : (
            <ul className="space-y-2">
              {sortedHotels.map((h) => (
                <li key={`${h.supplier}:${h.hotelId}`}>
                  <button type="button" disabled={busy} onClick={() => void openHotel(h)} className="flex w-full items-stretch gap-3 overflow-hidden rounded-xl border border-line bg-white text-left transition hover:border-brand-300">
                    {h.photo && <img src={h.photo} alt="" className="hidden w-32 object-cover sm:block" />}
                    <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-3 p-4">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 font-bold text-ink">
                          {h.name} <StarRow n={h.stars} />
                        </p>
                        <p className="text-sm text-ink-soft">
                          {h.area ? tt('{0}, ', h.area) : ''}
                          {h.city}
                          {h.guestRating !== null ? tt(' · {0}/10', h.guestRating.toFixed(1)) : ''}
                        </p>
                        <p className="mt-1 flex flex-wrap gap-1.5">
                          {h.freeCancellation && <Tag tone="success">{tt('Free cancellation')}</Tag>}
                          {h.testInventory && <Tag tone="warning">{tt('Test supplier')}</Tag>}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-ink-faint">{tt('from')}</p>
                        <p className="text-lg font-extrabold tabular-nums text-ink">{npr(h.priceFrom)}</p>
                        {(h.agencyCommission ?? 0) > 0 && <p className="text-xs font-semibold text-emerald-700">{tx('{0} commission', npr(h.agencyCommission!))}</p>}
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {step === 2 && hotel && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="flex items-center gap-2 text-lg font-bold text-ink">
                {hotel.hotel.name} <StarRow n={hotel.hotel.stars} />
              </p>
              <p className="text-sm text-ink-soft">
                {tx('{0} · check-in from {1}, check-out until {2}', hotel.hotel.address.toLowerCase().includes(hotel.hotel.city.toLowerCase()) ? hotel.hotel.address : tt('{0}, {1}', hotel.hotel.address, hotel.hotel.city), hotel.hotel.checkInFrom, hotel.hotel.checkOutUntil)}
              </p>
            </div>
            <Btn variant="secondary" size="sm" onClick={() => setStep(1)}>
              {tt('Other hotels')}
            </Btn>
          </div>
          {hotel.hotel.testInventory && <Note tone="warning">{tt('Test supplier: nothing is reserved at a real hotel.')}</Note>}
          {hotel.rates.length === 0 ? (
            <Note>{tt('No rooms left for this stay.')}</Note>
          ) : (
            <ul className="space-y-2">
              {[...hotel.rates]
                .sort((a, b) => a.price - b.price)
                .map((r) => (
                  <li key={r.offerId} className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-start">
                    <div>
                      <p className="font-bold text-ink">
                        {hotel.query.rooms.length > 1 ? tt('{0} × ', hotel.query.rooms.length) : ''}
                        {r.roomName}
                      </p>
                      <p className="text-sm text-ink-soft">
                        {r.beds ? tt('{0} · ', r.beds) : ''}
                        {r.boardLabel}
                      </p>
                      {r.payAtHotel && (
                        <p className="text-xs text-ink-faint">
                          {tx('+ {0} {1} city tax at the hotel', r.payAtHotel.currency, r.payAtHotel.amount)}
                        </p>
                      )}
                    </div>
                    <div className="text-sm">
                      <p className={cx('font-semibold', r.cancellation.freeUntil ? 'text-emerald-700' : 'text-ink')}>{r.refundable ? (r.cancellation.freeUntil ? tt('Free cancellation') : tt('Refundable with a charge')) : tt('Non-refundable')}</p>
                      <p className="text-xs text-ink-soft">{r.cancellation.summary[0]}</p>
                    </div>
                    <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                      <div className="text-right">
                        <p className="text-lg font-extrabold tabular-nums text-ink">{npr(r.price)}</p>
                        {(r.agencyCommission ?? 0) > 0 && <p className="text-xs font-semibold text-emerald-700">{tx('{0} commission', npr(r.agencyCommission!))}</p>}
                        {(r.agencyMarkup ?? 0) > 0 && <p className="text-xs text-ink-soft">{tx('Customer pays {0}', npr(r.customerPrice ?? r.price))}<Approx npr={r.customerPrice ?? r.price} /></p>}
                      </div>
                      <Btn size="sm" loading={busy} onClick={() => void chooseRate(r)}>
                        {tt('Choose')}
                      </Btn>
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </>
      )}

      {step === 3 && check && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            setStep(4);
          }}
        >
          {check.priceChanged && (
            <Note tone="warning" title={tt('The hotel changed the price')}>
              {tx('It was {0} when you searched; it’s now {1}.', npr(check.previousPrice), npr(check.rate.price))}
            </Note>
          )}
          <Section title={tt('Lead guest{0}', guests.length > 1 ? ' for each room' : '')} aside={<Btn type="button" variant="secondary" size="sm" onClick={() => setStep(2)}>{tt('Other rooms')}</Btn>}>
            <p className="mb-3 text-sm text-ink-soft">{tt('The hotel looks for this name at check-in, with a photo ID.')}</p>
            <div className="space-y-3">
              {guests.map((g, i) => {
                const upd = (v: Partial<typeof g>) => setGuests((list) => list.map((x, j) => (j === i ? { ...x, ...v } : x)));
                return (
                  <div key={i} className="grid gap-3 sm:grid-cols-[5rem_7rem_1fr_1fr] sm:items-end">
                    <span className="pb-2.5 text-sm font-bold text-ink">{tx('Room {0}', i + 1)}</span>
                    <Field label={tt('Title')} filter>
                      {(p) => (
                        <Select {...p} value={g.title} onChange={(e) => upd({ title: e.target.value })}>
                          {TITLES.map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label={tt('First name')} required error={issues[`rooms.${i}.leadGuest.firstName`]}>
                      {(p) => <Input {...p} autoComplete="off" required value={g.firstName} onChange={(e) => upd({ firstName: e.target.value })} />}
                    </Field>
                    <Field label={tt('Last name')} required error={issues[`rooms.${i}.leadGuest.lastName`]}>
                      {(p) => <Input {...p} autoComplete="off" required value={g.lastName} onChange={(e) => upd({ lastName: e.target.value })} />}
                    </Field>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-[10rem_1fr]">
              <Field label={tt('Nationality')} hint={tt('2-letter code')} error={issues.nationality}>
                {(p) => <Input {...p} maxLength={2} className="uppercase" value={nationality} onChange={(e) => setNationality(e.target.value)} />}
              </Field>
              <Field label={tt('Special requests')} hint={tt('Passed to the hotel; not guaranteed')} error={issues.specialRequests}>
                {(p) => <Input {...p} maxLength={500} value={requests} onChange={(e) => setRequests(e.target.value)} />}
              </Field>
            </div>
          </Section>
          <Section title={<CustomerTitle />} aside={<span className="text-xs text-ink-faint">{tt('The voucher goes to the customer’s email')}</span>}>
            <CustomerSection choice={cust} onChoice={setCust} contact={contact} onContact={setContact} errors={{ name: issues['contact.name'], email: issues['contact.email'], phone: issues['contact.phone'] }} />
          </Section>
          <div className="flex justify-end">
            <Btn type="submit">
              {tt('Review')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </form>
      )}

      {step === 4 && check && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title={tt('Stay')} aside={<Btn variant="ghost" size="sm" onClick={() => setStep(3)}>{tt('Edit')}</Btn>}>
              <p className="text-sm font-semibold text-ink">
                {check.hotel.name} · {check.hotel.city}
              </p>
              <p className="text-sm text-ink-soft">
                {tx('{0} – {1} · {2} night{3} · {4} × {5} · {6}', day(check.query.checkIn), day(check.query.checkOut), check.nights, check.nights === 1 ? '' : 's', check.query.rooms.length, check.rate.roomName, check.rate.boardLabel)}
              </p>
              <ul className="mt-2 text-sm text-ink-soft">
                {guests.map((g, i) => (
                  <li key={i}>
                    {tx('Room {0}: {1} {2} {3}', i + 1, g.title, g.firstName, g.lastName)}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-ink-soft">
                {contact.name} · {contact.email} · {contact.phone}
              </p>
            </Section>
            <Section title={tt('Cancellation')}>
              <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
                {check.rate.cancellation.summary.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </Section>
            <Note tone="info">{tt('You pay from your wallet; the room is confirmed with the hotel straight after. If it can’t be confirmed, the full amount goes back to your wallet.')}</Note>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title={tt('Price')}>
              <MoneyBreakdown money={rateMoney(check.rate)} />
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
