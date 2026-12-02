import supertest from 'supertest';
import { expect } from 'vitest';
import type { Db } from '../../src/db/client';
import { createStaff } from '../../src/modules/identity/staff.service';

/** Create a staff account with the given role codes (default roles from @yatrahyve/shared). */
export const insertStaff = (db: Db, email: string, roles: string | string[], password: string, fullName?: string) =>
  createStaff({ email, fullName: fullName ?? (Array.isArray(roles) ? roles.join(' + ') : roles), password, roleCodes: Array.isArray(roles) ? roles : [roles] }, db);

/** Staff member signed in to Operations. */
export async function opsAgent(app: unknown, db: Db, email: string, roles: string | string[], password = 'admin-password-123') {
  await insertStaff(db, email, roles, password);
  const agent = supertest.agent(app as never);
  const r = await agent.post('/api/admin/auth/login').set('X-Requested-With', 'yatrahyve').send({ email, password });
  expect(r.status).toBe(200);
  return {
    agent,
    get: (u: string) => agent.get(u),
    post: (u: string) => agent.post(u).set('X-Requested-With', 'yatrahyve'),
    patch: (u: string) => agent.patch(u).set('X-Requested-With', 'yatrahyve'),
    put: (u: string) => agent.put(u).set('X-Requested-With', 'yatrahyve'),
    del: (u: string) => agent.delete(u).set('X-Requested-With', 'yatrahyve'),
  };
}
