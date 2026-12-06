/** Travel eSIM for an agency's customer (6.2): destination, plan, how many, customer, review, then pay from the wallet. */
import { Approx } from '../../display-currency';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Minus, Plus, Smartphone } from 'lucide-react';
import { MAX_ESIMS_PER_BOOKING, type B2bMoney, type EsimDestination, type EsimPackageView, type EsimSearchResponse } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { ApiError, get, idempotencyKey, message, post, postOnce } from '../../api';
import { Btn, ErrorNote, Field, Loading, Note, Select, Tag } from '../../ui';
import { MoneyBreakdown, Section, Steps, emptyContact, issueMap, type Contact } from './parts';
import { CustomerSection, customerFields, noCustomer, type CustomerChoice, CustomerTitle } from './CustomerPicker';

import { tt, tx } from '../../i18n';
const STEPS = ['Destination', 'Choose a plan', 'Customer', 'Review and pay'];
const KIND = { LOCAL: 'Country', REGIONAL: 'Region', GLOBAL: 'Worldwide' } as const;

export function EsimBooking() {
  const nav = useNavigate();
  const [destinations, setDestinations] = useState<EsimDestination[] | null>(null);
  const [destination, setDestination] = useState('');
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<EsimSearchResponse | null>(null);
  const [pkg, setPkg] = useState<EsimPackageView | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [contact, setContact] = useState<Contact>(emptyContact);
  const [cust, setCust] = useState<CustomerChoice>(noCustomer);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [quote, setQuote] = useState<B2bMoney | null>(null);
  const [key, setKey] = useState(idempotencyKey);

  useEffect(() => {
    get<{ destinations: EsimDestination[] }>('/esim/destinations')
      .then((r) => {
        setDestinations(r.destinations);
        setDestination((d) => d || r.destinations[0]?.code || '');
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

  const search = (e?: FormEvent) => {
    e?.preventDefault();
    return run(async () => {
      setResult(await get<EsimSearchResponse>(`/esim/packages?${new URLSearchParams({ destination })}`));
      setPkg(null);
      setStep(1);
    });
  };

  const toReview = () =>
    run(async () => {
      setQuote((await post<{ quote: B2bMoney }>('/esim/quote', { packageId: pkg!.id, quantity })).quote);
      setStep(3);
    });

  const book = () =>
    run(async () => {
      setIssues({});
      // eSIMs have no travellers to save.
      const { saveTravellers: _ignored, ...who } = customerFields(cust) as { saveTravellers?: boolean };
      try {
        const r = await postOnce<{ booking: { reference: string } }>('/esim/bookings', { packageId: pkg!.id, quantity, contact, ...who }, key);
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

  const grouped = useMemo(() => {
    const by: Record<string, EsimDestination[]> = {};
    for (const d of destinations ?? []) (by[KIND[d.kind]] ??= []).push(d);
    return by;
  }, [destinations]);
  const sorted = useMemo(() => [...(result?.packages ?? [])].sort((a, b) => a.price - b.price), [result]);

  return (
    <div className="space-y-5">
      <Steps steps={STEPS} current={step} />
      <ErrorNote msg={err} />

      {step === 0 && (
        <Section title={tt('Where is your customer travelling?')}>
          {!destinations ? (
            <Loading rows={2} />
          ) : destinations.length === 0 ? (
            <Note>{tt('No eSIM plans are on sale right now.')}</Note>
          ) : (
            <form onSubmit={search} className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
              <Field label={tt('Destination')} required>
                {(p) => (
                  <Select {...p} value={destination} onChange={(e) => setDestination(e.target.value)}>
                    {Object.entries(grouped).map(([label, list]) => (
                      <optgroup key={label} label={label}>
                        {list.map((d) => (
                          <option key={d.code} value={d.code}>
                            {tx('{0} · from {1}', d.name, npr(d.priceFrom))}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </Select>
                )}
              </Field>
              <div className="flex items-end">
                <Btn type="submit" loading={busy} className="h-11 w-full">
                  <Smartphone className="h-4 w-4" aria-hidden /> {tt('Show plans')}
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
              {tx('eSIM plans for {0} · prices per eSIM', <span className="font-bold text-ink">{result.destination?.name ?? destination}</span>)}
            </p>
            <Btn variant="secondary" size="sm" onClick={() => setStep(0)}>
              {tt('Change destination')}
            </Btn>
          </div>
          {sorted.length === 0 ? (
            <Note>{tt('No plans for this destination. Try a regional plan.')}</Note>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {sorted.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => (setPkg(p), setQuantity(1), setStep(2))}
                    className="flex w-full items-start justify-between gap-3 rounded-xl border border-line bg-white p-4 text-left transition hover:border-brand-300"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-ink">
                        {tx('{0} · {1} days', p.dataLabel, p.validityDays)}
                      </p>
                      <p className="truncate text-sm text-ink-soft">
                        {p.operatorName} · {p.kind === 'LOCAL' ? p.destinationName : tt('{0}, {1} countries', p.destinationName, p.countries.length)}
                      </p>
                      <p className="mt-1 flex flex-wrap gap-1.5">
                        {p.unlimited && <Tag tone="info">{tt('Unlimited')}</Tag>}
                        {p.kyc && <Tag tone="warning">{tt('ID check')}</Tag>}
                        {p.testInventory && <Tag tone="warning">{tt('Test supplier')}</Tag>}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-lg font-extrabold tabular-nums text-ink">{npr(p.price)}</p>
                      {(p.agencyCommission ?? 0) > 0 && <p className="text-xs font-semibold text-emerald-700">{tx('{0} commission', npr(p.agencyCommission!))}</p>}
                      {(p.agencyMarkup ?? 0) > 0 && <p className="text-xs text-ink-soft">{tx('Customer pays {0}', npr(p.price + p.agencyMarkup!))}<Approx npr={p.price + p.agencyMarkup!} /></p>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {step === 2 && pkg && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void toReview();
          }}
        >
          <Section title={tt('{0} · {1} days · {2}', pkg.dataLabel, pkg.validityDays, pkg.destinationName)} aside={<Btn type="button" variant="secondary" size="sm" onClick={() => setStep(1)}>{tt('Other plans')}</Btn>}>
            <p className="mb-3 text-sm text-ink-soft">{tt('One eSIM per phone. Each comes with its own QR code.')}</p>
            <div className="flex items-center gap-3">
              <Btn type="button" variant="secondary" size="sm" aria-label={tt('One fewer')} disabled={quantity <= 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))}>
                <Minus className="h-4 w-4" />
              </Btn>
              <output className="min-w-8 text-center text-xl font-extrabold tabular-nums text-ink" aria-label={tt('Number of eSIMs')}>
                {quantity}
              </output>
              <Btn type="button" variant="secondary" size="sm" aria-label={tt('One more')} disabled={quantity >= MAX_ESIMS_PER_BOOKING} onClick={() => setQuantity((q) => Math.min(MAX_ESIMS_PER_BOOKING, q + 1))}>
                <Plus className="h-4 w-4" />
              </Btn>
              <span className="text-sm text-ink-faint">
                {tx('{0} · up to {1}', npr(pkg.price * quantity), MAX_ESIMS_PER_BOOKING)}
              </span>
            </div>
          </Section>
          <Section title={<CustomerTitle />} aside={<span className="text-xs text-ink-faint">{tt('The QR code goes to the customer’s email')}</span>}>
            <CustomerSection choice={cust} onChoice={setCust} contact={contact} onContact={setContact} errors={{ name: issues['contact.name'], email: issues['contact.email'], phone: issues['contact.phone'] }} />
          </Section>
          <div className="flex justify-end">
            <Btn type="submit" loading={busy}>
              {tt('Review')} <ArrowRight className="h-4 w-4" aria-hidden />
            </Btn>
          </div>
        </form>
      )}

      {step === 3 && pkg && quote && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Section title="eSIM" aside={<Btn variant="ghost" size="sm" onClick={() => setStep(2)}>{tt('Edit')}</Btn>}>
              <p className="text-sm font-semibold text-ink">
                {tx('{0} × {1}, {2} days · {3}', quantity, pkg.dataLabel, pkg.validityDays, pkg.destinationName)}
              </p>
              <p className="text-sm text-ink-soft">{pkg.operatorName}</p>
              <p className="mt-3 text-sm text-ink-soft">
                {contact.name} · {contact.email} · {contact.phone}
              </p>
            </Section>
            <Note tone="info">{tt('Once delivered, an eSIM can’t be cancelled or refunded. If it can’t be delivered, the full amount goes back to your wallet.')}</Note>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <Section title={tt('Price')}>
              <MoneyBreakdown money={quote} />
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
