import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import {
  DEFAULT_SUPPLIER_SETTINGS,
  SUPPLIER_MODE_LABELS,
  type SupplierHealthStatus,
  type SupplierSettings,
  type SupplierView,
} from '@yatrahyve/shared';
import type { Env } from '../../config/env';
import { db, schema, type Db } from '../../db/client';
import { AppError } from '../../core/errors';
import { logger } from '../../core/logger';
import { SecretBox } from '../../core/secret-box';
import { configureGuard, getGuard, type GuardEvent } from '../../core/supplier-guard';
import type { AirlineRegistry } from '../../integrations/airlines/registry';
import type { IAirlineProvider } from '../../integrations/airlines/types';
import { BusRegistry } from '../../integrations/buses/registry';
import type { IBusSupplier } from '../../integrations/buses/types';
import { EsimRegistry } from '../../integrations/esim/registry';
import type { IEsimSupplier } from '../../integrations/esim/types';
import { IntlFlightRegistry } from '../../integrations/flights-intl/registry';
import type { IIntlFlightSupplier } from '../../integrations/flights-intl/types';
import { HotelRegistry } from '../../integrations/hotels/registry';
import type { IHotelSupplier } from '../../integrations/hotels/types';
import { TourRegistry } from '../../integrations/tours/registry';
import type { ITourSupplier } from '../../integrations/tours/types';
import { InsuranceRegistry } from '../../integrations/insurance/registry';
import type { IInsuranceSupplier } from '../../integrations/insurance/types';
import { RentalRegistry } from '../../integrations/rentals/registry';
import type { IRentalSupplier } from '../../integrations/rentals/types';
import { SUPPLIER_DEFINITIONS, supplierDefinition } from '../../integrations/suppliers/definitions';
import type { Credentials, SupplierAdapter, SupplierDefinition } from '../../integrations/suppliers/types';

const credContext = (code: string) => `supplier:${code}`;

export function normaliseSettings(raw: unknown, def?: SupplierDefinition | null): SupplierSettings {
  const r = (raw ?? {}) as Partial<SupplierSettings>;
  return { ...DEFAULT_SUPPLIER_SETTINGS, ...def?.defaultSettings, ...r };
}

/** Create a `suppliers` row for every known definition (idempotent; never overwrites Ops changes). */
export async function syncSuppliers(d: Db = db()) {
  for (const def of SUPPLIER_DEFINITIONS) {
    await d
      .insert(schema.suppliers)
      .values({ code: def.code, name: def.name, productType: def.productType, adapter: def.adapter, settings: normaliseSettings({}, def) })
      .onConflictDoNothing();
  }
}

interface Loaded {
  def: SupplierDefinition;
  row: typeof schema.suppliers.$inferSelect;
  adapter: SupplierAdapter;
  /** Ops switch AND deployment availability. */
  enabled: boolean;
  settings: SupplierSettings;
  stored: Credentials;
  storedFields: string[];
  credentialsUpdatedAt: Date | null;
  credentialError: string | null;
}

/**
 * Runtime view of all suppliers: builds adapters from deployment config + stored credentials,
 * keeps the airline registry and the HTTP guards in step with what Operations configured.
 */
/** Each loaded supplier's mode (production, sandbox, mock), for checks made away from the registries (7.3). */
const loadedModes = new Map<string, string>();
export const supplierMode = (code: string): string | null => loadedModes.get(code) ?? null;

export class SupplierManager {
  readonly box: SecretBox;
  private loaded = new Map<string, Loaded>();
  private version = '';

  constructor(
    private readonly env: Env,
    private readonly airlines: AirlineRegistry,
    private readonly buses: BusRegistry = new BusRegistry(),
    private readonly esims: EsimRegistry = new EsimRegistry(),
    private readonly intlFlights: IntlFlightRegistry = new IntlFlightRegistry(),
    private readonly hotels: HotelRegistry = new HotelRegistry(),
    private readonly tours: TourRegistry = new TourRegistry(),
    private readonly insurers: InsuranceRegistry = new InsuranceRegistry(),
    private readonly rentals: RentalRegistry = new RentalRegistry(),
  ) {
    this.box = new SecretBox(env.SUPPLIER_CREDENTIALS_KEY, env.SUPPLIER_CREDENTIALS_KEY_PREVIOUS);
  }

  private async currentVersion(): Promise<string> {
    const [a] = await db().select({ v: sql<string>`coalesce(max(${schema.suppliers.updatedAt})::text, '')` }).from(schema.suppliers);
    const [b] = await db().select({ v: sql<string>`coalesce(max(${schema.supplierCredentials.updatedAt})::text, '') || ':' || count(*)::text` }).from(schema.supplierCredentials);
    return `${a.v}|${b.v}`;
  }

  /** (Re)build every adapter. Throws if production would run a mock supplier. */
  async load(): Promise<void> {
    const rows = await db().select().from(schema.suppliers);
    const creds = await db().select().from(schema.supplierCredentials);
    const next = new Map<string, Loaded>();
    for (const def of SUPPLIER_DEFINITIONS) {
      const row = rows.find((r) => r.code === def.code);
      if (!row) continue;
      const cred = creds.find((c) => c.supplierId === row.id);
      let stored: Credentials = {};
      let credentialError: string | null = null;
      if (cred) {
        try {
          stored = JSON.parse(this.box.open(cred.encrypted, credContext(def.code))) as Credentials;
          if (this.box.needsRotation(cred.encrypted)) await this.writeCredentials(row.id, def.code, stored, cred.updatedBy);
        } catch (e) {
          credentialError = (e as Error).message;
          logger.error({ supplier: def.code, err: e }, 'Stored supplier credentials could not be decrypted; falling back to env');
        }
      }
      const effective: Credentials = {};
      for (const f of def.credentialFields) {
        const v = stored[f.key] ?? (f.envVar ? (this.env[f.envVar] as string | undefined) : undefined);
        if (v) effective[f.key] = v;
      }
      const adapter = def.build(this.env, effective);
      const enabled = row.enabled && def.defaultEnabled(this.env);
      if (this.env.NODE_ENV === 'production' && enabled && adapter.mode() === 'mock') {
        throw new Error(`Supplier ${def.code} is a mock (test inventory) and cannot be enabled in production`);
      }
      const settings = normaliseSettings(row.settings, def);
      configureGuard(def.code, settings, (e) => this.onGuardEvent(row.id, def.code, e));
      next.set(def.code, {
        def,
        row,
        adapter,
        enabled,
        settings,
        stored,
        storedFields: Array.isArray(cred?.fields) ? (cred!.fields as string[]) : [],
        credentialsUpdatedAt: cred?.updatedAt ?? null,
        credentialError,
      });
    }
    this.loaded = next;
    loadedModes.clear();
    for (const [code, l] of next) loadedModes.set(code, l.adapter.mode());
    const of = (p: string) => [...next.values()].filter((l) => l.def.productType === p && !l.def.contract);
    this.airlines.replace(of('FLIGHT').map((l) => ({ provider: l.adapter as IAirlineProvider, enabled: l.enabled })));
    this.intlFlights.replace([...next.values()].filter((l) => l.def.contract === 'intl-flight').map((l) => ({ provider: l.adapter as IIntlFlightSupplier, enabled: l.enabled })));
    this.buses.replace(of('BUS').map((l) => ({ provider: l.adapter as IBusSupplier, enabled: l.enabled })));
    this.esims.replace(of('ESIM').map((l) => ({ provider: l.adapter as IEsimSupplier, enabled: l.enabled })));
    this.hotels.replace(of('HOTEL').map((l) => ({ provider: l.adapter as IHotelSupplier, enabled: l.enabled })));
    this.tours.replace(of('TOUR').map((l) => ({ provider: l.adapter as ITourSupplier, enabled: l.enabled })));
    this.insurers.replace(of('INSURANCE').map((l) => ({ provider: l.adapter as IInsuranceSupplier, enabled: l.enabled })));
    this.rentals.replace(of('RENTAL').map((l) => ({ provider: l.adapter as IRentalSupplier, enabled: l.enabled })));
    const pauses = await db()
      .select({ supplier: schema.suppliers.code, origin: schema.supplierRoutePauses.origin, destination: schema.supplierRoutePauses.destination })
      .from(schema.supplierRoutePauses)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierRoutePauses.supplierId));
    this.airlines.setRoutePauses(pauses);
    this.buses.setRoutePauses(pauses);
    this.intlFlights.setRoutePauses(pauses);
    this.version = await this.currentVersion();
  }

  /** Pick up changes made through another API instance. */
  async refreshIfChanged(): Promise<boolean> {
    if ((await this.currentVersion()) === this.version) return false;
    await this.load();
    return true;
  }

  private onGuardEvent(supplierId: string, code: string, e: GuardEvent) {
    const values =
      e.type === 'opened'
        ? { supplierId, kind: 'circuit_open', ok: false, message: `Paused after ${e.failures} consecutive failures: ${e.reason}` }
        : { supplierId, kind: 'circuit_closed', ok: true, message: 'Recovered' };
    (e.type === 'opened' ? logger.warn : logger.info).call(logger, { supplier: code, ...values }, 'Supplier circuit changed');
    db()
      .insert(schema.supplierHealth)
      .values(values)
      .catch((err) => logger.error({ err }, 'Failed to record supplier circuit event'));
  }

  private get(code: string): Loaded {
    const l = this.loaded.get(code);
    if (!l) throw new AppError('NOT_FOUND', 'Supplier not found');
    return l;
  }

  private async writeCredentials(supplierId: string, code: string, values: Credentials, actorId: string | null) {
    const fields = Object.keys(values).sort();
    if (!fields.length) {
      await db().delete(schema.supplierCredentials).where(eq(schema.supplierCredentials.supplierId, supplierId));
      return;
    }
    const { encrypted, keyId } = this.box.seal(JSON.stringify(values), credContext(code));
    await db()
      .insert(schema.supplierCredentials)
      .values({ supplierId, encrypted, keyId, fields, updatedBy: actorId, updatedAt: new Date() })
      .onConflictDoUpdate({ target: schema.supplierCredentials.supplierId, set: { encrypted, keyId, fields, updatedBy: actorId, updatedAt: new Date() } });
  }

  /** Set (string) or clear (null) stored credential fields. Unmentioned fields are kept. */
  async setCredentials(code: string, values: Record<string, string | null>, actorId: string): Promise<string[]> {
    const l = this.get(code);
    if (l.credentialError) throw new AppError('CONFLICT', `Stored credentials can't be read (${l.credentialError}); clear them first`);
    const known = new Set(l.def.credentialFields.map((f) => f.key));
    const unknown = Object.keys(values).filter((k) => !known.has(k));
    if (unknown.length) throw new AppError('VALIDATION_ERROR', `Unknown credential field: ${unknown.join(', ')}`);
    const next: Credentials = { ...l.stored };
    for (const [k, v] of Object.entries(values)) {
      if (v === null || v === '') delete next[k];
      else next[k] = v;
    }
    await this.writeCredentials(l.row.id, code, next, actorId);
    await db().update(schema.suppliers).set({ updatedAt: new Date(), updatedBy: actorId }).where(eq(schema.suppliers.id, l.row.id));
    await this.load();
    return Object.keys(values);
  }

  /** Remove every stored field (e.g. after a key loss), reverting to env configuration. */
  async clearCredentials(code: string, actorId: string) {
    const l = this.get(code);
    await db().delete(schema.supplierCredentials).where(eq(schema.supplierCredentials.supplierId, l.row.id));
    await db().update(schema.suppliers).set({ updatedAt: new Date(), updatedBy: actorId }).where(eq(schema.suppliers.id, l.row.id));
    await this.load();
  }

  async update(code: string, patch: { enabled?: boolean; priority?: number; settings?: Partial<SupplierSettings> }, actorId: string) {
    const l = this.get(code);
    if (patch.enabled && this.env.NODE_ENV === 'production' && l.adapter.mode() === 'mock') {
      throw new AppError('CONFLICT', 'A mock supplier (test inventory) cannot be enabled in production');
    }
    if (patch.enabled && !l.def.defaultEnabled(this.env)) {
      throw new AppError('CONFLICT', `${l.def.name} is switched off in this deployment's configuration`);
    }
    if (patch.enabled && !l.row.enabled) {
      const [p] = await db().select({ status: schema.supplierProfiles.verificationStatus }).from(schema.supplierProfiles).where(eq(schema.supplierProfiles.supplierId, l.row.id));
      const status = p?.status ?? 'PENDING';
      if (status === 'SUSPENDED') throw new AppError('CONFLICT', `${l.def.name} is suspended. Lift the suspension in its profile before switching it on`);
      // Live inventory needs a verified supplier; sandboxes and test inventory don't.
      if (l.adapter.mode() === 'production' && status !== 'VERIFIED') throw new AppError('CONFLICT', `Verify ${l.def.name} in its profile before switching on live bookings`);
    }
    await db()
      .update(schema.suppliers)
      .set({
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
        ...(patch.settings ? { settings: { ...l.settings, ...patch.settings } } : {}),
        updatedAt: new Date(),
        updatedBy: actorId,
      })
      .where(eq(schema.suppliers.id, l.row.id));
    await this.load();
  }

  resetCircuit(code: string) {
    this.get(code);
    getGuard(code)?.reset();
  }

  async healthCheck(code: string) {
    const l = this.get(code);
    const r = l.adapter.isConfigured() ? await l.adapter.healthCheck() : { ok: false, latencyMs: 0, message: 'Not configured' };
    await db().insert(schema.supplierHealth).values({ supplierId: l.row.id, kind: 'probe', ok: r.ok, latencyMs: r.latencyMs, message: r.message?.slice(0, 500) ?? null });
    return r;
  }

  /** Scheduled probe of every enabled, configured supplier; prunes history older than 7 days. */
  async healthCheckAll() {
    const out: Record<string, boolean> = {};
    for (const l of this.loaded.values()) {
      if (!l.enabled || !l.adapter.isConfigured()) continue;
      out[l.def.code] = (await this.healthCheck(l.def.code)).ok;
    }
    await db().delete(schema.supplierHealth).where(lt(schema.supplierHealth.createdAt, new Date(Date.now() - 7 * 86400_000)));
    return out;
  }

  async history(code: string, limit = 50) {
    const l = this.get(code);
    return db().select().from(schema.supplierHealth).where(eq(schema.supplierHealth.supplierId, l.row.id)).orderBy(desc(schema.supplierHealth.createdAt)).limit(limit);
  }

  async views(): Promise<SupplierView[]> {
    const since = new Date(Date.now() - 86400_000);
    const stats = await db()
      .select({
        provider: schema.apiTransactions.provider,
        total: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) filter (where ${schema.apiTransactions.outcome} <> 'SUCCESS')::int`,
        avgMs: sql<number>`coalesce(avg(${schema.apiTransactions.durationMs}) filter (where ${schema.apiTransactions.outcome} = 'SUCCESS'), 0)::int`,
      })
      .from(schema.apiTransactions)
      .where(gte(schema.apiTransactions.createdAt, since))
      .groupBy(schema.apiTransactions.provider);
    const out: SupplierView[] = [];
    for (const l of [...this.loaded.values()].sort((a, b) => a.row.priority - b.row.priority || a.def.name.localeCompare(b.def.name))) {
      const [last] = await db()
        .select()
        .from(schema.supplierHealth)
        .where(and(eq(schema.supplierHealth.supplierId, l.row.id), eq(schema.supplierHealth.kind, 'probe')))
        .orderBy(desc(schema.supplierHealth.createdAt))
        .limit(1);
      const s = stats.find((x) => x.provider === l.def.code) ?? { total: 0, failed: 0, avgMs: 0 };
      const circuit = getGuard(l.def.code)?.snapshot() ?? { state: 'CLOSED' as const, consecutiveFailures: 0, openedAt: null };
      const configured = l.adapter.isConfigured();
      const mode = l.adapter.mode();
      out.push({
        code: l.def.code,
        name: l.def.name,
        productType: l.def.productType,
        mode,
        modeLabel: SUPPLIER_MODE_LABELS[mode],
        enabled: l.enabled,
        configured,
        priority: l.row.priority,
        settings: l.settings,
        credentials: l.def.credentialFields.map((f) => ({
          key: f.key,
          label: f.label,
          secret: f.secret,
          required: f.required,
          source: l.stored[f.key] ? 'stored' : f.envVar && this.env[f.envVar] ? 'environment' : null,
        })),
        credentialsUpdatedAt: l.credentialsUpdatedAt?.toISOString() ?? null,
        circuit,
        health: healthOf(l.enabled, configured, circuit.state, last, s),
        lastCheck: last ? { ok: last.ok, latencyMs: last.latencyMs, message: last.message, at: last.createdAt.toISOString() } : null,
        calls24h: s,
        capabilities: 'capabilities' in l.adapter ? ((l.adapter as IAirlineProvider | IBusSupplier | IEsimSupplier | IHotelSupplier | ITourSupplier | IInsuranceSupplier | IRentalSupplier).capabilities as unknown as Record<string, boolean | string>) : {},
      });
    }
    return out;
  }

  credentialProblem(code: string): string | null {
    return this.get(code).credentialError;
  }

  isKnown(code: string): boolean {
    return supplierDefinition(code) !== null && this.loaded.has(code);
  }
}

function healthOf(
  enabled: boolean,
  configured: boolean,
  circuit: string,
  last: { ok: boolean; createdAt: Date } | undefined,
  s: { total: number; failed: number },
): SupplierHealthStatus {
  if (!enabled) return 'DISABLED';
  if (!configured) return 'NOT_CONFIGURED';
  if (circuit === 'OPEN') return 'DOWN';
  const recentFail = last && !last.ok && Date.now() - last.createdAt.getTime() < 30 * 60_000;
  if (recentFail) return 'DOWN';
  if (s.total >= 5) {
    const rate = 1 - s.failed / s.total;
    if (rate < 0.85) return 'DOWN';
    if (rate < 0.97) return 'DEGRADED';
    return 'HEALTHY';
  }
  return last?.ok ? 'HEALTHY' : 'UNKNOWN';
}
