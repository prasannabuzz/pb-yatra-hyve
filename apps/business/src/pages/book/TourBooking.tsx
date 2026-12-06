/** Tours and activities for an agency's customer (6.5): choose a package, a departure and the party, travellers, review, then pay from the wallet. */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, MapPin, Mountain } from 'lucide-react';
import { MAX_TOUR_TRAVELLERS, TOUR_CHILD_UNDER_AGE, type B2bMoney, type TourCard, type TourPackageView, type TourQuote } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { ApiError, day, get, idempotencyKey, message, post, postOnce } from '../../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Select, Tag, cx } from '../../ui';
import { MoneyBreakdown, Section, Steps, emptyContact, issueMap, type Contact } from './parts';
import { CustomerSection, customerFields, noCustomer, type CustomerChoice, CustomerTitle } from './CustomerPicker';

import { tt, tx } from '../../i18n';
const STEPS = ['Choose a tour', 'Date and party', 'Travellers', 'Review and pay'];
const TITLES = { ADULT: ['Mr', 'Mrs', 'Ms', 'Miss', 'Dr'], CHILD: ['Mstr', 'Miss'] } as const;
type Traveller = { type: 'ADULT' | 'CHILD'; title: string; firstName: string; lastName: string; age: string };

export const quoteMoney = (q: TourQuote): B2bMoney => ({
  total: q.total,
  commission: q.agencyCommission ?? 0,
  net: Math.round((q.total - (q.agencyCommission ?? 0)) * 100) / 100,
  currency: 'NPR',
  agencyMarkup: q.agencyMarkup ?? 0,
  customerPrice: q.customerPrice ?? q.total,
});

export function TourBooking() {
  const nav = useNavigate();
  const [tours, setTours] = useState<TourCard[] | null>(null);
  const [tour, setTour] = useState<TourPackageView | null>(null);
  const [depId, setDepId] = useState('');
  const [party, setParty] = useState({ adults: 2, children: 0, guide: false });
  const [quote, setQuote] = useState<TourQuote | null>(null);
  const [travellers, setTravellers] = useState<Traveller[]>([]);
  const [contact, setContact] = useState<Contact>(emptyContact);
  const [cust, setCust] = useState<CustomerChoice>(noCustomer);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [key, setKey] = useState(idempotencyKey);

  useEffect(() => {
    get<{ tours: TourCard[] }>('/tours')
      .then((r) => setTours(r.tours))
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

  const open = (t: TourCard) =>
    run(async () => {
      const r = await get<{ tour: TourPackageView }>(`/tours/${encodeURIComponent(t.slug)}`);
      setTour(r.tour);
      setDepId(r.tour.departureList.find((d) => d.bookable)?.id ?? '');
      setQuote(null);
      setStep(1);
    });

  const dep = tour?.departureList.find((d) => d.id === depId) ?? null;
  // A fresh price whenever the date or party changes.
  useEffect(() => {
    if (step !== 1 || !dep) return;
    let live = true;
    setQuote(null);
    post<{ quote: TourQuote }>('/tours/quote', { departureId: dep.id, ...party })
      .then((r) => live && setQuote(r.quote))
      .catch((e) => live && setErr(message(e)));
    return () => {
      live = false;
    };
  }, [step, dep, party]);

  const toTravellers = () => {
    const want = [...Array(party.adults).fill('ADULT'), ...Array(party.children).fill('CHILD')] as ('ADULT' | 'CHILD')[];
    setTravellers((old) => want.map((type, i) => (old[i]?.type === type ? old[i] : { type, title: TITLES[type][0], firstName: '', lastName: '', age: '' })));
    setStep(2);
  };

  const book = () =>
    run(async () => {
      setIssues({});
      const { saveTravellers: _ignored, ...who } = customerFields(cust) as { saveTravellers?: boolean };
      try {
        const r = await postOnce<{ booking: { reference: string } }>(
          '/tours/bookings',
          {
            departureId: depId,
            travellers: travellers.map((t) => ({ type: t.type, title: t.title, firstName: t.firstName.trim(), lastName: t.lastName.trim(), ...(t.type === 'CHILD' ? { age: Number(t.age) } : {}) })),
            guide: party.guide,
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
        throw x;
      }
    });

  const max = tour ? Math.min(tour.maxTravellers, MAX_TOUR_TRAVELLERS, dep?.placesLeft ?? MAX_TOUR_TRAVELLERS) : 1;
  const count = (n: number, from: number) => Array.from({ length: Math.max(0, n - from + 1) }, (_, i) => from + i);

  return (
    <div className="space-y-5">
      <Steps steps={STEPS} current={step} />
      <ErrorNote msg={err} />

      {step === 0 &&
        (!tours ? (
          <Loading rows={3} />
        ) : tours.length === 0 ? (
          <Note>{tt('No tours are on sale right now.')}</Note>
        ) : (
          <ul className="space-y-2">
            {tours.map((t) => (
              <li key={t.code}>
                <button type="button" disabled={busy} onClick={() => void open(t)} className="flex w-full items-stretch gap-3 overflow-hidden rounded-xl border border-line bg-white text-left transition hover:border-brand-300">
                  {t.image ? <img src={t.image.url} alt="" className="hidden w-32 object-cover sm:block" /> : <span className="hidden w-32 place-items-center bg-brand-50 text-brand-600 sm:grid"><Mountain className="h-6 w-6" aria-hidden /></span>}
                  <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <p className="font-bold text-ink">{t.title}</p>
                      <p className="text-sm text-ink-soft">
                        <MapPin className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden />
                        {t.destination} · {t.categoryLabel} · {t.durationLabel} · {t.operatorName}
                      </p>
                      <p className="mt-1 flex flex-wrap gap-1.5">
                        {t.nextDeparture ? <Tag>{tx('Next {0}', day(t.nextDeparture))}</Tag> : <Tag tone="warning">{tt('No dates open')}</Tag>}
                        {t.sample && <Tag tone="warning">{tt('Sample tour')}</Tag>}
                      </p>
                    </div>
                    {t.fromPrice !== null && (
                      <div className="text-right">
                        <p className="text-xs text-ink-faint">{tt('from, per adult')}</p>
                        <p className="text-lg font-extrabold tabular-nums text-ink">{npr(t.fromPrice)}</p>
                        {(t.agencyCommissionFrom ?? 0) > 0 && <p className="text-xs font-semibold text-emerald-700">{tx('{0} commission', npr(t.agencyCommissionFrom!))}</p>}
                      </div>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        ))}

      {step === 1 && tour && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title={tour.title} aside={<Btn variant="secondary" size="sm" onClick={() => setStep(0)}>{tt('Other tours')}</Btn>}>
              <p className="text-sm text-ink-soft">
                {tx('{0} · {1} · {2} · run by {3} · meet at {4}', tour.categoryLabel, tour.destination, tour.durationLabel, tour.operatorName, tour.meetingPoint)}
              </p>
              <p className="mt-2 text-sm text-ink-soft">{tour.summary}</p>
              {tour.sample && <Note tone="warning">{tt('Sample tour: test inventory, not a real trip.')}</Note>}
              <p className="mt-3 text-xs text-ink-faint">{tx('Included: {0}', tour.inclusions.join(' · '))}</p>
            </Section>
            <Section title={tt('Date')}>
              {!tour.departureList.length ? (
                <Note>{tt('No departures are open.')}</Note>
              ) : (
                <ul role="radiogroup" aria-label={tt('Departures')} className="grid gap-2 sm:grid-cols-2">
                  {tour.departureList.map((d) => (
                    <li key={d.id}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={d.id === depId}
                        disabled={!d.bookable}
                        onClick={() => setDepId(d.id)}
                        className={cx('flex w-full justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm', d.id === depId ? 'border-brand-700 bg-brand-50 ring-1 ring-brand-700' : 'border-line bg-white hover:border-brand-300', !d.bookable && 'opacity-50')}
                      >
                        <span>
                          <span className="block font-bold text-ink">{day(d.date)}</span>
                          <span className="text-xs text-ink-faint">
                            {d.startTime} · {d.status !== 'OPEN' ? tt('Closed') : d.placesLeft === 0 ? tt('Full') : tt('{0} places left', d.placesLeft)}
                          </span>
                        </span>
                        <span className="text-right">
                          <span className="block font-bold tabular-nums text-ink">{npr(d.adultPrice)}</span>
                          {(d.agencyCommissionPerAdult ?? 0) > 0 && <span className="text-xs text-emerald-700">{tx('{0} comm.', npr(d.agencyCommissionPerAdult!))}</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            {dep && (
              <Section title={tt('Party')}>
                <div className="flex flex-wrap items-end gap-4">
                  <Field label={tt('Adults')} filter>
                    {(p) => (
                      <Select {...p} className="w-20" value={party.adults} onChange={(e) => setParty({ ...party, adults: Number(e.target.value), children: Math.min(party.children, max - Number(e.target.value)) })}>
                        {count(max, 1).map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  {dep.childPrice !== null && (
                    <Field label={tt('Children (under {0})', TOUR_CHILD_UNDER_AGE)} filter>
                      {(p) => (
                        <Select {...p} className="w-20" value={party.children} onChange={(e) => setParty({ ...party, children: Number(e.target.value) })}>
                          {count(max - party.adults, 0).map((n) => (
                            <option key={n}>{n}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                  )}
                  {tour.guide.available && (
                    <label className="flex items-center gap-2 pb-2.5 text-sm text-ink">
                      <input type="checkbox" checked={party.guide} onChange={(e) => setParty({ ...party, guide: e.target.checked })} /> {tx('Private guide (+{0})', npr(tour.guide.price ?? 0))}
                    </label>
                  )}
                </div>
                {dep.groupMinSize && dep.groupAdultPrice !== null && (
                  <p className="mt-3 text-xs text-ink-faint">
                    {tx('Groups of {0} or more pay {1} per adult.', dep.groupMinSize, npr(dep.groupAdultPrice))}
                  </p>
                )}
              </Section>
            )}
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title={tt('Price')}>
              {!quote ? (
                <Loading rows={2} />
              ) : (
                <>
                  <ul className="mb-3 space-y-1 text-sm text-ink-soft">
                    {quote.breakdown.map((b) => (
                      <li key={b.label} className="flex justify-between">
                        <span>
                          {b.label} × {b.count}
                        </span>
                        <span className="tabular-nums">{npr(b.amount)}</span>
                      </li>
                    ))}
                  </ul>
                  <MoneyBreakdown money={quoteMoney(quote)} />
                </>
              )}
            </Section>
            <Btn className="h-11 w-full" disabled={!quote} onClick={toTravellers}>
              {tt('Travellers')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </aside>
        </div>
      )}

      {step === 2 && tour && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            setStep(3);
          }}
        >
          <Section title={tt('Travellers')} aside={<Btn type="button" variant="secondary" size="sm" onClick={() => setStep(1)}>{tt('Date and party')}</Btn>}>
            <p className="mb-3 text-sm text-ink-soft">{tt('Names as on each traveller’s photo ID: the operator checks them at the meeting point.')}</p>
            <div className="space-y-3">
              {travellers.map((t, i) => {
                const upd = (v: Partial<Traveller>) => setTravellers((list) => list.map((x, j) => (j === i ? { ...x, ...v } : x)));
                return (
                  <div key={i} className="grid gap-3 sm:grid-cols-[5rem_7rem_1fr_1fr_5rem] sm:items-end">
                    <span className="pb-2.5 text-sm font-bold text-ink">{t.type === 'ADULT' ? tt('Adult') : tt('Child')}</span>
                    <Field label={tt('Title')} filter>
                      {(p) => (
                        <Select {...p} value={t.title} onChange={(e) => upd({ title: e.target.value })}>
                          {TITLES[t.type].map((x) => (
                            <option key={x}>{x}</option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label={tt('First name')} required error={issues[`travellers.${i}.firstName`]}>
                      {(p) => <Input {...p} autoComplete="off" required value={t.firstName} onChange={(e) => upd({ firstName: e.target.value })} />}
                    </Field>
                    <Field label={tt('Last name')} required error={issues[`travellers.${i}.lastName`]}>
                      {(p) => <Input {...p} autoComplete="off" required value={t.lastName} onChange={(e) => upd({ lastName: e.target.value })} />}
                    </Field>
                    {t.type === 'CHILD' ? (
                      <Field label={tt('Age')} required error={issues[`travellers.${i}.age`]}>
                        {(p) => <Input {...p} inputMode="numeric" maxLength={2} required value={t.age} onChange={(e) => upd({ age: e.target.value.replace(/\D/g, '') })} />}
                      </Field>
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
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

      {step === 3 && tour && dep && quote && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title={tt('Tour')} aside={<Btn variant="ghost" size="sm" onClick={() => setStep(2)}>{tt('Edit')}</Btn>}>
              <p className="text-sm font-semibold text-ink">{tour.title}</p>
              <p className="text-sm text-ink-soft">
                {tx('{0} at {1} · {2} · meet at {3}{4}', day(dep.date), dep.startTime, tour.durationLabel, tour.meetingPoint, party.guide ? tt(' · private guide') : '')}
              </p>
              <ul className="mt-2 text-sm text-ink-soft">
                {travellers.map((t, i) => (
                  <li key={i}>
                    {t.title} {t.firstName} {t.lastName}
                    {t.type === 'CHILD' ? tt(' (child, {0})', t.age) : ''}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-ink-soft">
                {contact.name} · {contact.email} · {contact.phone}
              </p>
            </Section>
            <Section title={tt('Cancellation')}>
              <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
                {tour.cancellation.summary.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </Section>
            <Note tone="info">{tt('The places are held while you pay from your wallet, then confirmed straight after.')}</Note>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title={tt('Price')}>
              <MoneyBreakdown money={quoteMoney(quote)} />
            </Section>
            <Btn className="h-11 w-full" loading={busy} onClick={() => void book()}>
              {tt('Hold places and continue to payment')}
            </Btn>
          </aside>
        </div>
      )}
    </div>
  );
}
