import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUPPLIER_SETTINGS } from '@yatrahyve/shared';
import { db, schema } from '../../src/db/client';
import { SecretBox } from '../../src/core/secret-box';
import { SupplierGuard } from '../../src/core/supplier-guard';
import { AirlineRegistry } from '../../src/integrations/airlines/registry';
import { SupplierManager } from '../../src/modules/suppliers/supplier-manager';
import { createHarness, futureDate, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';

const KEY_A = 'a1'.repeat(32);
const KEY_B = Buffer.alloc(32, 9).toString('base64');

describe('secret box', () => {
  it('round-trips, binds the context and detects tampering', () => {
    const box = new SecretBox(KEY_A);
    const { encrypted } = box.seal('{"password":"hunter2"}', 'supplier:buddha-air');
    expect(encrypted).not.toContain('hunter2');
    expect(box.open(encrypted, 'supplier:buddha-air')).toBe('{"password":"hunter2"}');
    expect(() => box.open(encrypted, 'supplier:other')).toThrow();
    const parts = encrypted.split('.');
    parts[4] = Buffer.from('tampered').toString('base64url');
    expect(() => box.open(parts.join('.'), 'supplier:buddha-air')).toThrow();
  });

  it('decrypts with the previous key during rotation and flags re-encryption', () => {
    const old = new SecretBox(KEY_A);
    const { encrypted } = old.seal('secret', 'ctx');
    const rotated = new SecretBox(KEY_B, KEY_A);
    expect(rotated.open(encrypted, 'ctx')).toBe('secret');
    expect(rotated.needsRotation(encrypted)).toBe(true);
    expect(rotated.needsRotation(rotated.seal('secret', 'ctx').encrypted)).toBe(false);
    expect(() => new SecretBox(KEY_B).open(encrypted, 'ctx')).toThrow(/No key/);
    expect(() => new SecretBox(null).seal('x', 'ctx')).toThrow(/SUPPLIER_CREDENTIALS_KEY/);
  });
});

describe('supplier guard', () => {
  it('rate-limits with a token bucket', () => {
    let t = 0;
    const g = new SupplierGuard('x', { ...DEFAULT_SUPPLIER_SETTINGS, ratePerMinute: 2 }, undefined, () => t);
    expect(g.acquire().ok).toBe(true);
    expect(g.acquire().ok).toBe(true);
    expect(g.acquire()).toMatchObject({ ok: false, reason: 'RATE_LIMITED' });
    t += 30_000; // one token back
    expect(g.acquire().ok).toBe(true);
  });

  it('opens after consecutive failures, lets one trial through after cooldown, and recovers', () => {
    let t = 0;
    const events: string[] = [];
    const g = new SupplierGuard('x', { ratePerMinute: 1000, breakerFailureThreshold: 3, breakerCooldownSeconds: 10 }, (e) => events.push(e.type), () => t);
    g.recordFailure('timeout');
    g.recordFailure('timeout');
    g.recordSuccess(); // a success resets the streak
    g.recordFailure('timeout');
    g.recordFailure('timeout');
    expect(g.snapshot().state).toBe('CLOSED');
    g.recordFailure('timeout');
    expect(g.snapshot().state).toBe('OPEN');
    expect(g.acquire()).toMatchObject({ ok: false, reason: 'CIRCUIT_OPEN' });
    t += 10_000;
    expect(g.snapshot().state).toBe('HALF_OPEN');
    expect(g.acquire().ok).toBe(true); // the trial
    expect(g.acquire()).toMatchObject({ ok: false, reason: 'CIRCUIT_OPEN' }); // only one trial at a time
    g.recordFailure('still down');
    expect(g.snapshot().state).toBe('OPEN');
    t += 10_000;
    expect(g.acquire().ok).toBe(true);
    g.recordSuccess();
    expect(g.snapshot().state).toBe('CLOSED');
    expect(events).toEqual(['opened', 'opened', 'closed']);
  });
});

describe('suppliers in Operations', () => {
  let h: Harness;
  let mgr: Awaited<ReturnType<typeof opsAgent>>;
  const search = () => h.post('/api/flights/search').send({ origin: 'KTM', destination: 'PKR', departureDate: futureDate(10), tripType: 'ONE_WAY', adults: 1, children: 0 });

  beforeAll(async () => {
    h = await createHarness();
    mgr = await opsAgent(h.app, h.db, 'suppliers@x.test', 'SUPPLIER_MANAGER');
  });
  afterAll(async () => h.close());

  it('lists suppliers with mode, health and credential sources, never values', async () => {
    const r = await mgr.get('/api/admin/suppliers');
    expect(r.status).toBe(200);
    const s = r.body.suppliers.find((x: { code: string }) => x.code === 'buddha-air');
    expect(s).toMatchObject({ productType: 'FLIGHT', mode: 'mock', modeLabel: 'Test inventory', enabled: true, configured: true });
    expect(s.credentials.find((c: { key: string }) => c.key === 'password')).toMatchObject({ secret: true, source: 'environment' });
    expect(JSON.stringify(r.body)).not.toContain('stub-pass');
  });

  it('enforces supplier permissions', async () => {
    const support = await opsAgent(h.app, h.db, 'support@x.test', 'CUSTOMER_SUPPORT');
    expect((await support.get('/api/admin/suppliers')).status).toBe(403);
    const ops = await opsAgent(h.app, h.db, 'opsmgr@x.test', 'OPERATIONS_MANAGER');
    expect((await ops.get('/api/admin/suppliers')).status).toBe(200);
    expect((await ops.patch('/api/admin/suppliers/buddha-air').send({ enabled: false })).status).toBe(403);
    expect((await ops.put('/api/admin/suppliers/buddha-air/credentials').send({ values: { password: 'x' } })).status).toBe(403);
  });

  it('stores credentials encrypted, uses them, and audits field names only', async () => {
    expect((await search()).status).toBe(200);
    const put = await mgr.put('/api/admin/suppliers/buddha-air/credentials').send({ values: { password: 'wrong-password-xyz' } });
    expect(put.status).toBe(200);
    expect(put.body.supplier.credentials.find((c: { key: string }) => c.key === 'password').source).toBe('stored');
    expect(JSON.stringify(put.body)).not.toContain('wrong-password-xyz');

    const [row] = await db().select().from(schema.supplierCredentials);
    expect(row.encrypted).not.toContain('wrong-password-xyz');
    expect(row.fields).toEqual(['password']);
    const [log] = await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'supplier.credentials.update'));
    expect(JSON.stringify(log)).not.toContain('wrong-password-xyz');

    // The stub only accepts stub-pass, so the stored (wrong) password is what is being sent now.
    expect((await search()).status).not.toBe(200);

    const cleared = await mgr.del('/api/admin/suppliers/buddha-air/credentials');
    expect(cleared.body.supplier.credentials.find((c: { key: string }) => c.key === 'password').source).toBe('environment');
    expect((await search()).status).toBe(200);

    expect((await mgr.put('/api/admin/suppliers/buddha-air/credentials').send({ values: { apiKey: 'x' } })).status).toBe(400);
  });

  it('switching a supplier off stops new searches until it is switched back on', async () => {
    expect((await mgr.patch('/api/admin/suppliers/buddha-air').send({ enabled: false })).body.supplier).toMatchObject({ enabled: false, health: 'DISABLED' });
    const off = await search();
    expect(off.status === 200 ? off.body.outbound.length : 0).toBe(0);
    expect((await h.get('/api/meta')).body.airlines[0]).toMatchObject({ configured: false, testInventory: true });
    await mgr.patch('/api/admin/suppliers/buddha-air').send({ enabled: true });
    expect((await search()).body.outbound.length).toBeGreaterThan(0);
  });

  it('runs a health check and keeps the history', async () => {
    const r = await mgr.post('/api/admin/suppliers/buddha-air/health-check');
    expect(r.body.result).toMatchObject({ ok: true });
    expect(r.body.supplier.lastCheck).toMatchObject({ ok: true });
    const hist = await mgr.get('/api/admin/suppliers/buddha-air/health');
    expect(hist.body.history[0]).toMatchObject({ kind: 'probe', ok: true });
  });

  it('refuses to run a mock supplier in production', async () => {
    const prod = new SupplierManager({ ...h.env, NODE_ENV: 'production' }, new AirlineRegistry());
    await expect(prod.load()).rejects.toThrow(/mock .*cannot be enabled in production/);
  });
});

describe('circuit breaker against an unreachable supplier', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness({ BUDDHA_AIR_BASE_URL: 'http://127.0.0.1:9' });
  });
  afterAll(async () => h.close());

  it('pauses after repeated failures, stops sending, records it, and can be reset', async () => {
    const mgr = await opsAgent(h.app, h.db, 'sup@x.test', 'SUPPLIER_MANAGER');
    await mgr.patch('/api/admin/suppliers/buddha-air').send({ settings: { breakerFailureThreshold: 2, breakerCooldownSeconds: 600 } });
    const q = { origin: 'KTM', destination: 'PKR', departureDate: futureDate(10), tripType: 'ONE_WAY', adults: 1, children: 0 };
    for (let i = 0; i < 3; i++) await h.post('/api/flights/search').send(q);

    const view = (await mgr.get('/api/admin/suppliers')).body.suppliers.find((s: { code: string }) => s.code === 'buddha-air');
    expect(view.circuit.state).toBe('OPEN');
    expect(view.health).toBe('DOWN');
    const logs = await db().select().from(schema.apiTransactions).where(eq(schema.apiTransactions.outcome, 'CIRCUIT_OPEN'));
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.every((l) => l.durationMs === 0)).toBe(true);
    const events = await db().select().from(schema.supplierHealth).where(eq(schema.supplierHealth.kind, 'circuit_open'));
    expect(events.length).toBeGreaterThan(0);

    const reset = await mgr.post('/api/admin/suppliers/buddha-air/circuit/reset');
    expect(reset.body.supplier.circuit.state).toBe('CLOSED');
  });
});
