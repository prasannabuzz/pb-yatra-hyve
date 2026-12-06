import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Calculator, Copy, Eye, Pencil, Plus, Send, Trash2, Archive } from 'lucide-react';
import {
  CHANNEL_LABELS,
  PRICING_PERCENT_BASIS,
  PRICING_RULE_KIND_LABELS,
  PRICING_RULE_KINDS,
  type PriceQuoteLine,
  type PriceQuoteTotals,
  type PricingRuleKind,
  type PricingRuleStatus,
  type PricingRuleView,
  type AgencyMarkupLimit,
  type AgencyMarkupProduct,
} from '@yatrahyve/shared';
import { Link } from 'react-router-dom';
import { api, dt, get, npr, post } from '../api';
import { useAdmin } from '../context';
import { Btn, DataTable, Drawer, EmptyNote, ErrorNote, Loading, PageHeader, Panel, Status, Tabs, Tag, cx } from '../ui';

export const KIND_TONE: Record<PricingRuleKind, 'brand' | 'info' | 'success' | 'warning' | 'neutral'> = {
  SUPPLIER_COMMISSION: 'info',
  MARKUP: 'brand',
  SERVICE_FEE: 'brand',
  DISCOUNT: 'success',
  AGENCY_COMMISSION: 'warning',
};

export const STATUS_LABEL: Record<PricingRuleStatus, string> = { ACTIVE: 'Live', DRAFT: 'Draft', RETIRED: 'Retired' };

const KIND_HELP: Record<PricingRuleKind, string> = {
  SUPPLIER_COMMISSION: 'Commission the airline gives us, passed on to the passenger. It lowers the taxable fare, so VAT/GST drop too. Keep it within the airline’s cap.',
  MARKUP: 'Added on top of the supplier net fare. Shown to customers as part of YatraHyve fees.',
  SERVICE_FEE: 'Our booking fee per passenger.',
  DISCOUNT: 'Taken off the price. Never takes the price below the supplier net fare.',
  AGENCY_COMMISSION: 'B2B only. Paid to the agency out of our margin; the customer price does not change.',
};

export const amountText = (r: Pick<PricingRuleView, 'calc' | 'value' | 'minAmount' | 'maxAmount' | 'kind'> & { productType?: string }) => {
  const base = r.calc === 'PERCENT' ? `${r.value}% of ${PRICING_PERCENT_BASIS[r.kind]}` : `${npr(r.value)} per ${r.productType === 'BUS' ? 'seat' : 'passenger'}`;
  const caps = [r.minAmount != null && `min ${npr(r.minAmount)}`, r.maxAmount != null && `max ${npr(r.maxAmount)}`].filter(Boolean).join(', ');
  return caps ? `${base} (${caps})` : base;
};

function scopeChips(r: PricingRuleView): string[] {
  const out: string[] = [];
  out.push(r.productType === 'BUS' ? 'Buses' : 'Flights');
  out.push(r.channel ? CHANNEL_LABELS[r.channel] : 'All channels');
  if (r.agency) out.push(`${r.agency.code} · ${r.agency.name}${r.includeBranch ? " and its sub-agents" : ""}`);
  if (r.supplierCode) out.push(r.supplierCode);
  if (r.origin || r.destination) out.push(`${r.origin ?? 'Any'} → ${r.destination ?? 'Any'}`);
  if (r.paxType) out.push(r.paxType === 'ADULT' ? 'Adults' : 'Children');
  if (r.validFrom || r.validTo) out.push(`${r.validFrom ? dt(r.validFrom) : 'now'} – ${r.validTo ? dt(r.validTo) : 'open'}`);
  return out;
}

export function PricingPage() {
  const { can } = useAdmin();
  const canManage = can('pricing.manage');
  const [rules, setRules] = useState<PricingRuleView[] | null>(null);
  const [tab, setTab] = useState<PricingRuleStatus>('ACTIVE');
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState<PricingRuleView | 'new' | null>(null);
  const [previewDraft, setPreviewDraft] = useState<PricingRuleView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    get<{ rules: PricingRuleView[] }>('/pricing/rules')
      .then((r) => setRules(r.rules))
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);

  const counts = useMemo(() => {
    const c = { ACTIVE: 0, DRAFT: 0, RETIRED: 0 } as Record<PricingRuleStatus, number>;
    rules?.forEach((r) => c[r.status]++);
    return c;
  }, [rules]);

  const act = async (r: PricingRuleView, what: 'publish' | 'retire' | 'duplicate' | 'delete') => {
    if (what === 'delete' && !confirm(`Delete the draft "${r.name}"?`)) return;
    if (what === 'retire' && !confirm(`Retire "${r.name}"? Prices stop including it once approved.`)) return;
    setBusy(`${r.id}:${what}`);
    setErr(null);
    setNote(null);
    try {
      if (what === 'delete') await api('DELETE', `/pricing/rules/${r.id}`);
      else if (what === 'duplicate') {
        const out = await post<{ rule: PricingRuleView }>(`/pricing/rules/${r.id}/duplicate`);
        setTab('DRAFT');
        setEditing(out.rule);
      } else {
        const out = await post<{ status: string }>(`/pricing/rules/${r.id}/${what}`);
        setNote(
          out.status === 'PENDING_APPROVAL'
            ? `Sent for approval. Another finance manager can ${what} it from Approvals.`
            : what === 'publish'
              ? `"${r.name}" is live.`
              : `"${r.name}" is retired.`,
        );
      }
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const shown = (rules ?? []).filter((r) => r.status === tab);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pricing"
        subtitle="Markup, fees, discounts and commissions applied to every price we quote. A rule goes live, or is retired, only after a second person approves it."
        actions={
          canManage && (
            <Btn onClick={() => setEditing('new')}>
              <Plus className="h-4 w-4" /> New rule
            </Btn>
          )
        }
      />

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-line bg-white px-4 py-3 text-sm text-ink-soft">
        <span className="font-semibold text-ink">Customer price</span> = supplier net fare
        <span className="text-ink-faint">+</span> markup <span className="text-ink-faint">+</span> service fee <span className="text-ink-faint">−</span> discount.
        <span className="text-ink-faint">One rule of each kind applies per passenger: highest priority, then the most specific, then the newest.</span>
      </div>

      <ErrorNote msg={err} />
      {note && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{note}</div>}

      <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
        <Panel
          flush
          title={<Tabs value={tab} onChange={setTab} tabs={[{ value: 'ACTIVE', label: 'Live', count: counts.ACTIVE }, { value: 'DRAFT', label: 'Drafts', count: counts.DRAFT }, { value: 'RETIRED', label: 'Retired', count: counts.RETIRED }]} />}
        >
          {!rules ? (
            <div className="p-5">
              <Loading />
            </div>
          ) : (
            <DataTable
              rows={shown}
              rowKey={(r) => r.id}
              cardTitle={(r) => r.name}
              empty={
                <EmptyNote>
                  {tab === 'ACTIVE' ? 'No live rules: customers pay the supplier net fare.' : tab === 'DRAFT' ? 'No drafts.' : 'Nothing retired yet.'}
                </EmptyNote>
              }
              columns={[
                {
                  key: 'name',
                  label: 'Rule',
                  sort: (r) => r.name,
                  render: (r) => (
                    <div className="min-w-0">
                      <div className="font-semibold text-ink">{r.name}</div>
                      {r.description && <div className="max-w-xs truncate text-xs text-ink-soft">{r.description}</div>}
                      {r.pendingApproval && (
                        <div className="mt-1">
                          <Tag tone="warning">
                            Waiting for approval to {r.pendingApproval.op}
                            {r.pendingApproval.requestedByName ? ` · ${r.pendingApproval.requestedByName}` : ''}
                          </Tag>
                        </div>
                      )}
                    </div>
                  ),
                },
                { key: 'kind', label: 'Kind', sort: (r) => r.kind, render: (r) => <Tag tone={KIND_TONE[r.kind]}>{PRICING_RULE_KIND_LABELS[r.kind]}</Tag> },
                { key: 'amount', label: 'Amount', render: (r) => <span className="text-sm">{amountText(r)}</span> },
                {
                  key: 'scope',
                  label: 'Applies to',
                  render: (r) => (
                    <div className="flex max-w-xs flex-wrap gap-1">
                      {scopeChips(r).map((c) => (
                        <span key={c} className="rounded-md bg-mist px-1.5 py-0.5 text-xs text-ink-soft">
                          {c}
                        </span>
                      ))}
                    </div>
                  ),
                },
                { key: 'priority', label: 'Priority', sort: (r) => r.priority, render: (r) => <span className="tabular">{r.priority}</span>, hideOnCard: true },
                {
                  key: 'status',
                  label: tab === 'ACTIVE' ? 'Live since' : tab === 'RETIRED' ? 'Retired' : 'Updated',
                  sort: (r) => r.publishedAt ?? r.updatedAt,
                  render: (r) => (
                    <div className="text-xs text-ink-soft">
                      <Status s={r.status} label={STATUS_LABEL[r.status]} />
                      <div className="mt-1">{dt(tab === 'ACTIVE' ? r.publishedAt : tab === 'RETIRED' ? r.retiredAt : r.updatedAt)}</div>
                      {tab === 'ACTIVE' && r.publishedByName && <div>approved by {r.publishedByName}</div>}
                    </div>
                  ),
                },
                {
                  key: 'actions',
                  label: '',
                  render: (r) =>
                    canManage && (
                      <div className="flex flex-wrap justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {r.status === 'DRAFT' && !r.pendingApproval && (
                          <>
                            <IconBtn label="Edit" onClick={() => setEditing(r)} icon={<Pencil className="h-4 w-4" />} />
                            <IconBtn label="Check prices with this draft" onClick={() => setPreviewDraft(r)} icon={<Eye className="h-4 w-4" />} />
                            <IconBtn label="Delete draft" onClick={() => act(r, 'delete')} icon={<Trash2 className="h-4 w-4" />} busy={busy === `${r.id}:delete`} />
                            <Btn size="sm" onClick={() => act(r, 'publish')} loading={busy === `${r.id}:publish`}>
                              <Send className="h-3.5 w-3.5" /> Publish
                            </Btn>
                          </>
                        )}
                        {r.status === 'ACTIVE' && !r.pendingApproval && (
                          <Btn size="sm" variant="secondary" onClick={() => act(r, 'retire')} loading={busy === `${r.id}:retire`}>
                            <Archive className="h-3.5 w-3.5" /> Retire
                          </Btn>
                        )}
                        <IconBtn label="Duplicate as a new draft" onClick={() => act(r, 'duplicate')} icon={<Copy className="h-4 w-4" />} busy={busy === `${r.id}:duplicate`} />
                      </div>
                    ),
                },
              ]}
            />
          )}
        </Panel>

        <PriceCheck draft={previewDraft} onClearDraft={() => setPreviewDraft(null)} key={previewDraft?.id ?? 'live'} />
      </div>

      <MarkupLimitsPanel canManage={canManage} />

      {editing && (
        <RuleDrawer
          rule={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(r) => {
            setEditing(null);
            setTab('DRAFT');
            setNote(`Draft "${r.name}" saved. Check prices with it, then Publish to ask for approval.`);
            load();
          }}
        />
      )}
    </div>
  );
}

function IconBtn({ label, onClick, icon, busy }: { label: string; onClick: () => void; icon: ReactNode; busy?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} disabled={busy} onClick={onClick} className="rounded-lg border border-line p-1.5 text-ink-soft hover:bg-mist hover:text-ink disabled:opacity-50">
      {icon}
    </button>
  );
}

// ---------------------------------------------------------------- rule form

export interface RuleForm {
  productType: 'FLIGHT' | 'BUS';
  name: string;
  description: string;
  kind: PricingRuleKind;
  calc: 'FIXED' | 'PERCENT';
  value: string;
  minAmount: string;
  maxAmount: string;
  supplierCode: string;
  channel: '' | 'B2C' | 'B2B';
  agencyCode: string;
  includeBranch: boolean;
  paxType: '' | 'ADULT' | 'CHILD';
  origin: string;
  destination: string;
  validFrom: string;
  validTo: string;
  priority: string;
}

const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');

function formFrom(r: PricingRuleView | null, defaults: Partial<RuleForm> = {}): RuleForm {
  return {
    productType: r?.productType === 'BUS' ? 'BUS' : 'FLIGHT',
    name: r?.name ?? '',
    description: r?.description ?? '',
    kind: r?.kind ?? 'MARKUP',
    calc: r?.calc ?? 'FIXED',
    value: r ? String(r.value) : '',
    minAmount: r?.minAmount != null ? String(r.minAmount) : '',
    maxAmount: r?.maxAmount != null ? String(r.maxAmount) : '',
    supplierCode: r?.supplierCode ?? '',
    channel: r?.channel ?? '',
    agencyCode: r?.agency?.code ?? '',
    includeBranch: r?.includeBranch ?? false,
    paxType: r?.paxType ?? '',
    origin: r?.origin ?? '',
    destination: r?.destination ?? '',
    validFrom: toLocal(r?.validFrom ?? null),
    validTo: toLocal(r?.validTo ?? null),
    priority: String(r?.priority ?? 0),
    ...(r ? {} : defaults),
  };
}

const num = (s: string) => (s.trim() === '' ? null : Number(s));
const str = (s: string) => (s.trim() === '' ? null : s.trim());

/** New rule or edit a draft. `defaults` prefill a new rule (e.g. an agency's commission from Agency detail, 5.4). */
export function RuleDrawer({ rule, defaults, onClose, onSaved }: { rule: PricingRuleView | null; defaults?: Partial<RuleForm>; onClose: () => void; onSaved: (r: PricingRuleView) => void }) {
  const [f, setF] = useState<RuleForm>(() => formFrom(rule, defaults));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof RuleForm>(k: K, v: RuleForm[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    setBusy(true);
    setErr(null);
    const body = {
      name: f.name,
      description: str(f.description),
      kind: f.kind,
      calc: f.calc,
      value: Number(f.value),
      minAmount: num(f.minAmount),
      maxAmount: num(f.maxAmount),
      productType: f.productType,
      supplierCode: str(f.supplierCode),
      channel: f.kind === 'AGENCY_COMMISSION' ? 'B2B' : f.channel || null,
      agencyCode: str(f.agencyCode),
      includeBranch: !!str(f.agencyCode) && f.includeBranch,
      paxType: f.paxType || null,
      origin: str(f.origin)?.toUpperCase() ?? null,
      destination: str(f.destination)?.toUpperCase() ?? null,
      validFrom: f.validFrom ? new Date(f.validFrom).toISOString() : null,
      validTo: f.validTo ? new Date(f.validTo).toISOString() : null,
      priority: Number(f.priority || 0),
    };
    try {
      const out = rule ? await api<{ rule: PricingRuleView }>('PUT', `/pricing/rules/${rule.id}`, body) : await post<{ rule: PricingRuleView }>('/pricing/rules', body);
      onSaved(out.rule);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const input = 'h-10 w-full rounded-lg border border-line-strong px-3 text-sm';
  const b2b = f.channel === 'B2B' || f.kind === 'AGENCY_COMMISSION';

  return (
    <Drawer
      open
      onClose={onClose}
      title={rule ? `Edit draft: ${rule.name}` : 'New pricing rule'}
      footer={
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-ink-soft">Saved as a draft. Nothing changes for customers until it is published and approved.</p>
          <div className="flex shrink-0 justify-end gap-2 whitespace-nowrap">
            <Btn variant="secondary" onClick={onClose}>
              Cancel
            </Btn>
            <Btn onClick={save} loading={busy} disabled={!f.name.trim() || f.value === ''}>
              Save draft
            </Btn>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <ErrorNote msg={err} />
        <Field label="Name">
          <input className={input} value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Domestic consumer service fee" maxLength={120} />
        </Field>
        <Field label="Product">
          <select className={input} value={f.productType} onChange={(e) => setF((x) => ({ ...x, productType: e.target.value as RuleForm['productType'], supplierCode: '' }))}>
            <option value="FLIGHT">Domestic flights (per passenger)</option>
            <option value="BUS">Buses (per seat)</option>
          </select>
        </Field>
        <Field label="Kind" hint={KIND_HELP[f.kind]}>
          <select className={input} value={f.kind} onChange={(e) => set('kind', e.target.value as PricingRuleKind)}>
            {PRICING_RULE_KINDS.map((k) => (
              <option key={k} value={k}>
                {PRICING_RULE_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Calculated as">
            <select className={input} value={f.calc} onChange={(e) => set('calc', e.target.value as RuleForm['calc'])}>
              <option value="FIXED">Fixed NPR per passenger</option>
              <option value="PERCENT">Percentage</option>
            </select>
          </Field>
          <Field label={f.calc === 'PERCENT' ? 'Percent' : 'NPR per passenger'} hint={f.calc === 'PERCENT' ? `Of the ${PRICING_PERCENT_BASIS[f.kind]}` : undefined}>
            <input className={input} type="number" min={0} max={f.calc === 'PERCENT' ? 100 : undefined} step="0.01" value={f.value} onChange={(e) => set('value', e.target.value)} />
          </Field>
          <Field label="Minimum (NPR)" hint="Optional, per passenger">
            <input className={input} type="number" min={0} step="0.01" value={f.minAmount} onChange={(e) => set('minAmount', e.target.value)} />
          </Field>
          <Field label="Maximum (NPR)" hint="Optional, per passenger">
            <input className={input} type="number" min={0} step="0.01" value={f.maxAmount} onChange={(e) => set('maxAmount', e.target.value)} />
          </Field>
        </div>

        <fieldset className="space-y-3 rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-semibold text-ink">Applies to (leave blank for any)</legend>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Channel">
              <select className={input} value={f.kind === 'AGENCY_COMMISSION' ? 'B2B' : f.channel} disabled={f.kind === 'AGENCY_COMMISSION'} onChange={(e) => set('channel', e.target.value as RuleForm['channel'])}>
                <option value="">Any</option>
                <option value="B2C">Consumer (B2C)</option>
                <option value="B2B">Business (B2B)</option>
              </select>
            </Field>
            <Field label="Agency code" hint={b2b ? 'e.g. AG00001' : 'B2B only'}>
              <input className={input} value={f.agencyCode} disabled={!b2b} onChange={(e) => set('agencyCode', e.target.value.toUpperCase())} />
              {b2b && f.agencyCode.trim() && (
                <label className="mt-1 flex items-center gap-2 text-xs text-ink-soft">
                  <input type="checkbox" checked={f.includeBranch} onChange={(e) => set('includeBranch', e.target.checked)} /> Also for its sub-agents, at every level
                </label>
              )}
            </Field>
            <Field label="Supplier">
              <select className={input} value={f.supplierCode} onChange={(e) => set('supplierCode', e.target.value)}>
                <option value="">Any</option>
                {f.productType === 'FLIGHT' && <option value="buddha-air">Buddha Air</option>}
              </select>
            </Field>
            <Field label="Passenger type">
              <select className={input} value={f.paxType} onChange={(e) => set('paxType', e.target.value as RuleForm['paxType'])}>
                <option value="">Any</option>
                <option value="ADULT">Adults</option>
                <option value="CHILD">Children</option>
              </select>
            </Field>
            <Field label={f.productType === 'BUS' ? 'From (city code)' : 'From (airport)'}>
              <input className={input} value={f.origin} maxLength={3} placeholder="KTM" onChange={(e) => set('origin', e.target.value.toUpperCase())} />
            </Field>
            <Field label={f.productType === 'BUS' ? 'To (city code)' : 'To (airport)'}>
              <input className={input} value={f.destination} maxLength={3} placeholder="PKR" onChange={(e) => set('destination', e.target.value.toUpperCase())} />
            </Field>
            <Field label="Sell from" hint="When the price is quoted">
              <input className={input} type="datetime-local" value={f.validFrom} onChange={(e) => set('validFrom', e.target.value)} />
            </Field>
            <Field label="Sell until">
              <input className={input} type="datetime-local" value={f.validTo} onChange={(e) => set('validTo', e.target.value)} />
            </Field>
          </div>
        </fieldset>

        <Field label="Priority" hint="Higher wins when several rules of the same kind match.">
          <input className={cx(input, 'w-32')} type="number" min={-1000} max={1000} value={f.priority} onChange={(e) => set('priority', e.target.value)} />
        </Field>
        <Field label="Notes" hint="Why this rule exists, e.g. the contract or campaign it comes from.">
          <textarea className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" rows={3} maxLength={1000} value={f.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
      </div>
    </Drawer>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-sm font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-soft">{hint}</span>}
    </label>
  );
}

// ---------------------------------------------------------------- price check

interface Preview {
  lines: PriceQuoteLine[];
  totals: PriceQuoteTotals;
}

function PriceCheck({ draft, onClearDraft }: { draft: PricingRuleView | null; onClearDraft: () => void }) {
  const [q, setQ] = useState({ origin: 'KTM', destination: 'PKR', channel: 'B2C' as 'B2C' | 'B2B', agencyCode: '', fareCharge: '4000', surcharge: '2000', psc: '500', adults: '1', children: '0' });
  const [out, setOut] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<{ preview: Preview }>('/pricing/preview', {
        origin: q.origin,
        destination: q.destination,
        channel: q.channel,
        agencyCode: q.channel === 'B2B' && q.agencyCode ? q.agencyCode : null,
        fareCharge: Number(q.fareCharge),
        surcharge: Number(q.surcharge || 0),
        psc: Number(q.psc || 0),
        adults: Number(q.adults || 1),
        children: Number(q.children || 0),
        includeDraftId: draft?.id ?? null,
      });
      setOut(r.preview);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, draft?.id]);
  useEffect(() => {
    void run();
    // Run once on open (and when the draft being checked changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const input = 'h-9 w-full rounded-lg border border-line-strong px-2.5 text-sm';
  const set = (k: keyof typeof q) => (e: { target: { value: string } }) => setQ((x) => ({ ...x, [k]: k === 'origin' || k === 'destination' || k === 'agencyCode' ? e.target.value.toUpperCase() : e.target.value }));

  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-brand-600" /> Price check
        </span>
      }
      subtitle={draft ? `Live rules plus the draft "${draft.name}"` : 'A sample fare priced with the live rules'}
      actions={draft && (
        <Btn size="sm" variant="ghost" onClick={onClearDraft}>
          Live only
        </Btn>
      )}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <MiniField label="From">
            <input className={input} value={q.origin} maxLength={3} onChange={set('origin')} />
          </MiniField>
          <MiniField label="To">
            <input className={input} value={q.destination} maxLength={3} onChange={set('destination')} />
          </MiniField>
          <MiniField label="Channel">
            <select className={input} value={q.channel} onChange={set('channel')}>
              <option value="B2C">Consumer (B2C)</option>
              <option value="B2B">Business (B2B)</option>
            </select>
          </MiniField>
          <MiniField label="Agency code">
            <input className={input} value={q.agencyCode} disabled={q.channel !== 'B2B'} placeholder="optional" onChange={set('agencyCode')} />
          </MiniField>
          <MiniField label="Base fare (adult)">
            <input className={input} type="number" min={0} value={q.fareCharge} onChange={set('fareCharge')} />
          </MiniField>
          <MiniField label="Fuel surcharge">
            <input className={input} type="number" min={0} value={q.surcharge} onChange={set('surcharge')} />
          </MiniField>
          <MiniField label="Airport charge (PSC)">
            <input className={input} type="number" min={0} value={q.psc} onChange={set('psc')} />
          </MiniField>
          <div className="grid grid-cols-2 gap-2">
            <MiniField label="Adults">
              <input className={input} type="number" min={1} max={9} value={q.adults} onChange={set('adults')} />
            </MiniField>
            <MiniField label="Children">
              <input className={input} type="number" min={0} max={9} value={q.children} onChange={set('children')} />
            </MiniField>
          </div>
        </div>
        <Btn size="sm" variant="secondary" onClick={run} loading={busy} className="w-full">
          Price it
        </Btn>
        <ErrorNote msg={err} />
        {out && <QuoteBreakdown lines={out.lines} totals={out.totals} />}
      </div>
    </Panel>
  );
}

function MiniField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-0.5 block text-[11px] font-bold uppercase tracking-wider text-ink-faint">{label}</span>
      {children}
    </label>
  );
}

/** Lines and totals of a quote or preview. Used on the Pricing page and on booking detail. */
export function QuoteBreakdown({ lines, totals }: { lines: PriceQuoteLine[]; totals: PriceQuoteTotals }) {
  const sign = (c: PriceQuoteLine['component']) => (c === 'DISCOUNT' ? '−' : c === 'SUPPLIER_COST' || c === 'SUPPLIER_COMMISSION' || c === 'AGENCY_COMMISSION' ? '' : '+');
  return (
    <div className="space-y-3 text-sm">
      <table className="w-full">
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className={cx('border-b border-line/70 last:border-0', (l.component === 'AGENCY_COMMISSION' || l.component === 'SUPPLIER_COMMISSION') && 'text-ink-soft')}>
              <td className="py-1.5 pr-2">
                <div className="text-ink">{l.label}</div>
                <div className="text-xs text-ink-faint">
                  {l.paxCount} × {l.paxType === 'ADULT' ? 'adult' : 'child'}
                  {l.component === 'SUPPLIER_COMMISSION' && ' · already inside the net fare'}
                  {l.component === 'AGENCY_COMMISSION' && ' · paid to agency, not charged'}
                </div>
              </td>
              <td className="tabular whitespace-nowrap py-1.5 text-right">
                {sign(l.component)}
                {npr(l.amountTotal)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-mist px-3 py-2.5">
        <dt className="font-semibold text-ink">Customer pays</dt>
        <dd className="tabular text-right font-bold text-ink">{npr(totals.sellingPrice)}</dd>
        <dt className="text-ink-soft">Supplier cost</dt>
        <dd className="tabular text-right text-ink-soft">{npr(totals.supplierCost)}</dd>
        {totals.agencyCommission > 0 && (
          <>
            <dt className="text-ink-soft">Agency commission</dt>
            <dd className="tabular text-right text-ink-soft">{npr(totals.agencyCommission)}</dd>
          </>
        )}
        <dt className="font-semibold text-emerald-700">YatraHyve revenue</dt>
        <dd className="tabular text-right font-semibold text-emerald-700">{npr(totals.platformRevenue)}</dd>
      </dl>
    </div>
  );
}

// ---------------------------------------------------------------- agency markup limits (5.4)

export interface LimitsView {
  defaults: AgencyMarkupLimit[];
  overrides: { agencyId: string; agencyName: string; productType: AgencyMarkupProduct; minAmount: number; maxAmount: number; updatedAt: string }[];
}
const PRODUCT_LABEL: Record<AgencyMarkupProduct, string> = { FLIGHT: 'Domestic flights', BUS: 'Buses', ESIM: 'Travel eSIM', HOTEL: 'Hotels', TOUR: 'Tours and activities', RENTAL: 'Vehicle rentals' };
const per = (p: AgencyMarkupProduct) => (p === 'BUS' ? 'seat' : p === 'ESIM' ? 'eSIM' : p === 'HOTEL' ? 'room' : p === 'TOUR' ? 'traveller' : p === 'RENTAL' ? 'vehicle' : 'passenger');

/** Edit one product's limits for an agency (`agencyId`) or the default for all (`null`). */
export function LimitEditor({
  agencyId,
  limit,
  canManage,
  onSaved,
}: {
  agencyId: string | null;
  limit: AgencyMarkupLimit;
  canManage: boolean;
  onSaved: (v: LimitsView) => void;
}) {
  const [edit, setEdit] = useState<{ min: string; max: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const own = agencyId ? limit.source === 'AGENCY' : limit.source === 'DEFAULT';
  const save = async (value: { minAmount: number; maxAmount: number } | null) => {
    setBusy(true);
    setErr(null);
    try {
      onSaved(await api<LimitsView>('PUT', '/pricing/markup-limits', { agencyId, productType: limit.productType, limit: value }));
      setEdit(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const source = limit.source === 'AGENCY' ? 'This agency’s own limit' : limit.source === 'DEFAULT' ? (agencyId ? 'The default for all agencies' : 'Set by Operations') : 'Built in (not set yet)';
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ink">{PRODUCT_LABEL[limit.productType]}</p>
          <p className="text-sm tabular-nums text-ink">
            {npr(limit.minAmount)} to {npr(limit.maxAmount)} <span className="text-ink-soft">per {per(limit.productType)}</span>
          </p>
          <p className="text-xs text-ink-faint">{source}</p>
        </div>
        {canManage && !edit && (
          <div className="flex gap-1.5">
            <Btn size="sm" variant="secondary" onClick={() => setEdit({ min: String(limit.minAmount), max: String(limit.maxAmount) })}>
              <Pencil className="h-3.5 w-3.5" /> {own ? 'Change' : 'Set'}
            </Btn>
            {own && (
              <Btn size="sm" variant="ghost" loading={busy} onClick={() => void save(null)}>
                {agencyId ? 'Use the default' : 'Use built-in'}
              </Btn>
            )}
          </div>
        )}
      </div>
      {edit && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ minAmount: Number(edit.min), maxAmount: Number(edit.max) });
          }}
        >
          <label className="text-xs font-semibold text-ink-soft">
            Minimum (NPR)
            <input className="mt-1 block h-9 w-28 rounded-lg border border-line-strong px-2 text-sm" type="number" min={0} step="0.01" value={edit.min} onChange={(e) => setEdit({ ...edit, min: e.target.value })} />
          </label>
          <label className="text-xs font-semibold text-ink-soft">
            Maximum (NPR)
            <input className="mt-1 block h-9 w-28 rounded-lg border border-line-strong px-2 text-sm" type="number" min={0} step="0.01" value={edit.max} onChange={(e) => setEdit({ ...edit, max: e.target.value })} />
          </label>
          <Btn size="sm" type="submit" loading={busy} disabled={edit.min === '' || edit.max === ''}>
            Save
          </Btn>
          <Btn size="sm" type="button" variant="ghost" onClick={() => setEdit(null)}>
            Cancel
          </Btn>
        </form>
      )}
      <ErrorNote msg={err} />
    </div>
  );
}

function MarkupLimitsPanel({ canManage }: { canManage: boolean }) {
  const [v, setV] = useState<LimitsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<LimitsView>('/pricing/markup-limits')
      .then(setV)
      .catch((e) => setErr(e.message));
  }, []);
  return (
    <Panel title="Agency markup limits" subtitle="The least and most an agency can add as its own markup, for all agencies. Set one agency’s own limits on its page.">
      <ErrorNote msg={err} />
      {!v ? (
        <Loading rows={2} />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            {v.defaults.map((l) => (
              <LimitEditor key={l.productType} agencyId={null} limit={l} canManage={canManage} onSaved={setV} />
            ))}
          </div>
          {v.overrides.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-ink-faint">Agencies with their own limits</p>
              <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                {v.overrides.map((o) => (
                  <li key={`${o.agencyId}:${o.productType}`} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                    <Link to={`/agencies/${o.agencyId}`} className="font-medium text-brand-700 hover:underline">
                      {o.agencyName}
                    </Link>
                    <span className="tabular-nums text-ink-soft">
                      {PRODUCT_LABEL[o.productType]}: {npr(o.minAmount)} to {npr(o.maxAmount)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-ink-faint">The agency’s markup is its own money: it collects it from its customer, and it is never YatraHyve revenue.</p>
        </div>
      )}
    </Panel>
  );
}
