import { useState, type InputHTMLAttributes } from 'react';
import { Globe2 } from 'lucide-react';
import { FX_CURRENCY_NAMES, type MarketCurrency } from '@yatrahyve/shared';
import { cx } from '@yatrahyve/ui';
import { chooseCurrency, chooseMarket, useMarket } from '../lib/market';
import { dateLocale, tt, tx } from '../lib/i18n';
import { Button, Field, Input, Modal, Select } from './ui';

/** Markets and display currencies on the consumer site (7.2). */

const currencyName = (c: MarketCurrency) => (c === 'NPR' ? tt('Nepali rupee') : tt(FX_CURRENCY_NAMES[c]));

/**
 * The approximate amount of a rupee price in the visitor's currency, as a small line under it. Nothing when the
 * visitor sees rupees. Screen readers hear "about USD 144".
 */
export function Approx({ npr, className }: { npr: number | null | undefined; className?: string }) {
  const { approx } = useMarket();
  const a = approx(npr);
  if (!a) return null;
  return (
    <span className={cx('block text-xs font-medium text-ink-faint', className)} title={tt('Approximate: you pay in Nepali rupees')}>
      <span aria-hidden>≈ {a}</span>
      <span className="sr-only">{tt('about {0}', a)}</span>
    </span>
  );
}

/** Where a payment is made: the charge is in rupees; the other currency is only a guide. */
export function ChargeNote({ className }: { className?: string }) {
  const { rate } = useMarket();
  if (!rate) return null;
  return (
    <p className={cx('text-xs text-ink-soft', className)}>
      {tt('You pay in Nepali rupees (NPR). Amounts in {0} are approximate, at YatraHyve’s rate of {1}; your bank or wallet may convert at a different rate.', rate.currency, new Date(rate.asOf).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }))}
    </p>
  );
}

/**
 * Country and currency. Shown when there is a choice to make: more than one market, or a market with more than
 * one currency that can be shown now.
 */
export function MarketPicker({ className, tone = 'dark' }: { className?: string; tone?: 'dark' | 'light' }) {
  const { markets, market, currency, currencies } = useMarket();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(market.code);
  const [cur, setCur] = useState<MarketCurrency>(currency);
  if (markets.length < 2 && currencies.length < 2) return null;
  const pending = markets.find((m) => m.code === code) ?? market;
  const pendingCurrencies = pending.code === market.code ? currencies : null;

  const openDialog = () => {
    setCode(market.code);
    setCur(currency);
    setOpen(true);
  };
  const save = () => {
    setOpen(false);
    if (code !== market.code) chooseMarket(code);
    else if (cur !== currency) chooseCurrency(cur);
  };

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className={cx(
          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-sm font-semibold',
          tone === 'light' ? 'text-brand-200 hover:text-white' : 'text-ink-soft hover:bg-mist hover:text-ink',
          className,
        )}
        aria-label={tt('Country and currency: {0}, {1}. Change', market.name, currency)}
      >
        <Globe2 className="h-4 w-4" aria-hidden />
        <span aria-hidden>
          {market.code} · {currency}
        </span>
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={tt('Country and currency')}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {tt('Cancel')}
            </Button>
            <Button onClick={save}>{tt('Save')}</Button>
          </div>
        }
      >
        <div className="space-y-4">
          {markets.length > 1 && (
            <Field label={tt('Country')} htmlFor="mk-country" hint={tt('Sets the payment methods, phone format and legal terms that apply to you.')}>
              <Select id="mk-country" value={code} onChange={(e) => setCode(e.target.value)}>
                {markets.map((m) => (
                  <option key={m.code} value={m.code}>
                    {tt(m.name)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {pendingCurrencies ? (
            pendingCurrencies.length > 1 && (
              <Field label={tt('Show prices in')} htmlFor="mk-currency">
                <Select id="mk-currency" value={cur} onChange={(e) => setCur(e.target.value as MarketCurrency)}>
                  {pendingCurrencies.map((c) => (
                    <option key={c} value={c}>
                      {c} · {currencyName(c)}
                    </option>
                  ))}
                </Select>
              </Field>
            )
          ) : (
            <p className="text-sm text-ink-soft">{tx('Prices will be shown in {0}’s currency; you can change it here afterwards.', pending.name)}</p>
          )}
          <p className="rounded-xl bg-mist px-3 py-2 text-xs text-ink-soft">{tt('You always pay in Nepali rupees (NPR). Other currencies are shown as an approximate guide, at YatraHyve’s exchange rate.')}</p>
        </div>
      </Modal>
    </>
  );
}

/** A phone field's placeholder for the visitor's market. */
export function usePhoneExample() {
  return useMarket().phoneExample;
}

/** A mobile number field with the visitor's market's example as its placeholder. */
export function PhoneInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'placeholder'> & { invalid?: boolean }) {
  return <Input {...props} placeholder={usePhoneExample()} />;
}
