/** Hotels for an agency's customer (6.4): search, choose a hotel and a room, lead guests, review, then pay from the wallet. */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, BedDouble, Plus, Star, X } from 'lucide-react';
import { HOTEL_MAX_NIGHTS, MAX_CHILD_AGE, MAX_HOTEL_ROOMS, MAX_ROOM_ADULTS, MAX_ROOM_CHILDREN, hotelNights, roomsLabel, type B2bMoney, type HotelDestination, type HotelRateCheck, type HotelRateView, type HotelRatesResponse, type HotelRoomRequest, type HotelSearchRequest, type HotelSearchResponse, type HotelSummaryView } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { ApiError, day, get, idempotencyKey, message, nepalToday, post, postOnce } from '../../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Select, Tag, cx } from '../../ui';
import { MoneyBreakdown, Section, Steps, emptyContact, issueMap, type Contact } from './parts';
import { CustomerSection, customerFields, noCustomer, type CustomerChoice } from './CustomerPicker';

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
    <span className="inline-flex text-amber-500" role="img" aria-label={`${n}-star`}>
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
        <Section title="Where and when is your customer staying?">
          {!destinations ? (
            <Loading rows={2} />
          ) : destinations.length === 0 ? (
            <Note>No hotels are on sale right now.</Note>
          ) : (
            <form onSubmit={search} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Destination" required>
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
                <Field label="Check-in" required>
                  {(p) => <Input {...p} type="date" min={today} value={q.checkIn} onChange={(e) => setQ({ ...q, checkIn: e.target.value, checkOut: q.checkOut <= e.target.value ? addDays(e.target.value, 1) : q.checkOut })} />}
                </Field>
                <Field label="Check-out" required hint={nights > 0 ? `${nights} night${nights === 1 ? '' : 's'}` : undefined}>
                  {(p) => <Input {...p} type="date" min={addDays(q.checkIn, 1)} value={q.checkOut} onChange={(e) => setQ({ ...q, checkOut: e.target.value })} />}
                </Field>
              </div>
              <div className="space-y-3">
                {q.rooms.map((r, i) => (
                  <fieldset key={i} className="flex flex-wrap items-end gap-3 rounded-lg bg-mist/60 p-3">
                    <legend className="sr-only">Room {i + 1}</legend>
                    <span className="w-16 pb-2.5 text-sm font-bold text-ink">Room {i + 1}</span>
                    <Field label="Adults" filter>
                      {(p) => (
                        <Select {...p} value={r.adults} onChange={(e) => setRoom(i, { adults: Number(e.target.value) })} className="w-20">
                          {Array.from({ length: MAX_ROOM_ADULTS }, (_, n) => (
                            <option key={n + 1}>{n + 1}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label="Children" filter>
                      {(p) => (
                        <Select {...p} value={r.childAges.length} onChange={(e) => { const n = Number(e.target.value); setRoom(i, { childAges: n > r.childAges.length ? [...r.childAges, ...Array(n - r.childAges.length).fill(8)] : r.childAges.slice(0, n) }); }} className="w-20">
                          {Array.from({ length: MAX_ROOM_CHILDREN + 1 }, (_, n) => (
                            <option key={n}>{n}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    {r.childAges.map((age, k) => (
                      <Field key={k} label={`Child ${k + 1} age`} filter>
                        {(p) => (
                          <Select {...p} value={age} onChange={(e) => setRoom(i, { childAges: r.childAges.map((a, m) => (m === k ? Number(e.target.value) : a)) })} className="w-24">
                            {Array.from({ length: MAX_CHILD_AGE + 1 }, (_, n) => (
                              <option key={n} value={n}>
                                {n === 0 ? 'Under 1' : n}
                              </option>
                            ))}
                          </Select>
                        )}
                      </Field>
                    ))}
                    {q.rooms.length > 1 && (
                      <Btn type="button" variant="ghost" size="sm" aria-label={`Remove room ${i + 1}`} onClick={() => setQ({ ...q, rooms: q.rooms.filter((_, j) => j !== i) })}>
                        <X className="h-4 w-4" />
                      </Btn>
                    )}
                  </fieldset>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Btn type="button" variant="secondary" size="sm" disabled={q.rooms.length >= MAX_HOTEL_ROOMS} onClick={() => setQ({ ...q, rooms: [...q.rooms, { adults: 2, childAges: [] }] })}>
                  <Plus className="h-4 w-4" aria-hidden /> Add a room
                </Btn>
                <Btn type="submit" loading={busy}>
                  <BedDouble className="h-4 w-4" aria-hidden /> Search hotels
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
              <span className="font-bold text-ink">{result.destination?.name ?? q.destination}</span> · {day(result.query.checkIn)} – {day(result.query.checkOut)} · {result.nights} night{result.nights === 1 ? '' : 's'} · {roomsLabel(result.query.rooms)} · whole stay, every room
            </p>
            <Btn variant="secondary" size="sm" onClick={() => setStep(0)}>
              Change search
            </Btn>
          </div>
          {result.providerErrors.length > 0 && <Note tone="warning">One supplier didn’t answer; some hotels may be missing.</Note>}
          {sortedHotels.length === 0 ? (
            <Note>No rooms for this stay. Try other dates or fewer guests per room.</Note>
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
                          {h.area ? `${h.area}, ` : ''}
                          {h.city}
                          {h.guestRating !== null ? ` · ${h.guestRating.toFixed(1)}/10` : ''}
                        </p>
                        <p className="mt-1 flex flex-wrap gap-1.5">
                          {h.freeCancellation && <Tag tone="success">Free cancellation</Tag>}
                          {h.testInventory && <Tag tone="warning">Test supplier</Tag>}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-ink-faint">from</p>
                        <p className="text-lg font-extrabold tabular-nums text-ink">{npr(h.priceFrom)}</p>
                        {(h.agencyCommission ?? 0) > 0 && <p className="text-xs font-semibold text-emerald-700">{npr(h.agencyCommission!)} commission</p>}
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
                {hotel.hotel.address.toLowerCase().includes(hotel.hotel.city.toLowerCase()) ? hotel.hotel.address : `${hotel.hotel.address}, ${hotel.hotel.city}`} · check-in from {hotel.hotel.checkInFrom}, check-out until {hotel.hotel.checkOutUntil}
              </p>
            </div>
            <Btn variant="secondary" size="sm" onClick={() => setStep(1)}>
              Other hotels
            </Btn>
          </div>
          {hotel.hotel.testInventory && <Note tone="warning">Test supplier: nothing is reserved at a real hotel.</Note>}
          {hotel.rates.length === 0 ? (
            <Note>No rooms left for this stay.</Note>
          ) : (
            <ul className="space-y-2">
              {[...hotel.rates]
                .sort((a, b) => a.price - b.price)
                .map((r) => (
                  <li key={r.offerId} className="grid gap-3 rounded-xl border border-line bg-white p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-start">
                    <div>
                      <p className="font-bold text-ink">
                        {hotel.query.rooms.length > 1 ? `${hotel.query.rooms.length} × ` : ''}
                        {r.roomName}
                      </p>
                      <p className="text-sm text-ink-soft">
                        {r.beds ? `${r.beds} · ` : ''}
                        {r.boardLabel}
                      </p>
                      {r.payAtHotel && (
                        <p className="text-xs text-ink-faint">
                          + {r.payAtHotel.currency} {r.payAtHotel.amount} city tax at the hotel
                        </p>
                      )}
                    </div>
                    <div className="text-sm">
                      <p className={cx('font-semibold', r.cancellation.freeUntil ? 'text-emerald-700' : 'text-ink')}>{r.refundable ? (r.cancellation.freeUntil ? 'Free cancellation' : 'Refundable with a charge') : 'Non-refundable'}</p>
                      <p className="text-xs text-ink-soft">{r.cancellation.summary[0]}</p>
                    </div>
                    <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                      <div className="text-right">
                        <p className="text-lg font-extrabold tabular-nums text-ink">{npr(r.price)}</p>
                        {(r.agencyCommission ?? 0) > 0 && <p className="text-xs font-semibold text-emerald-700">{npr(r.agencyCommission!)} commission</p>}
                        {(r.agencyMarkup ?? 0) > 0 && <p className="text-xs text-ink-soft">Customer pays {npr(r.customerPrice ?? r.price)}</p>}
                      </div>
                      <Btn size="sm" loading={busy} onClick={() => void chooseRate(r)}>
                        Choose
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
            <Note tone="warning" title="The hotel changed the price">
              It was {npr(check.previousPrice)} when you searched; it’s now {npr(check.rate.price)}.
            </Note>
          )}
          <Section title={`Lead guest${guests.length > 1 ? ' for each room' : ''}`} aside={<Btn type="button" variant="secondary" size="sm" onClick={() => setStep(2)}>Other rooms</Btn>}>
            <p className="mb-3 text-sm text-ink-soft">The hotel looks for this name at check-in, with a photo ID.</p>
            <div className="space-y-3">
              {guests.map((g, i) => {
                const upd = (v: Partial<typeof g>) => setGuests((list) => list.map((x, j) => (j === i ? { ...x, ...v } : x)));
                return (
                  <div key={i} className="grid gap-3 sm:grid-cols-[5rem_7rem_1fr_1fr] sm:items-end">
                    <span className="pb-2.5 text-sm font-bold text-ink">Room {i + 1}</span>
                    <Field label="Title" filter>
                      {(p) => (
                        <Select {...p} value={g.title} onChange={(e) => upd({ title: e.target.value })}>
                          {TITLES.map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label="First name" required error={issues[`rooms.${i}.leadGuest.firstName`]}>
                      {(p) => <Input {...p} autoComplete="off" required value={g.firstName} onChange={(e) => upd({ firstName: e.target.value })} />}
                    </Field>
                    <Field label="Last name" required error={issues[`rooms.${i}.leadGuest.lastName`]}>
                      {(p) => <Input {...p} autoComplete="off" required value={g.lastName} onChange={(e) => upd({ lastName: e.target.value })} />}
                    </Field>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-[10rem_1fr]">
              <Field label="Nationality" hint="2-letter code" error={issues.nationality}>
                {(p) => <Input {...p} maxLength={2} className="uppercase" value={nationality} onChange={(e) => setNationality(e.target.value)} />}
              </Field>
              <Field label="Special requests" hint="Passed to the hotel; not guaranteed" error={issues.specialRequests}>
                {(p) => <Input {...p} maxLength={500} value={requests} onChange={(e) => setRequests(e.target.value)} />}
              </Field>
            </div>
          </Section>
          <Section title="Your customer" aside={<span className="text-xs text-ink-faint">The voucher goes to the customer’s email</span>}>
            <CustomerSection choice={cust} onChoice={setCust} contact={contact} onContact={setContact} errors={{ name: issues['contact.name'], email: issues['contact.email'], phone: issues['contact.phone'] }} />
          </Section>
          <div className="flex justify-end">
            <Btn type="submit">
              Review <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </form>
      )}

      {step === 4 && check && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title="Stay" aside={<Btn variant="ghost" size="sm" onClick={() => setStep(3)}>Edit</Btn>}>
              <p className="text-sm font-semibold text-ink">
                {check.hotel.name} · {check.hotel.city}
              </p>
              <p className="text-sm text-ink-soft">
                {day(check.query.checkIn)} – {day(check.query.checkOut)} · {check.nights} night{check.nights === 1 ? '' : 's'} · {check.query.rooms.length} × {check.rate.roomName} · {check.rate.boardLabel}
              </p>
              <ul className="mt-2 text-sm text-ink-soft">
                {guests.map((g, i) => (
                  <li key={i}>
                    Room {i + 1}: {g.title} {g.firstName} {g.lastName}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-ink-soft">
                {contact.name} · {contact.email} · {contact.phone}
              </p>
            </Section>
            <Section title="Cancellation">
              <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
                {check.rate.cancellation.summary.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </Section>
            <Note tone="info">You pay from your wallet; the room is confirmed with the hotel straight after. If it can’t be confirmed, the full amount goes back to your wallet.</Note>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title="Price">
              <MoneyBreakdown money={rateMoney(check.rate)} />
            </Section>
            <Btn className="h-11 w-full" loading={busy} onClick={() => void book()}>
              Book and continue to payment
            </Btn>
          </aside>
        </div>
      )}
    </div>
  );
}
