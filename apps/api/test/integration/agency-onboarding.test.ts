/**
 * 5.1: an agency registers on YatraHyve Business, sends its application with documents, Operations reviews
 * it (asks for changes, accepts documents, approves), and contracts are kept on file. Every step is audited
 * and the agency is told by email.
 */
import supertest from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/db/client';
import { createAgencyUser } from '../../src/modules/identity/agency.service';
import { setAgencyFiles } from '../../src/modules/identity/agency-onboarding';
import type { IMediaStorage } from '../../src/modules/cms/cms-media';
import { createHarness, waitFor, type Harness } from '../support/harness';
import { opsAgent } from '../support/staff';

const H = { 'X-Requested-With': 'yatrahyve' };
const PW = 'agency-password-1234';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

/** In-memory private storage, so the test can see exactly what was written and removed. */
class MemoryFiles implements IMediaStorage {
  files = new Map<string, Buffer>();
  async put(k: string, b: Buffer) {
    this.files.set(k, b);
  }
  async get(k: string) {
    return this.files.get(k) ?? null;
  }
  async remove(k: string) {
    this.files.delete(k);
  }
}

let h: Harness;
const files = new MemoryFiles();
let mgr: Awaited<ReturnType<typeof opsAgent>>;
let support: Awaited<ReturnType<typeof opsAgent>>;

function portal() {
  const agent = supertest.agent(h.app);
  return {
    agent,
    get: (u: string) => agent.get(`/api/b2b${u}`),
    post: (u: string, b: object = {}) => agent.post(`/api/b2b${u}`).set(H).send(b),
    patch: (u: string, b: object) => agent.patch(`/api/b2b${u}`).set(H).send(b),
    del: (u: string) => agent.delete(`/api/b2b${u}`).set(H),
    upload: (kind: string, bytes: Buffer, name = 'doc.pdf', type = 'application/pdf') =>
      agent.post(`/api/b2b/application/documents?kind=${kind}`).set(H).set('Content-Type', type).set('X-File-Name', encodeURIComponent(name)).send(bytes),
  };
}
type Portal = ReturnType<typeof portal>;

let seq = 0;
function application(over: { pan?: string; email?: string; agencyEmail?: string } = {}) {
  seq++;
  return {
    agency: {
      legalName: `Everest Holidays ${seq} Pvt. Ltd.`,
      tradeName: `Everest Holidays ${seq}`,
      panVatNumber: over.pan ?? String(600000000 + seq),
      email: over.agencyEmail ?? `office${seq}@everest.test`,
      phone: '+977 1 4410000',
      address: 'Thamel Marg, Ward 26',
      city: 'Kathmandu',
      website: 'https://everest.test',
      licenceNumber: `DOT-${seq}`,
      contactName: 'Mingma Sherpa',
    },
    user: { fullName: 'Mingma Sherpa', email: over.email ?? `owner${seq}@everest.test`, password: PW },
    acceptTerms: true,
  };
}

async function register(over: Parameters<typeof application>[0] = {}) {
  const p = portal();
  const body = application(over);
  const r = await p.post('/register', body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { p, body, agencyId: r.body.application.agency.id as string, res: r };
}

const auditFor = async (entityId: string) => (await db().select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, entityId))).map((a) => a.action);
const outbox = (agencyId: string) => db().select().from(schema.notificationOutbox).where(eq(schema.notificationOutbox.agencyId, agencyId));
const events = async (agencyId: string) => (await outbox(agencyId)).map((o) => o.event);

beforeAll(async () => {
  h = await createHarness({ PUBLIC_BUSINESS_URL: 'http://business.test' });
  setAgencyFiles(files);
  mgr = await opsAgent(h.app, h.db, 'agency-mgr@staff.test', 'AGENCY_MANAGER');
  support = await opsAgent(h.app, h.db, 'agency-support@staff.test', 'CUSTOMER_SUPPORT');
});

afterAll(async () => {
  await h.close();
});

describe('registration', () => {
  it('creates a pending agency and its admin, and signs them in to see only their application', async () => {
    const p = portal();
    const bad = await p.post('/register', { ...application(), acceptTerms: false });
    expect(bad.status).toBe(400);
    const weak = application();
    weak.user.password = 'short';
    expect((await p.post('/register', weak)).status).toBe(400);

    const { p: me, agencyId, res, body } = await register();
    expect(res.body.user).toMatchObject({ email: body.user.email, agency: { id: agencyId, status: 'PENDING' } });
    expect(res.body.user.permissions).toContain('b2b.profile.manage');
    expect(res.body.application).toMatchObject({ editable: true, missing: ['REGISTRATION_CERTIFICATE', 'PAN_VAT_CERTIFICATE'], agency: { panVatNumber: body.agency.panVatNumber, city: 'Kathmandu' } });
    const [a] = await db().select().from(schema.agencies).where(eq(schema.agencies.id, agencyId));
    expect(a).toMatchObject({ status: 'PENDING', registeredVia: 'SELF', code: expect.stringMatching(/^AG\d{5}$/) });

    // Signed in, but business features wait for approval.
    expect((await me.get('/auth/me')).body.user.agency.status).toBe('PENDING');
    const wallet = await me.get('/wallet');
    expect(wallet.status).toBe(403);
    expect(wallet.body.error.message).toMatch(/not approved/);
    expect(await auditFor(agencyId)).toContain('b2b.register');

    // The same PAN, or the same sign-in email, can't register twice.
    expect((await portal().post('/register', application({ pan: body.agency.panVatNumber }))).status).toBe(409);
    expect((await portal().post('/register', application({ email: body.user.email }))).status).toBe(409);
    // Signing in again works while the application is open.
    const again = portal();
    expect((await again.post('/auth/login', { email: body.user.email, password: PW })).status).toBe(200);
  });
});

describe('application, review and approval', () => {
  let p: Portal;
  let agencyId: string;
  let regId: string;

  it('the agency fills in its details and uploads documents into private storage', async () => {
    ({ p, agencyId } = await register());
    const patched = await p.patch('/application', { tradeName: 'Everest Holidays Thamel', website: null });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    expect(patched.body.application.agency).toMatchObject({ tradeName: 'Everest Holidays Thamel', website: null });
    expect((await p.patch('/application', { panVatNumber: '12' })).status).toBe(400);
    expect((await p.patch('/application', { status: 'APPROVED' })).status).toBe(400); // only details

    // The content decides, not the name or declared type.
    const fake = await p.upload('REGISTRATION_CERTIFICATE', Buffer.from('<html><script>alert(1)</script></html>'), 'cert.pdf');
    expect(fake.status).toBe(400);
    expect((await p.upload('NOT_A_KIND', PDF)).status).toBe(400);

    const up = await p.upload('REGISTRATION_CERTIFICATE', PDF, 'Company registration.pdf');
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    regId = up.body.document.id;
    expect(up.body.document).toMatchObject({ kind: 'REGISTRATION_CERTIFICATE', status: 'PENDING', contentType: 'application/pdf', fileName: 'Company registration.pdf' });
    expect(up.body.application.missing).toEqual(['PAN_VAT_CERTIFICATE']);
    const [row] = await db().select().from(schema.agencyDocuments).where(eq(schema.agencyDocuments.id, regId));
    expect(row.storageKey).toMatch(new RegExp(`^${agencyId}/documents/[0-9a-f-]+\\.pdf$`));
    expect(files.files.get(row.storageKey)?.equals(PDF)).toBe(true);

    // The agency can open its own file; it's never cached or run as a page.
    const f = await p.get(`/application/documents/${regId}/file`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(f.status).toBe(200);
    expect(f.headers['content-type']).toBe('application/pdf');
    expect(f.headers['cache-control']).toBe('private, no-store');
    expect(f.headers['content-security-policy']).toMatch(/sandbox/);
    expect((f.body as Buffer).equals(PDF)).toBe(true);
    // The public media route knows nothing about it.
    expect((await supertest(h.app).get(`/api/cms/media/${regId}`)).status).toBe(404);
  });

  it('can’t be sent without the required documents; once sent it is locked', async () => {
    const early = await p.post('/application/submit');
    expect(early.status).toBe(400);
    expect(early.body.error.details).toEqual({ missing: ['PAN_VAT_CERTIFICATE'] });
    expect((await p.upload('PAN_VAT_CERTIFICATE', PNG, 'pan.png', 'image/png')).status).toBe(201);

    const sent = await p.post('/application/submit', { note: 'All documents attached' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.application).toMatchObject({ editable: false, agency: { status: 'UNDER_REVIEW', submittedAt: expect.any(String) } });
    expect(sent.body.application.history[0]).toMatchObject({ toStatus: 'UNDER_REVIEW', reason: 'All documents attached', by: 'Mingma Sherpa' });
    expect(await events(agencyId)).toContain('AGENCY_APPLICATION_RECEIVED');

    expect((await p.patch('/application', { city: 'Pokhara' })).status).toBe(409);
    expect((await p.upload('OTHER', PDF)).status).toBe(409);
    expect((await p.post('/application/submit')).status).toBe(409);
  });

  it('Operations finds it, opens the documents (audited) and asks for a change', async () => {
    const list = await mgr.get('/api/admin/agencies?status=UNDER_REVIEW');
    expect(list.status).toBe(200);
    const row = list.body.agencies.find((a: { id: string }) => a.id === agencyId);
    expect(row).toMatchObject({ status: 'UNDER_REVIEW', docsWaiting: 2, registeredVia: 'SELF' });
    expect(list.body.counts.UNDER_REVIEW).toBeGreaterThanOrEqual(1);
    const byName = await mgr.get(`/api/admin/agencies?q=${encodeURIComponent('Everest Holidays Thamel')}`);
    expect(byName.body.agencies.map((a: { id: string }) => a.id)).toEqual([agencyId]);

    const detail = (await mgr.get(`/api/admin/agencies/${agencyId}`)).body;
    expect(detail.documents).toHaveLength(2);
    expect(detail.approvalBlockers.join(' ')).toMatch(/registration certificate, pan vat certificate/);
    expect(detail.history[0]).toMatchObject({ toStatus: 'UNDER_REVIEW', by: 'Mingma Sherpa' });

    // Support staff can see agencies (agency.view is not theirs either way) but never change them.
    expect((await support.get(`/api/admin/agencies/${agencyId}/documents/${regId}/file`)).status).toBe(403);
    const file = await mgr.get(`/api/admin/agencies/${agencyId}/documents/${regId}/file`);
    expect(file.status).toBe(200);
    expect(await auditFor(regId)).toContain('agency.document.view');

    // Approval needs accepted documents.
    const blocked = await mgr.post(`/api/admin/agencies/${agencyId}/status`).send({ status: 'APPROVED', reason: 'Looks fine' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details.blockers).toHaveLength(1);

    // A rejected document needs a reason the agency can act on.
    const pan = detail.documents.find((d: { kind: string }) => d.kind === 'PAN_VAT_CERTIFICATE');
    expect((await mgr.post(`/api/admin/agencies/${agencyId}/documents/${pan.id}/review`).send({ decision: 'REJECTED' })).status).toBe(400);
    expect((await mgr.post(`/api/admin/agencies/${agencyId}/documents/${pan.id}/review`).send({ decision: 'REJECTED', reason: 'The photo is blurred' })).status).toBe(200);
    expect((await mgr.post(`/api/admin/agencies/${agencyId}/documents/${regId}/review`).send({ decision: 'ACCEPTED' })).status).toBe(200);
    const back = await mgr.post(`/api/admin/agencies/${agencyId}/status`).send({ status: 'PENDING', reason: 'Please upload a clearer PAN certificate.' });
    expect(back.status).toBe(200);
    expect(await events(agencyId)).toContain('AGENCY_CHANGES_REQUESTED');
    expect(await auditFor(agencyId)).toEqual(expect.arrayContaining(['agency.status']));
    expect(await auditFor(pan.id)).toContain('agency.document.review');
  });

  it('the agency sees what to fix, replaces the document and sends it again', async () => {
    const app = (await p.get('/application')).body.application;
    expect(app).toMatchObject({ editable: true, lastMessage: 'Please upload a clearer PAN certificate.', missing: ['PAN_VAT_CERTIFICATE'] });
    expect(app.history[0]).toMatchObject({ toStatus: 'PENDING', by: 'YatraHyve' }); // staff names stay inside YatraHyve
    const pan = app.documents.find((d: { kind: string }) => d.kind === 'PAN_VAT_CERTIFICATE');
    expect(pan).toMatchObject({ status: 'REJECTED', reason: 'The photo is blurred' });

    // Accepted documents stay; the rejected one can go.
    expect((await p.del(`/application/documents/${regId}`)).status).toBe(409);
    const [panRow] = await db().select().from(schema.agencyDocuments).where(eq(schema.agencyDocuments.id, pan.id));
    expect((await p.del(`/application/documents/${pan.id}`)).status).toBe(200);
    expect(files.files.has(panRow.storageKey)).toBe(false);
    expect((await p.upload('PAN_VAT_CERTIFICATE', PDF, 'pan-clear.pdf')).status).toBe(201);
    expect((await p.post('/application/submit', { note: 'Clearer copy uploaded' })).status).toBe(200);
  });

  it('Operations accepts the documents and approves; the agency is told and can do business', async () => {
    const detail = (await mgr.get(`/api/admin/agencies/${agencyId}`)).body;
    for (const d of detail.documents.filter((x: { status: string }) => x.status === 'PENDING')) {
      expect((await mgr.post(`/api/admin/agencies/${agencyId}/documents/${d.id}/review`).send({ decision: 'ACCEPTED' })).status).toBe(200);
    }
    expect((await mgr.get(`/api/admin/agencies/${agencyId}`)).body.approvalBlockers).toEqual([]);
    expect((await support.post(`/api/admin/agencies/${agencyId}/status`).send({ status: 'APPROVED', reason: 'KYC complete' })).status).toBe(403);
    const ok = await mgr.post(`/api/admin/agencies/${agencyId}/status`).send({ status: 'APPROVED', reason: 'KYC complete' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.agency).toMatchObject({ status: 'APPROVED', approvedAt: expect.any(String) });

    const approved = (await outbox(agencyId)).find((o) => o.event === 'AGENCY_APPROVED')!;
    expect((approved.payload as Record<string, string>).portalUrl).toBe('http://business.test');
    const mail = await waitFor(
      async () => h.mailer.sent.find((m) => m.subject.includes('is approved on YatraHyve Business') && m.text.includes('http://business.test')),
      (m) => !!m,
    );
    expect(mail).toBeTruthy();

    expect((await p.get('/wallet')).status).toBe(200);
    const app = (await p.get('/application')).body.application;
    expect(app).toMatchObject({ editable: false, lastMessage: null, agency: { status: 'APPROVED' } });
    expect((await p.patch('/application', { city: 'Pokhara' })).status).toBe(409);
  });

  it('suspension and closure end access, with the reason sent to the agency', async () => {
    expect((await mgr.post(`/api/admin/agencies/${agencyId}/status`).send({ status: 'SUSPENDED', reason: 'Overdue balance' })).status).toBe(200);
    const me = await p.get('/auth/me');
    expect(me.status).toBe(403);
    expect(me.body.error.message).toMatch(/suspended/);
    // Re-approval after a suspension doesn't need the documents again.
    expect((await mgr.post(`/api/admin/agencies/${agencyId}/status`).send({ status: 'APPROVED', reason: 'Balance paid' })).status).toBe(200);
    expect((await p.get('/auth/me')).status).toBe(200);
    expect((await mgr.post(`/api/admin/agencies/${agencyId}/status`).send({ status: 'INACTIVE', reason: 'Closed at the agency’s request' })).status).toBe(200);
    expect((await p.get('/auth/me')).status).toBe(403);
    expect(await events(agencyId)).toEqual(expect.arrayContaining(['AGENCY_SUSPENDED', 'AGENCY_DEACTIVATED']));
    expect((await outbox(agencyId)).filter((o) => o.event === 'AGENCY_APPROVED')).toHaveLength(2);
  });
});

describe('rejection, roles and isolation', () => {
  it('a rejected agency can fix its application and send it again', async () => {
    const { p, agencyId } = await register();
    await p.upload('REGISTRATION_CERTIFICATE', PDF);
    await p.upload('PAN_VAT_CERTIFICATE', PDF);
    expect((await p.post('/application/submit')).status).toBe(200);
    expect((await mgr.post(`/api/admin/agencies/${agencyId}/status`).send({ status: 'REJECTED', reason: 'PAN does not match the company name' })).status).toBe(200);
    expect(await events(agencyId)).toContain('AGENCY_REJECTED');
    const app = (await p.get('/application')).body.application;
    expect(app).toMatchObject({ editable: true, lastMessage: 'PAN does not match the company name', agency: { status: 'REJECTED' } });
    expect((await p.patch('/application', { legalName: 'Everest Holidays and Treks Pvt. Ltd.' })).status).toBe(200);
    expect((await p.post('/application/submit')).status).toBe(200);
    expect((await p.get('/application')).body.application.agency.status).toBe('UNDER_REVIEW');
  });

  it('only users with b2b.profile.manage change the application; agencies never see each other’s files', async () => {
    const a = await register();
    const b = await register();
    const doc = (await a.p.upload('REGISTRATION_CERTIFICATE', PDF)).body.document.id as string;
    expect((await b.p.get(`/application/documents/${doc}/file`)).status).toBe(404);
    expect((await b.p.del(`/application/documents/${doc}`)).status).toBe(404);

    await createAgencyUser({ agencyId: a.agencyId, email: 'booker@everest.test', fullName: 'Booker', password: PW, roleCodes: ['AGENCY_BOOKER'] });
    const booker = portal();
    expect((await booker.post('/auth/login', { email: 'booker@everest.test', password: PW })).status).toBe(200);
    expect((await booker.get('/application')).status).toBe(200);
    expect((await booker.patch('/application', { city: 'Pokhara' })).status).toBe(403);
    expect((await booker.upload('OTHER', PDF)).status).toBe(403);
    expect((await booker.post('/application/submit')).status).toBe(403);
  });

  it('Operations can upload documents for an agency it created, and edit details (audited)', async () => {
    const created = (await mgr.post('/api/admin/agencies').send({ legalName: 'Annapurna Tours Pvt. Ltd.', email: 'hello@annapurna.test', panVatNumber: '609999999' })).body.agency;
    expect(created.registeredVia).toBe('OPS');
    const up = await mgr.agent
      .post(`/api/admin/agencies/${created.id}/documents?kind=PAN_VAT_CERTIFICATE`)
      .set(H)
      .set('Content-Type', 'application/pdf')
      .set('X-File-Name', 'pan.pdf')
      .send(PDF);
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect((await mgr.patch(`/api/admin/agencies/${created.id}`).send({ city: 'Pokhara', contactName: 'Sita Gurung' })).status).toBe(200);
    expect((await mgr.patch(`/api/admin/agencies/${created.id}`).send({ panVatNumber: application().agency.panVatNumber })).status).toBe(200);
    expect(await auditFor(created.id)).toEqual(expect.arrayContaining(['agency.create', 'agency.update']));
    const detail = (await mgr.get(`/api/admin/agencies/${created.id}`)).body;
    expect(detail.documents[0]).toMatchObject({ kind: 'PAN_VAT_CERTIFICATE', uploadedBy: 'YatraHyve' });
  });
});

describe('contracts and agreements', () => {
  it('Operations records an agreement, attaches the signed copy and ends it', async () => {
    const { agencyId } = await register();
    const base = `/api/admin/agencies/${agencyId}/contracts`;
    expect((await support.post(base).send({ kind: 'COMMISSION_AGREEMENT', title: 'x', startsOn: '2026-01-01' })).status).toBe(403);
    expect((await mgr.post(base).send({ kind: 'COMMISSION_AGREEMENT', title: 'Commission 2027', startsOn: '2027-01-01', endsOn: '2026-12-31' })).status).toBe(400);
    const c = await mgr.post(base).send({ kind: 'COMMISSION_AGREEMENT', title: 'Commission 2026', reference: 'YH/AG/2026/014', startsOn: '2026-01-01', endsOn: '2099-12-31', notes: '3% on domestic flights' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body.contract).toMatchObject({ state: 'ACTIVE', file: null, createdByName: 'AGENCY_MANAGER' });
    const id = c.body.contract.id as string;

    expect((await mgr.get(`${base}/${id}/file`)).status).toBe(404);
    const up = await mgr.agent.post(`${base}/${id}/file`).set(H).set('Content-Type', 'application/pdf').set('X-File-Name', 'signed.pdf').send(PDF);
    expect(up.status).toBe(200);
    expect(up.body.contract.file).toMatchObject({ fileName: 'signed.pdf', contentType: 'application/pdf' });
    const dl = await mgr.get(`${base}/${id}/file?download=1`);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toMatch(/^attachment; filename="signed.pdf"/);

    const later = await mgr.post(base).send({ kind: 'NDA', title: 'NDA', startsOn: '2099-01-01' });
    expect(later.body.contract.state).toBe('UPCOMING');
    expect((await mgr.post(`${base}/${id}/terminate`).send({ reason: 'Replaced by the 2027 agreement' })).body.contract).toMatchObject({ state: 'TERMINATED', terminatedReason: 'Replaced by the 2027 agreement' });
    expect((await mgr.post(`${base}/${id}/terminate`).send({ reason: 'again' })).status).toBe(409);
    expect((await mgr.agent.post(`${base}/${id}/file`).set(H).set('Content-Type', 'application/pdf').send(PDF)).status).toBe(409);

    const detail = (await mgr.get(`/api/admin/agencies/${agencyId}`)).body;
    expect(detail.contracts.map((x: { title: string }) => x.title)).toEqual(['NDA', 'Commission 2026']);
    expect(await auditFor(id)).toEqual(expect.arrayContaining(['agency.contract.create', 'agency.contract.file', 'agency.contract.view', 'agency.contract.terminate']));
  });
});

describe('password reset', () => {
  it('sends a code, never says whether the email exists, and ends old sessions', async () => {
    const { p, body } = await register();
    const anon = portal();
    expect((await anon.post('/auth/password/forgot', { email: 'nobody@everest.test' })).body).toMatchObject({ ok: true });
    expect((await anon.post('/auth/password/forgot', { email: body.user.email })).body).toMatchObject({ ok: true, expiresInMinutes: 15 });
    const mail = await waitFor(
      async () => h.mailer.sent.find((m) => m.to === body.user.email && m.subject.includes('Business password reset code')),
      (m) => !!m,
    );
    const code = mail!.text.match(/\b(\d{6})\b/)![1];
    const [o] = await db()
      .select()
      .from(schema.notificationOutbox)
      .where(and(eq(schema.notificationOutbox.event, 'AGENCY_PASSWORD_RESET_CODE'), eq(schema.notificationOutbox.recipient, body.user.email)));
    expect(o.sensitive).toBe(true);

    expect((await anon.post('/auth/password/verify', { email: body.user.email, code: code === '000000' ? '111111' : '000000' })).status).toBe(400);
    expect((await anon.post('/auth/password/verify', { email: body.user.email, code })).status).toBe(200);
    const NEW = 'a-brand-new-password-99';
    expect((await anon.post('/auth/password/reset', { email: body.user.email, code, password: NEW })).status).toBe(200);
    expect((await anon.post('/auth/password/reset', { email: body.user.email, code, password: NEW })).status).toBe(400); // used
    expect((await p.get('/auth/me')).status).toBe(401); // the old session ended
    expect((await anon.post('/auth/login', { email: body.user.email, password: PW })).status).toBe(401);
    expect((await anon.post('/auth/login', { email: body.user.email, password: NEW })).status).toBe(200);
  });
});
