/** Home for an approved agency: shortcuts to book and to its bookings, its wallet, and the agency. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Building2, Bus, ListChecks, Plane, Wallet } from 'lucide-react';
import type { AgencyWalletView, WalletSummary } from '@yatrahyve/shared';
import { npr } from '@yatrahyve/ui';
import { get, message } from '../api';
import { useBusiness } from '../context';
import { ErrorNote, KV, Loading, Panel } from '../ui';

function WalletPanel() {
  const [w, setW] = useState<WalletSummary | null>(null);
  const [alerts, setAlerts] = useState<AgencyWalletView['alerts']>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<AgencyWalletView>('/wallet')
      .then((r) => {
        setW(r.wallet);
        setAlerts(r.alerts);
      })
      .catch((e) => setErr(message(e)));
  }, []);
  return (
    <Panel title={<span className="flex items-center gap-2"><Wallet className="h-4 w-4 text-brand-700" aria-hidden /> Wallet</span>}>
      <ErrorNote msg={err} />
      {!w && !err ? (
        <Loading rows={2} />
      ) : w ? (
        <KV
          cols={2}
          items={[
            ['Available to spend', <span className="text-lg font-extrabold tabular-nums">{npr(w.available)}</span>],
            ['Balance', <span className="tabular-nums">{npr(w.balance)}</span>],
            ['Credit limit', <span className="tabular-nums">{npr(w.creditLimit)}</span>],
            ['Credit in use', <span className="tabular-nums">{npr(w.outstanding)}</span>],
          ]}
        />
      ) : null}
      {alerts.map((a) => (
        <p key={a.kind} className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-marigold-700">
          <AlertTriangle className="h-4 w-4" aria-hidden /> {a.message}
        </p>
      ))}
      {w && (
        <p className="mt-3 text-sm text-ink-soft">
          {w.pendingTopups > 0 && `${w.pendingTopups} top-up${w.pendingTopups === 1 ? '' : 's'} being verified. `}
          <Link to="/wallet" className="font-semibold text-brand-700 hover:underline">
            Top up, repay and statements
          </Link>
        </p>
      )}
    </Panel>
  );
}

export function OverviewPage() {
  const { user, can } = useBusiness();
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-semibold text-ink-faint">Namaste, {user.fullName.split(/\s+/)[0]}</p>
        <h1 className="mt-1 text-2xl font-extrabold text-ink">{user.agency.name}</h1>
      </div>
      {(can('b2b.booking.create') || can('b2b.booking.view')) && (
        <div className="grid gap-3 sm:grid-cols-3">
          {can('b2b.booking.create') && (
            <>
              <Link to="/book/flights" className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 font-semibold text-ink hover:border-brand-300">
                <Plane className="h-5 w-5 text-brand-700" aria-hidden /> Book a domestic flight
              </Link>
              <Link to="/book/bus" className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 font-semibold text-ink hover:border-brand-300">
                <Bus className="h-5 w-5 text-brand-700" aria-hidden /> Book a bus
              </Link>
            </>
          )}
          {can('b2b.booking.view') && (
            <Link to="/bookings" className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 font-semibold text-ink hover:border-brand-300">
              <ListChecks className="h-5 w-5 text-brand-700" aria-hidden /> Your bookings
            </Link>
          )}
        </div>
      )}
      <div className="grid gap-6 md:grid-cols-2">
        {can('b2b.wallet.view') && <WalletPanel />}
        <Panel title={<span className="flex items-center gap-2"><Building2 className="h-4 w-4 text-brand-700" aria-hidden /> Your agency</span>}>
          <KV
            cols={2}
            items={[
              ['Agency code', <span className="font-mono">{user.agency.code}</span>],
              ['Your role', user.roles.map((r) => r.name).join(', ')],
            ]}
          />
          <Link to="/agency" className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
            See your agency profile and documents
          </Link>
        </Panel>
      </div>
    </div>
  );
}
