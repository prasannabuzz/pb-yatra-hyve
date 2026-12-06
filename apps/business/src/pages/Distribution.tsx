/**
 * Distribution (7.4): an agency with a distribution agreement sees its net-rate terms for YatraHyve's own tours and
 * rental fleets, the places and vehicles kept for it and how much it has used, and how to read the inventory feeds
 * through the public API. Bookings are made as usual (Book, or the API), already at the net rates.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DISTRIBUTION_PRODUCT_LABELS, type DistributionRate, type DistributionStatus, type RentalAllotmentView, type TourAllotmentView } from '@yatrahyve/shared';
import { day, get, message } from '../api';
import { ErrorNote, Loading, Note, Panel, Tag } from '../ui';
import { tt } from '../i18n';

interface Overview {
  agreement: { code: string; status: DistributionStatus; inForce: boolean; rates: DistributionRate[]; validFrom: string; validTo: string | null; statusReason: string | null } | null;
  allotments: { tours: TourAllotmentView[]; rentals: RentalAllotmentView[] };
}

const STATUS: Record<DistributionStatus, string> = { DRAFT: 'Being prepared', ACTIVE: 'Active', SUSPENDED: 'Suspended', ENDED: 'Ended' };

export function DistributionPage() {
  const [v, setV] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<Overview>('/distribution')
      .then(setV)
      .catch((e) => setErr(message(e)));
  }, []);
  if (err) return <ErrorNote msg={err} />;
  if (!v) return <Loading rows={4} />;
  const g = v.agreement;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">{tt('Distribution')}</h1>
        <p className="mt-1 text-sm text-ink-soft">{tt('Sell YatraHyve’s own tours and rental fleets at your net rates. Book as usual, in the portal or through the API: the prices you see are already your net rates, paid from your wallet or credit.')}</p>
      </div>
      {!g ? (
        <Note title={tt('No distribution agreement')}>{tt('Contact YatraHyve to sell its own tours and rental fleets at net rates.')}</Note>
      ) : (
        <>
          <Panel title={tt('Your agreement')}>
            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-ink-soft">{tt('Agreement')}</dt>
                <dd className="font-mono font-semibold">{g.code}</dd>
              </div>
              <div>
                <dt className="text-ink-soft">{tt('Status')}</dt>
                <dd className="flex items-center gap-2">
                  <Tag tone={g.inForce ? 'success' : g.status === 'SUSPENDED' ? 'warning' : 'neutral'}>{tt(STATUS[g.status])}</Tag>
                  {g.status === 'ACTIVE' && !g.inForce && <span className="text-ink-soft">{tt('Not in force on today’s date')}</span>}
                </dd>
              </div>
              <div>
                <dt className="text-ink-soft">{tt('Net rates')}</dt>
                <dd>
                  <ul>
                    {g.rates.map((r) => (
                      <li key={r.productType}>{tt('{0}: the operator’s price plus {1}%', DISTRIBUTION_PRODUCT_LABELS[r.productType], r.marginPercent)}</li>
                    ))}
                  </ul>
                </dd>
              </div>
              <div>
                <dt className="text-ink-soft">{tt('Valid')}</dt>
                <dd>{g.validTo ? tt('{0} to {1}', day(g.validFrom), day(g.validTo)) : tt('From {0}, no end date', day(g.validFrom))}</dd>
              </div>
            </dl>
            {g.statusReason && (
              <div className="mt-3">
                <Note tone="warning">{g.statusReason}</Note>
              </div>
            )}
            <p className="mt-3 text-xs text-ink-soft">{tt('Net rates replace the usual prices and commission for these products. Your own markup still applies on top, for your customer.')}</p>
          </Panel>

          <Panel title={tt('Places and vehicles kept for you')}>
            {!v.allotments.tours.length && !v.allotments.rentals.length ? (
              <p className="text-sm text-ink-soft">{tt('Nothing is kept for you at the moment. You can still book anything on general sale.')}</p>
            ) : (
              <div className="space-y-4">
                {v.allotments.tours.length > 0 && (
                  <ul className="divide-y divide-line text-sm">
                    {v.allotments.tours.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span>
                          <span className="font-semibold">{a.packageTitle}</span> · {day(a.departureDate)} {a.startTime}
                        </span>
                        <span className="text-ink-soft">
                          {tt('{0} of {1} places used', a.used, a.places)} · {a.released ? tt('released to general sale') : tt('kept until {0}', day(a.releaseDate))}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {v.allotments.rentals.length > 0 && (
                  <ul className="divide-y divide-line text-sm">
                    {v.allotments.rentals.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span>
                          <span className="font-semibold">{a.partnerName}</span> · {a.vehicle}
                        </span>
                        <span className="text-ink-soft">
                          {tt('{0} a day from {1} to {2}', a.vehicles, day(a.startDate), day(a.endDate))} · {tt('busiest day: {0} used', a.used)} · {tt('kept until {0} days before each pickup', a.releaseDays)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Panel>

          <Panel title={tt('Feeds for your systems')}>
            <p className="text-sm">{tt('With an API key from Developers, your systems can read:')}</p>
            <ul className="mt-2 space-y-1 text-sm">
              <li>
                <code className="font-mono text-xs">GET /api/v1/distribution/tours</code> · {tt('every tour with its content, departures at your net prices, the places you can book and your allotments (add ?updatedSince= for changes only)')}
              </li>
              <li>
                <code className="font-mono text-xs">GET /api/v1/distribution/rentals?from=&amp;to=</code> · {tt('rental partners, net rate cards and vehicles free each day (up to 62 days)')}
              </li>
              <li>
                <code className="font-mono text-xs">GET /api/v1/distribution</code> · {tt('this agreement and your allotments')}
              </li>
            </ul>
            <p className="mt-2 text-sm">
              <Link to="/developers" className="font-semibold text-brand-700 hover:underline">
                {tt('Go to Developers')}
              </Link>
            </p>
          </Panel>
        </>
      )}
    </div>
  );
}
