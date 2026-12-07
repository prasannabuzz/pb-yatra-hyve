/**
 * /design-preview-v2: the Preview V2 landing page. This page is V2's own (it is not a production screen); the four
 * apps it links to are the production apps, unchanged, on V2 demo data.
 */
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { COVERAGE, FINDINGS, LIMITATIONS, type AppCoverage, type Status } from '../hub/coverage';
import '../hub/hub.css';

const PERSONAS = [
  { key: 'owner', label: 'Agency owner', who: 'Prakash Adhikari · Himalayan Routes Travels (AG00027)', what: 'Full agency menu: booking, customers, pricing, wallet, sub-agents, API, storefront, distribution.' },
  { key: 'company', label: 'Company account', who: 'Sabina Koirala · Everest Hydropower Ltd. (AG00142)', what: 'Corporate travel: employees, policies, trips and two-level approvals, monthly invoices.' },
  { key: 'applicant', label: 'New applicant', who: 'Tenzing Gurung · Mustang Trails (AG00188)', what: 'An agency that has not been approved yet: application, documents, send for review.' },
];

const STATUS_TEXT: Record<Status, string> = { live: 'Live on demo data', partial: 'Partial', none: 'Not in V2' };

function resetAll() {
  const keys: string[] = [];
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i)!;
    if (k.startsWith('yh-preview-v2:') || k.startsWith('yatrahyve.demo.')) keys.push(k);
  }
  keys.forEach((k) => sessionStorage.removeItem(k));
  return keys.length;
}

function counts(app: AppCoverage) {
  const rows = app.sections.flatMap((s) => s.rows);
  return { total: rows.length, live: rows.filter((r) => r.status === 'live').length, partial: rows.filter((r) => r.status === 'partial').length, none: rows.filter((r) => r.status === 'none').length };
}

function AppCard({ app }: { app: AppCoverage }) {
  const c = counts(app);
  return (
    <article className={`card app-${app.key}`}>
      <div className="card-top">
        <span className="dot" aria-hidden />
        <h3>{app.name}</h3>
      </div>
      <p className="muted">{app.summary}</p>
      <p className="tally">
        <strong>{c.live}</strong> of {c.total} routes live{c.partial ? ` · ${c.partial} partial` : ''}
      </p>
      <div className="card-actions">
        <a className="btn primary" href={app.base}>
          Open {app.name.split(' (')[0]}
        </a>
        <a className="btn ghost" href={`#${app.key}`}>
          Routes
        </a>
      </div>
    </article>
  );
}

function Matrix() {
  const [app, setApp] = useState<AppCoverage['key'] | 'all'>('all');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Status | 'all'>('all');
  const apps = useMemo(() => COVERAGE.filter((a) => app === 'all' || a.key === app), [app]);
  const match = (r: { path: string; page: string; note?: string; status: Status }) => (status === 'all' || r.status === status) && (!q || `${r.path} ${r.page} ${r.note ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="block" aria-labelledby="matrix">
      <h2 id="matrix">Production → V2 coverage</h2>
      <p className="muted">
        Every route in each production router and every menu entry, and what V2 does with it. Each route was opened on this server after V2 was built (detail
        routes from their lists). Links open the route in V2.
      </p>
      <div className="filters" role="group" aria-label="Filter the coverage table">
        <label>
          <span>Application</span>
          <select value={app} onChange={(e) => setApp(e.target.value as never)}>
            <option value="all">All four</option>
            {COVERAGE.map((a) => (
              <option key={a.key} value={a.key}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as never)}>
            <option value="all">Any</option>
            <option value="live">Live on demo data</option>
            <option value="partial">Partial</option>
            <option value="none">Not in V2</option>
          </select>
        </label>
        <label className="grow">
          <span>Search</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Route, page or note" />
        </label>
      </div>
      {apps.map((a) => (
        <div key={a.key} id={a.key} className="matrix-app">
          <h3>
            <span className={`dot app-${a.key}`} aria-hidden /> {a.name} <code>{a.base}</code>
          </h3>
          <p className="muted small">Source: {a.source}.</p>
          {a.sections.map((s) => {
            const rows = s.rows.filter(match);
            if (!rows.length) return null;
            return (
              <div key={s.title} className="table-wrap">
                <table>
                  <caption>{s.title}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Production route</th>
                      <th scope="col">Page</th>
                      <th scope="col">V2</th>
                      <th scope="col">Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const target = r.href ?? (r.path.startsWith('/') && !r.path.includes(':') && !r.path.includes(' ') ? r.path : null);
                      return (
                        <tr key={r.path + r.page}>
                          <td data-label="Route">{target ? <a href={a.base + (target === '/' ? '' : target)}>{r.path}</a> : <code>{r.path}</code>}</td>
                          <td data-label="Page">{r.page}</td>
                          <td data-label="V2">
                            <span className={`pill ${r.status}`}>{STATUS_TEXT[r.status]}</span>
                          </td>
                          <td data-label="Notes" className="muted">
                            {r.note ?? ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}

function Hub() {
  const [cleared, setCleared] = useState<number | null>(null);
  const all = COVERAGE.map(counts).reduce((t, c) => ({ total: t.total + c.total, live: t.live + c.live, partial: t.partial + c.partial, none: t.none + c.none }), { total: 0, live: 0, partial: 0, none: 0 });
  return (
    <>
      <div className="env" role="note">
        <span className="env-dot" aria-hidden /> DESIGN PREVIEW V2 – DEMO DATA
        <span className="env-sub">Production UI · invented data · no live API</span>
      </div>
      <header className="hero">
        <p className="eyebrow">YatraHyve</p>
        <h1>Design Preview V2</h1>
        <p className="lead">
          The four production applications, with their real menus, routes, layouts, forms and workflows, running on isolated demo data. Nothing here reaches the
          YatraHyve API: no booking, payment, refund, ticket, eSIM, wallet movement or CMS publish is ever made.
        </p>
        <p className="muted small">
          Every V2 page shows a floating <strong>DESIGN PREVIEW V2 – DEMO DATA</strong> label (bottom left). Click it to switch application or come back here.
          Preview V1 is unchanged at <a href="http://localhost:5177/design-preview">localhost:5177</a>.
        </p>
      </header>

      <main>
        <section className="block" aria-labelledby="apps">
          <h2 id="apps">Applications</h2>
          <div className="grid">
            {COVERAGE.map((a) => (
              <AppCard key={a.key} app={a} />
            ))}
          </div>
        </section>

        <section className="block" aria-labelledby="personas">
          <h2 id="personas">YatraHyve Business personas</h2>
          <p className="muted">Business shows a different menu for each kind of account. Each persona keeps its own demo data.</p>
          <div className="grid three">
            {PERSONAS.map((p) => (
              <article key={p.key} className="card">
                <h3>{p.label}</h3>
                <p className="small">{p.who}</p>
                <p className="muted small">{p.what}</p>
                <div className="card-actions">
                  <a className="btn primary" href={`/preview-v2/business?persona=${p.key}`}>
                    Sign in as {p.label.toLowerCase()}
                  </a>
                  <a className="btn ghost" href={`/preview-v2/business?persona=${p.key}&reset=1`}>
                    Fresh start
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="block" aria-labelledby="try">
          <h2 id="try">Things to try</h2>
          <ul className="try">
            <li>
              <a href="/preview-v2/customer/hotels">Customer: book a hotel in Pokhara</a>, pay with the demo eSewa page and watch the booking confirm.
            </li>
            <li>
              <a href="/preview-v2/business/book/flights?persona=owner">Business: sell a Kathmandu–Pokhara flight</a> at net rate with your markup and pay from the wallet.
            </li>
            <li>
              <a href="/preview-v2/business/book/flights?persona=company">Business company: book a flight two days out</a>. It breaks the 3-day policy, so it
              needs a reason and two approvals (Approvals) before it can be paid.
            </li>
            <li>
              <a href="/preview-v2/admin/agencies">Operations: review Gorkha Ticketing Centre’s application</a>, accept its documents and approve it.
            </li>
            <li>
              <a href="/preview-v2/cms/content/promotion">CMS: create a promotion</a>, send it for review, approve and publish it.
            </li>
          </ul>
        </section>

        <section className="block summary" aria-label="Coverage summary">
          <div>
            <strong>{all.total}</strong>
            <span>production routes and menu entries</span>
          </div>
          <div>
            <strong>{all.live}</strong>
            <span>live on demo data</span>
          </div>
          <div>
            <strong>{all.partial}</strong>
            <span>partial (documented)</span>
          </div>
          <div>
            <strong>{all.none}</strong>
            <span>not in V2</span>
          </div>
        </section>

        <Matrix />

        <section className="block" aria-labelledby="limits">
          <h2 id="limits">What V2 cannot do</h2>
          <dl className="limits">
            {LIMITATIONS.map((l) => (
              <div key={l.title}>
                <dt>{l.title}</dt>
                <dd>{l.text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="block" aria-labelledby="findings">
          <h2 id="findings">Production finding from the V2 audit</h2>
          {FINDINGS.map((f) => (
            <article key={f.title} className="card finding">
              <h3>{f.title}</h3>
              <p className="small">{f.text}</p>
            </article>
          ))}
        </section>

        <section className="block" aria-labelledby="reset">
          <h2 id="reset">Reset demo data</h2>
          <p className="muted">Clears every V2 app’s demo data in this tab: bookings you made, edits, approvals and sign-ins. Preview V1 is not affected.</p>
          <button type="button" className="btn primary" onClick={() => setCleared(resetAll())}>
            Reset demo data
          </button>
          <p className="small" role="status" aria-live="polite">
            {cleared !== null && `Done: ${cleared} demo store${cleared === 1 ? '' : 's'} cleared.`}
          </p>
        </section>
      </main>
      <footer className="foot muted small">YatraHyve Design Preview V2 · demo data only · see design-preview-v2/README.md</footer>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Hub />
  </StrictMode>,
);
