import { Router } from 'express';
import { z } from 'zod';
import { TRAVELLER_TITLES } from '@yatrahyve/shared';
import { asyncHandler, audit, parse } from '../core/http';
import { limiter } from '../core/rate-limit';
import { issueCustomerSession, requireCustomer } from '../modules/auth/auth';
import {
  addTraveller,
  canSend,
  changePassword,
  confirmVerificationCode,
  deleteTraveller,
  listTravellers,
  loadUser,
  paymentHistory,
  PHONE_RE,
  normalisePhone,
  sendVerificationCode,
  toProfile,
  updateProfile,
  updateTraveller,
} from '../modules/customers/account.service';
import { preferences, setMarketingConsent } from '../modules/marketing/consent.service';
import { db } from '../db/client';

const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
const OTP = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');
const PASSWORD = z.string().min(10, 'Password must be at least 10 characters').max(128);

export const travellerSchema = z
  .object({
    title: z.enum(TRAVELLER_TITLES),
    firstName: z.string().trim().min(1, 'First name is required').max(40).regex(NAME, 'Use English letters only'),
    lastName: z.string().trim().min(1, 'Last name is required').max(40).regex(NAME, 'Use English letters only'),
    gender: z.enum(['MALE', 'FEMALE']),
    dateOfBirth: z.iso.date().nullish(),
    nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code'),
  })
  .refine((t) => !t.dateOfBirth || t.dateOfBirth <= new Date().toISOString().slice(0, 10), { path: ['dateOfBirth'], message: 'Date of birth can’t be in the future' });

const PURPOSE = z.enum(['email', 'phone']).transform((p) => p.toUpperCase() as 'EMAIL' | 'PHONE');

/** Signed-in customer's own account (milestone 2.1), mounted under /api. */
export function accountRoutes(): Router {
  const r = Router();
  const codeLimiter = limiter(15 * 60_000, 10);
  const passwordLimiter = limiter(15 * 60_000, 10);

  /** Profile plus what this server can verify (SMS may not be connected). */
  r.get(
    '/me/profile',
    requireCustomer,
    asyncHandler(async (req, res) => {
      const u = await loadUser(req.customer!.sub);
      res.json({ profile: toProfile(u), canVerifyPhone: canSend(req.ctx, 'PHONE') });
    }),
  );

  // 4.5: marketing email preferences, logged with every change.
  r.get(
    '/me/marketing',
    requireCustomer,
    asyncHandler(async (req, res) => {
      res.json(await preferences(req.customer!.sub));
    }),
  );
  r.put(
    '/me/marketing',
    requireCustomer,
    asyncHandler(async (req, res) => {
      const { marketingConsent } = parse(z.object({ marketingConsent: z.boolean() }), req.body);
      const changed = await db().transaction((tx) => setMarketingConsent(tx, req.customer!.sub, marketingConsent, { source: 'ACCOUNT', req }));
      if (changed) await audit(req, marketingConsent ? 'customer.marketing.opt_in' : 'customer.marketing.opt_out', { type: 'user', id: req.customer!.sub });
      res.json(await preferences(req.customer!.sub));
    }),
  );

  r.patch(
    '/me/profile',
    requireCustomer,
    asyncHandler(async (req, res) => {
      const body = parse(
        z.object({
          fullName: z.string().trim().min(2).max(120),
          phone: z
            .string()
            .trim()
            .max(20)
            .transform((s) => (s ? normalisePhone(s) : null))
            .pipe(z.string().regex(PHONE_RE, 'Enter a valid mobile number').nullable())
            .nullish(),
        }),
        req.body,
      );
      const { profile, changed } = await updateProfile(req.customer!.sub, { fullName: body.fullName, phone: body.phone ?? null });
      if (changed.fullName || changed.phone) await audit(req, 'customer.profile.update', { type: 'user', id: profile.id }, { fields: Object.keys(changed).filter((k) => changed[k as keyof typeof changed]) });
      res.json({ profile });
    }),
  );

  r.post(
    '/me/password',
    requireCustomer,
    passwordLimiter,
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ currentPassword: z.string().min(1).max(128), newPassword: PASSWORD }), req.body);
      const u = await changePassword(req.customer!.sub, body.currentPassword, body.newPassword);
      issueCustomerSession(res, req.ctx, u); // this device stays signed in; others are signed out
      await audit(req, 'customer.password.change', { type: 'user', id: u.id });
      res.json({ ok: true });
    }),
  );

  r.post(
    '/me/verify/:purpose/send',
    requireCustomer,
    codeLimiter,
    asyncHandler(async (req, res) => {
      const purpose = parse(PURPOSE, req.params.purpose);
      const out = await sendVerificationCode(req.ctx, await loadUser(req.customer!.sub), purpose);
      res.json({ sent: true, ...out });
    }),
  );

  r.post(
    '/me/verify/:purpose',
    requireCustomer,
    codeLimiter,
    asyncHandler(async (req, res) => {
      const purpose = parse(PURPOSE, req.params.purpose);
      const { code } = parse(z.object({ code: OTP }), req.body);
      const profile = await confirmVerificationCode(req.customer!.sub, purpose, code);
      await audit(req, `customer.${purpose.toLowerCase()}.verified`, { type: 'user', id: profile.id });
      res.json({ profile });
    }),
  );

  // ---------------- saved travellers
  r.get(
    '/me/travellers',
    requireCustomer,
    asyncHandler(async (req, res) => res.json({ travellers: await listTravellers(req.customer!.sub) })),
  );
  r.post(
    '/me/travellers',
    requireCustomer,
    asyncHandler(async (req, res) => res.status(201).json({ traveller: await addTraveller(req.customer!.sub, parse(travellerSchema, req.body)) })),
  );
  r.put(
    '/me/travellers/:id',
    requireCustomer,
    asyncHandler(async (req, res) => res.json({ traveller: await updateTraveller(req.customer!.sub, parse(z.string().uuid(), req.params.id), parse(travellerSchema, req.body)) })),
  );
  r.delete(
    '/me/travellers/:id',
    requireCustomer,
    asyncHandler(async (req, res) => {
      await deleteTraveller(req.customer!.sub, parse(z.string().uuid(), req.params.id));
      res.json({ ok: true });
    }),
  );

  r.get(
    '/me/payments',
    requireCustomer,
    asyncHandler(async (req, res) => res.json(await paymentHistory(req.customer!.sub))),
  );

  return r;
}
