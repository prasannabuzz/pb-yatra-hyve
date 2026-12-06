/**
 * Travel insurance for an agency's customer (6.6): the trip (countries, dates, ages), a plan and its options, the
 * travellers, review, then pay from the wallet. `?for=REF` prefills from one of the agency's international flight or
 * tour bookings and links the policy to it.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, X } from 'lucide-react';
import {
  INSURANCE_MAX_AGE,
  INSURANCE_MAX_COUNTRIES,
  MAX_INSURED_TRAVELLERS,
  ageOn,
  insuranceDays,
  type B2bMoney,
  type InsurancePlanView,
  type InsurancePriceView,
  type InsuranceQuoteRequest,
  type InsuranceQuoteResponse,
  type InsuranceTripPrefill,
} from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { ApiError, day, get, idempotencyKey, message, post, postOnce } from '../../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Select, Tag, cx } from '../../ui';
import { MoneyBreakdown, Section, Steps, emptyContact, issueMap, type Contact } from './parts';
import { CustomerSection, customerFields, noCustomer, type CustomerChoice, CustomerTitle } from './CustomerPicker';

import { tt, tx } from '../../i18n';
const STEPS = ['Trip', 'Plan', 'Travellers', 'Review and pay'];
type Traveller = { title: string; firstName: string; lastName: string; dateOfBirth: string; number: string; country: string; expiry: string };
const titlesFor = (age: number) => (age >= 18 ? ['Mr', 'Mrs', 'Ms', 'Miss'] : ['Mstr', 'Miss']);
const today = () => new Date(Date.now() + 345 * 60_000).toISOString().slice(0, 10);
const plusDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const limit = (l: number | null, c: string) => (l === null ? 'Not covered' : `${c} ${l.toLocaleString('en-IN')}`);

const money = (price: number, commission: number | undefined): B2bMoney => ({
  total: price,
  commission: commission ?? 0,
  net: Math.round((price - (commission ?? 0)) * 100) / 100,
  currency: 'NPR',
  // No agency markup on insurance: the customer pays the premium as quoted.
  agencyMarkup: 0,
  customerPrice: price,
});

export function InsuranceBooking() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const linked = params.get('for');
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  const [trip, setTrip] = useState({ countries: [] as string[], startDate: plusDays(today(), 14), endDate: plusDays(today(), 21), ages: ['30'] });
  const [prefill, setPrefill] = useState<InsuranceTripPrefill | null>(null);
  const [result, setResult] = useState<InsuranceQuoteResponse | null>(null);
  const [plan, setPlan] = useState<InsurancePlanView | null>(null);
  const [options, setOptions] = useState<string[]>([]);
  const [price, setPrice] = useState<InsurancePriceView | null>(null);
  const [travellers, setTravellers] = useState<Traveller[]>([]);
  const [contact, setContact] = useState<Contact>(emptyContact);
  const [cust, setCust] = useState<CustomerChoice>(noCustomer);
  const [declared, setDeclared] = useState(false);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [key, setKey] = useState(idempotencyKey);

  useEffect(() => {
    get<{ countries: { code: string; name: string }[] }>('/insurance/countries')
      .then((r) => setCountries(r.countries))
      .catch((e) => setErr(message(e)));
  }, []);
  useEffect(() => {
    if (!linked) return;
    get<{ trip: InsuranceTripPrefill | null }>(`/insurance/trip/${encodeURIComponent(linked)}`)
      .then((r) => {
        setPrefill(r.trip);
        if (r.trip) setTrip({ countries: r.trip.countries, startDate: r.trip.startDate, endDate: r.trip.endDate, ages: r.trip.travellers.map((t) => (t.age === null ? '' : String(t.age))) });
      })
      .catch((e) => setErr(message(e)));
  }, [linked]);
  useEffect(() => {
    if (!plan) return;
    if (!options.length) return setPrice(null);
    let live = true;
    post<{ price: InsurancePriceView }>(`/insurance/offers/${encodeURIComponent(plan.offerId)}/price`, { options })
      .then((r) => live && setPrice(r.price))
      .catch((e) => live && setErr(message(e)));
    return () => {
      live = false;
    };
  }, [plan, options]);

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

  const name = (c: string) => countries.find((x) => x.code === c)?.name ?? c;
  const days = trip.endDate >= trip.startDate ? insuranceDays(trip.startDate, trip.endDate) : 0;
  const query: InsuranceQuoteRequest = { countries: trip.countries, startDate: trip.startDate, endDate: trip.endDate, ages: trip.ages.map(Number) };
  const abroad = !!result && result.zone !== 'NEPAL';

  const quote = (e: FormEvent) => {
    e.preventDefault();
    if (!trip.countries.length) return setErr('Add the countries the customer is visiting.');
    if (trip.ages.some((a) => a === '' || Number(a) > INSURANCE_MAX_AGE)) return setErr(`Enter each traveller’s age on the first day (0–${INSURANCE_MAX_AGE}).`);
    return run(async () => {
      setResult(await post<InsuranceQuoteResponse>('/insurance/quote', query));
      setPlan(null);
      setStep(1);
    });
  };

  const choose = (p: InsurancePlanView) => {
    setPlan(p);
    setOptions([]);
    setPrice(null);
    setTravellers((old) =>
      query.ages.map((age, i) => {
        if (old[i]) return old[i];
        const pre = prefill?.travellers[i];
        const title = pre && titlesFor(age).includes(pre.title) ? pre.title : titlesFor(age)[0];
        return { title, firstName: pre?.firstName ?? '', lastName: pre?.lastName ?? '', dateOfBirth: pre?.dateOfBirth ?? '', number: '', country: 'NP', expiry: '' };
      }),
    );
    setStep(2);
  };

  const review = (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    travellers.forEach((t, i) => {
      if (!t.dateOfBirth) found[`travellers.${i}.dateOfBirth`] = 'Enter the date of birth';
      else if (ageOn(t.dateOfBirth, query.startDate) !== query.ages[i]) found[`travellers.${i}.dateOfBirth`] = `Makes them ${ageOn(t.dateOfBirth, query.startDate)} on the first day; the quote is for ${query.ages[i]}`;
    });
    if (!declared) found.declaration = 'Confirm the declaration with your customer';
    setIssues(found);
    if (!Object.keys(found).length) setStep(3);
  };

  const book = () =>
    run(async () => {
      if (!plan) return;
      setIssues({});
      const { saveTravellers: _ignored, ...who } = customerFields(cust) as { saveTravellers?: boolean };
      try {
        const r = await postOnce<{ booking: { reference: string } }>(
          '/insurance/bookings',
          {
            offerId: plan.offerId,
            options,
            travellers: travellers.map((t) => ({
              title: t.title,
              firstName: t.firstName.trim(),
              lastName: t.lastName.trim(),
              dateOfBirth: t.dateOfBirth,
              nationality: 'NP',
              document: abroad ? { type: 'PASSPORT', number: t.number.replace(/[\s-]/g, '').toUpperCase(), country: t.country.trim().toUpperCase(), expiry: t.expiry } : null,
            })),
            declaration: true,
            contact,
            ...(linked && prefill ? { linkedReference: linked } : {}),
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

  const total = price?.price ?? plan?.price ?? 0;
  const commission = price ? price.agencyCommission : plan?.agencyCommission;

  return (
    <div className="space-y-5">
      <Steps steps={STEPS} current={step} />
      <ErrorNote msg={err} />
      {prefill && (
        <Note tone="info" title={tt('For booking {0}', prefill.reference)}>
          {tx('{0}. The policy is linked to that booking.{1}', prefill.label, prefill.existingPolicies.length ? tt(' It already has a policy: {0}.', prefill.existingPolicies.join(', ')) : '')}
        </Note>
      )}

      {step === 0 && (
        <form onSubmit={quote}>
          <Section title={tt('The trip')}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={tt('Countries visited')} filter hint={tt('Up to {0}', INSURANCE_MAX_COUNTRIES)}>
                {(p) => (
                  <Select
                    {...p}
                    value=""
                    disabled={trip.countries.length >= INSURANCE_MAX_COUNTRIES}
                    onChange={(e) => e.target.value && !trip.countries.includes(e.target.value) && setTrip({ ...trip, countries: [...trip.countries, e.target.value] })}
                  >
                    <option value="">{trip.countries.length ? tt('Add another country') : tt('Choose a country')}</option>
                    {countries.map((c) => (
                      <option key={c.code} value={c.code} disabled={trip.countries.includes(c.code)}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={tt('First day of cover')} filter>
                {(p) => <Input {...p} type="date" min={today()} value={trip.startDate} onChange={(e) => setTrip({ ...trip, startDate: e.target.value, endDate: trip.endDate < e.target.value ? e.target.value : trip.endDate })} />}
              </Field>
              <Field label={tt('Last day of cover')} filter hint={days > 0 ? tt('{0} day{1}', days, days === 1 ? '' : 's') : undefined}>
                {(p) => <Input {...p} type="date" min={trip.startDate} value={trip.endDate} onChange={(e) => setTrip({ ...trip, endDate: e.target.value })} />}
              </Field>
            </div>
            {!!trip.countries.length && (
              <ul className="mt-3 flex flex-wrap gap-2" aria-label={tt('Countries')}>
                {trip.countries.map((c) => (
                  <li key={c} className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-1 pl-3 pr-1 text-sm font-semibold text-brand-800">
                    {name(c)}
                    <button type="button" className="rounded-full p-1 hover:bg-brand-100" aria-label={tt('Remove {0}', name(c))} onClick={() => setTrip({ ...trip, countries: trip.countries.filter((x) => x !== c) })}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <fieldset className="mt-4">
              <legend className="mb-1.5 text-sm font-semibold text-ink">{tt('Travellers’ ages on the first day')}</legend>
              <div className="flex flex-wrap items-center gap-2">
                {trip.ages.map((a, i) => (
                  <span key={i} className="flex items-center gap-1">
                    <span className="w-16"><Input aria-label={tt('Traveller {0} age', i + 1)} inputMode="numeric" maxLength={2} className="text-center" value={a} onChange={(e) => setTrip({ ...trip, ages: trip.ages.map((x, j) => (j === i ? e.target.value.replace(/\D/g, '') : x)) })} /></span>
                    {trip.ages.length > 1 && (
                      <button type="button" className="rounded p-1 text-ink-faint hover:bg-mist" aria-label={tt('Remove traveller {0}', i + 1)} onClick={() => setTrip({ ...trip, ages: trip.ages.filter((_, j) => j !== i) })}>
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </span>
                ))}
                {trip.ages.length < MAX_INSURED_TRAVELLERS && (
                  <Btn type="button" variant="secondary" size="sm" onClick={() => setTrip({ ...trip, ages: [...trip.ages, ''] })}>
                    {tt('Add traveller')}
                  </Btn>
                )}
              </div>
            </fieldset>
            <div className="mt-4 flex justify-end">
              <Btn type="submit" loading={busy}>
                {tt('Get a quote')} <ArrowRight className="h-4 w-4" aria-hidden />
              </Btn>
            </div>
          </Section>
        </form>
      )}

      {step === 1 && result && (
        <Section title={tt('{0} · {1} days · {2} traveller{3}', result.zoneLabel, result.days, query.ages.length, query.ages.length === 1 ? '' : 's')} aside={<Btn variant="secondary" size="sm" onClick={() => setStep(0)}>{tt('Change trip')}</Btn>}>
          {result.plans.some((p) => p.testInventory) && <Note tone="warning">{tt('Test insurer: buying works end to end, but no real policy is issued.')}</Note>}
          {!!result.notOffered.length && <Note tone="warning">{result.notOffered.map((n) => `${n.planName}: ${n.reason}`).join(' ')}</Note>}
          {!result.plans.length ? (
            <Note>{tt('No plan covers this trip.')}</Note>
          ) : (
            <ul className="mt-3 grid gap-3 md:grid-cols-3">
              {result.plans.map((p) => {
                const med = p.covers.find((c) => c.code === 'MEDICAL');
                const evac = p.covers.find((c) => c.code === 'EVACUATION');
                return (
                  <li key={p.offerId} className="flex flex-col rounded-xl border border-line p-4">
                    <p className="font-bold text-ink">{p.name}</p>
                    <p className="text-xs text-ink-faint">{p.insurerName}</p>
                    <p className="mt-2 text-sm text-ink-soft">{p.summary}</p>
                    <dl className="mt-2 space-y-0.5 text-xs text-ink-soft">
                      {med && <div>{tx('Medical: {0}', limit(med.limit, med.currency))}</div>}
                      {evac && <div>{tx('Evacuation: {0}', limit(evac.limit, evac.currency))}</div>}
                      <div>{tx('Excess: {0}', p.excess ? tt('{0} {1}', p.excess.currency, p.excess.amount.toLocaleString('en-IN')) : tt('None'))}</div>
                    </dl>
                    <div className="mt-auto pt-3">
                      <MoneyBreakdown compact money={money(p.price, p.agencyCommission)} />
                      <Btn className="mt-2 w-full" onClick={() => choose(p)}>
                        {tt('Choose')}
                      </Btn>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      )}

      {step === 2 && plan && (
        <form className="space-y-5" onSubmit={review}>
          {!!plan.options.length && (
            <Section title={tt('Extra cover')} aside={<Btn type="button" variant="secondary" size="sm" onClick={() => setStep(1)}>{tt('Other plans')}</Btn>}>
              <div className="space-y-2">
                {plan.options.map((o) => (
                  <label key={o.code} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1" checked={options.includes(o.code)} onChange={(e) => setOptions((v) => (e.target.checked ? [...v, o.code] : v.filter((x) => x !== o.code)))} />
                    <span>
                      <span className="font-semibold text-ink">{o.label}</span> +{npr(o.price)}
                      <span className="block text-ink-soft">{o.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </Section>
          )}
          <Section title={tt('Travellers')}>
            <p className="mb-3 text-sm text-ink-soft">{abroad ? tt('Names and passports exactly as printed.') : tt('Names as on each traveller’s ID.')}</p>
            <div className="space-y-4">
              {travellers.map((t, i) => {
                const upd = (v: Partial<Traveller>) => setTravellers((list) => list.map((x, j) => (j === i ? { ...x, ...v } : x)));
                return (
                  <div key={i} className="space-y-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">
                      {tx('Traveller {0} · aged {1}', i + 1, query.ages[i])}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-[7rem_1fr_1fr_10rem]">
                      <Field label={tt('Title')} filter>
                        {(p) => (
                          <Select {...p} value={t.title} onChange={(e) => upd({ title: e.target.value })}>
                            {titlesFor(query.ages[i]).map((x) => (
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
                      <Field label={tt('Date of birth')} required error={issues[`travellers.${i}.dateOfBirth`]}>
                        {(p) => <Input {...p} type="date" required max={today()} value={t.dateOfBirth} onChange={(e) => upd({ dateOfBirth: e.target.value })} />}
                      </Field>
                    </div>
                    {abroad && (
                      <div className="grid gap-3 sm:grid-cols-[1fr_7rem_10rem]">
                        <Field label={tt('Passport number')} required error={issues[`travellers.${i}.document.number`]}>
                          {(p) => <Input {...p} autoComplete="off" required className="uppercase" value={t.number} onChange={(e) => upd({ number: e.target.value })} />}
                        </Field>
                        <Field label={tt('Issued by')} required error={issues[`travellers.${i}.document.country`]}>
                          {(p) => <Input {...p} maxLength={2} required className="uppercase" value={t.country} onChange={(e) => upd({ country: e.target.value })} />}
                        </Field>
                        <Field label={tt('Expiry')} required error={issues[`travellers.${i}.document.expiry`] ?? issues[`travellers.${i}.document`]}>
                          {(p) => <Input {...p} type="date" required min={query.endDate} value={t.expiry} onChange={(e) => upd({ expiry: e.target.value })} />}
                        </Field>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Section>
          <Section title={<CustomerTitle />} aside={<span className="text-xs text-ink-faint">{tt('The policy goes to the customer’s email')}</span>}>
            <CustomerSection choice={cust} onChoice={setCust} contact={contact} onContact={setContact} errors={{ name: issues['contact.name'], email: issues['contact.email'], phone: issues['contact.phone'] }} />
          </Section>
          <label className="flex items-start gap-2 text-sm text-ink">
            <input type="checkbox" className="mt-1" checked={declared} onChange={(e) => setDeclared(e.target.checked)} />
            <span>
              {tx('My customer confirms every traveller lives in Nepal and is fit to travel, and understands that pre-existing medical conditions are not covered.{0}', issues.declaration && <span className="block font-semibold text-rhodo-600">{issues.declaration}</span>)}
            </span>
          </label>
          <div className="flex justify-end">
            <Btn type="submit">
              {tt('Review')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </form>
      )}

      {step === 3 && plan && result && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title={tt('Policy')} aside={<Btn variant="ghost" size="sm" onClick={() => setStep(2)}>{tt('Edit')}</Btn>}>
              <p className="text-sm font-semibold text-ink">
                {plan.name} · {plan.insurerName} {plan.testInventory && <Tag tone="warning">{tt('Test insurer')}</Tag>}
              </p>
              <p className="text-sm text-ink-soft">
                {tx('{0}: {1} · {2} to {3} ({4} days)', result.zoneLabel, result.countries.map((c) => c.name).join(', '), day(query.startDate), day(query.endDate), result.days)}
              </p>
              {!!options.length && <p className="text-sm text-ink-soft">{tx('Extra cover: {0}', plan.options.filter((o) => options.includes(o.code)).map((o) => o.label).join(', '))}</p>}
              <ul className="mt-2 text-sm text-ink-soft">
                {travellers.map((t, i) => (
                  <li key={i}>
                    {tx('{0} {1} {2} · born {3}', t.title, t.firstName, t.lastName, day(t.dateOfBirth))}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-ink-soft">
                {contact.name} · {contact.email} · {contact.phone}
              </p>
            </Section>
            <Section title={tt('Cancellation')}>
              <p className="text-sm text-ink-soft">{tx('Within {0} days of issue and before the trip starts: full premium refunded, our service fee kept. After that the policy can’t be cancelled.', plan.freeLookDays)}</p>
            </Section>
            <Note tone="info">{tt('You pay from your wallet; the insurer issues the policy straight after.')}</Note>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title={tt('Price')}>
              <MoneyBreakdown money={money(total, commission)} />
            </Section>
            <Btn className={cx('h-11 w-full')} loading={busy} onClick={() => void book()}>
              {tt('Continue to payment')}
            </Btn>
          </aside>
        </div>
      )}

      {step === 0 && !countries.length && !err && <Loading rows={1} />}
    </div>
  );
}
