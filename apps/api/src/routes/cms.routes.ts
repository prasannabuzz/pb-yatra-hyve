import express, { Router, type Request } from 'express';
import { and, asc, desc, eq, gte, ilike, isNull, like, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  CMS_AREAS,
  CMS_CAPABILITIES,
  CMS_ROLES,
  CMS_SINGLETONS,
  CMS_TYPES,
  CMS_TYPE_AREA,
  CAMPAIGN_AUDIENCES,
  DEFAULT_SITE_SETTINGS,
  type CampaignData,
  SEO_DESCRIPTION_MIN,
  SEO_TITLE_MAX,
  entryPath as seoPath,
  type CmsType,
} from '@yatrahyve/shared';
import { limiter } from '../core/rate-limit';
import { db, schema } from '../db/client';
import { AppError } from '../core/errors';
import { asyncHandler, parse } from '../core/http';
import { inArray } from 'drizzle-orm';
import { maskValue } from '../core/mask';
import { hashPassword, verifyPassword } from '../modules/auth/auth';
import { listAirports } from '../modules/airports/airports.service';
import { listBusCities } from '../modules/buses/bus.service';
import { couponUsageForEntry, linkableCoupons } from '../modules/cms/cms-coupons';
import { getCouponLimits } from '../modules/pricing/coupons.service';
import { canEditEntry, getPermissionMatrix, hasArea, hasCap, requireCap, requireCms, savePermissionMatrix, signPreviewToken, toCmsActor, type CmsActor } from '../modules/cms/cms-auth';
import { clearStaffSession, issueStaffSession, staffLogin } from '../modules/identity/staff-auth';
import { bumpTokenVersion, createStaff, replaceStaffRoles, roleIdsByCode } from '../modules/identity/staff.service';
import { invalidatePermissionCache } from '../modules/identity/rbac.service';
import {
  cmsAudit,
  createEntry,
  getEntry,
  getSingleton,
  getSiteSettings,
  listEntries,
  listVersions,
  liveState,
  reorderEntries,
  restoreEntry,
  softDeleteEntry,
  toAdminEntry,
  transitionEntry,
  updateEntry,
  userNames,
  type EntryRow,
} from '../modules/cms/cms-entries.service';
import { deleteMedia, listMedia, mediaUsage, replaceMedia, toAdminMedia, uploadMedia } from '../modules/cms/cms-media';
import { bustCmsCache } from '../modules/cms/cms-cache';
import { audienceSize, campaignSend, previewCampaign } from '../modules/marketing/campaigns.service';
import { TYPE_SCHEMAS } from '../modules/cms/cms-schemas';
import { getSeoSettings, invalidRobotsLines, robotsTxt, saveSeoSettings, siteBaseUrl } from '../modules/cms/cms-seo';

const typeSchema = z.enum(CMS_TYPES);
const uuid = z.string().uuid();
const TRANSITIONS = ['submit', 'approve', 'reject', 'publish', 'schedule', 'unpublish', 'archive'] as const;

function cmsUserOut(a: CmsActor) {
  return { id: a.sub, email: a.email, fullName: a.fullName, role: a.role, roles: a.roles, isCmsAdmin: a.isCmsAdmin, policy: a.policy, mustChangePassword: a.mustChangePassword };
}

/** Staff with at least one CMS role, with their CMS role and whether their access is CMS-only. */
async function cmsStaff() {
  const links = await db()
    .select({ staffUserId: schema.staffUserRoles.staffUserId, code: schema.roles.code })
    .from(schema.staffUserRoles)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.staffUserRoles.roleId));
  const cmsCodes = new Set<string>(CMS_ROLES);
  const ids = [...new Set(links.filter((l) => cmsCodes.has(l.code)).map((l) => l.staffUserId))];
  if (!ids.length) return [];
  const users = await db()
    .select({ id: schema.staffUsers.id, email: schema.staffUsers.email, fullName: schema.staffUsers.fullName, isActive: schema.staffUsers.isActive, lastLoginAt: schema.staffUsers.lastLoginAt, createdAt: schema.staffUsers.createdAt, lockedUntil: schema.staffUsers.lockedUntil, mustChangePassword: schema.staffUsers.mustChangePassword })
    .from(schema.staffUsers)
    .where(and(inArray(schema.staffUsers.id, ids), isNull(schema.staffUsers.deletedAt)))
    .orderBy(asc(schema.staffUsers.fullName));
  // Content assigned to each person (not deleted), so disabling someone shows what needs a new owner.
  const assigned = await db()
    .select({ id: schema.cmsEntries.assignedTo, n: sql<number>`count(*)::int` })
    .from(schema.cmsEntries)
    .where(and(inArray(schema.cmsEntries.assignedTo, ids), isNull(schema.cmsEntries.deletedAt)))
    .groupBy(schema.cmsEntries.assignedTo);
  return users.map((u) => {
    const codes = links.filter((l) => l.staffUserId === u.id).map((l) => l.code);
    return { ...u, assignedCount: assigned.find((a) => a.id === u.id)?.n ?? 0, role: (CMS_ROLES.find((c) => codes.includes(c)) ?? null) as (typeof CMS_ROLES)[number] | null, cmsOnly: codes.every((c) => cmsCodes.has(c)) };
  });
}

export function cmsAdminRoutes(): Router {
  const r = Router();
  // Rich-text bodies are larger than the API-wide JSON limit.
  r.use(express.json({ limit: '1mb' }));
  const loginLimiter = limiter(15 * 60_000, 10);

  const me = (req: Request) => req.cms!;
  const entryOut = (req: Request, e: EntryRow, names?: Map<string, string>) => ({ ...toAdminEntry(e, names), canEdit: canEditEntry(me(req), e) });

  // ---------------------------------------------------------------- auth

  r.post(
    '/auth/login',
    loginLimiter,
    asyncHandler(async (req, res) => {
      const actor = toCmsActor(await staffLogin(req, res, 'cms'));
      req.cms = actor;
      res.json({ user: cmsUserOut(actor) });
    }),
  );

  r.post('/auth/logout', (_req, res) => {
    clearStaffSession(res, 'cms');
    res.json({ ok: true });
  });

  r.use(requireCms());

  /** Coupon entries (4.2) hold codes that may not be public yet: only people who work on coupons, or approve, see them. */
  const seesType = (req: Request, type: string) => type !== 'coupon' || hasArea(me(req), 'coupons') || hasCap(me(req), 'approve');
  const visible = <T extends { type: string }>(req: Request, rows: T[]) => rows.filter((e) => seesType(req, e.type));
  const visibleEntry = async (req: Request, id: string) => {
    const e = await getEntry(id);
    if (!seesType(req, e.type)) throw new AppError('NOT_FOUND', 'Content not found');
    return e;
  };

  r.get('/auth/me', (req, res) => {
    res.json({ user: cmsUserOut(me(req)) });
  });

  r.post(
    '/auth/password',
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(12, 'Use at least 12 characters').max(128) }), req.body);
      const [u] = await db().select().from(schema.staffUsers).where(eq(schema.staffUsers.id, me(req).sub));
      if (!(await verifyPassword(body.currentPassword, u.passwordHash))) throw new AppError('VALIDATION_ERROR', 'Current password is incorrect');
      if (body.newPassword === body.currentPassword) throw new AppError('VALIDATION_ERROR', 'Choose a password different from the current one');
      // New password signs the person out everywhere (both apps); this session is re-issued.
      await db().transaction(async (tx) => {
        await tx.update(schema.staffUsers).set({ passwordHash: await hashPassword(body.newPassword), mustChangePassword: false, updatedAt: new Date() }).where(eq(schema.staffUsers.id, u.id));
        await bumpTokenVersion(tx, u.id);
      });
      issueStaffSession(res, req.ctx, 'cms', { id: u.id, tokenVersion: u.tokenVersion + 1 });
      await cmsAudit(req, 'password_change', { type: 'staff_user', id: u.id });
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- dashboard

  r.get(
    '/dashboard',
    asyncHandler(async (req, res) => {
      const rows = visible(req, await listEntries({ limit: 5000 }));
      const now = new Date();
      const live = (t: CmsType) => rows.filter((e) => e.type === t && liveState(e, now) === 'live').length;
      const count = (t: CmsType, ...s: string[]) => rows.filter((e) => e.type === t && s.includes(e.status)).length;
      const names = await userNames();
      const scheduled = rows
        .filter((e) => e.status === 'SCHEDULED' || (e.publishedData && e.startsAt && e.startsAt > now))
        .map((e) => ({ ...entryOut(req, e, names), at: (e.status === 'SCHEDULED' ? e.scheduledAt : e.startsAt)?.toISOString() ?? null, kind: e.status === 'SCHEDULED' ? 'publish' : 'starts' }))
        .sort((a, b) => String(a.at).localeCompare(String(b.at)))
        .slice(0, 10);
      const activity = await db()
        .select()
        .from(schema.auditLogs)
        .where(like(schema.auditLogs.action, 'cms.%'))
        .orderBy(desc(schema.auditLogs.createdAt))
        .limit(12);
      const byStatus = Object.fromEntries(['DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED'].map((s) => [s, rows.filter((e) => e.status === s).length]));
      const [{ media }] = await db().select({ media: sql<number>`count(*)::int` }).from(schema.cmsMedia).where(isNull(schema.cmsMedia.deletedAt));
      res.json({
        totals: {
          publishedPages: rows.filter((e) => e.type === 'page' && e.publishedData).length,
          draftPages: count('page', 'DRAFT', 'IN_REVIEW', 'APPROVED'),
          activeBanners: live('banner'),
          publishedDestinations: live('destination'),
          activePromotions: live('promotion'),
          publishedArticles: live('article'),
          inReview: byStatus.IN_REVIEW,
          scheduled: byStatus.SCHEDULED,
          media,
        },
        byStatus,
        recent: [...rows]
          .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
          .slice(0, 8)
          .map((e) => entryOut(req, e, names)),
        awaitingReview: rows.filter((e) => e.status === 'IN_REVIEW' || e.status === 'APPROVED').slice(0, 8).map((e) => entryOut(req, e, names)),
        scheduled,
        activity: activity.map(activityOut),
      });
    }),
  );

  // ---------------------------------------------------------------- entries

  r.get(
    '/entries',
    asyncHandler(async (req, res) => {
      const q = parse(z.object({ type: typeSchema.optional(), status: z.string().max(80).optional(), q: z.string().max(80).optional(), mine: z.enum(['1']).optional() }), req.query);
      const rows = visible(req, await listEntries({ type: q.type, status: q.status, search: q.q, mine: q.mine ? me(req).sub : undefined }));
      const names = await userNames();
      res.json({ entries: rows.map((e) => entryOut(req, e, names)) });
    }),
  );

  r.post(
    '/entries',
    asyncHandler(async (req, res) => {
      const type = parse(typeSchema, req.body?.type);
      const e = await createEntry(req, type, req.body);
      res.status(201).json({ entry: entryOut(req, e, await userNames()) });
    }),
  );

  r.post(
    '/entries/reorder',
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ type: typeSchema, ids: z.array(uuid).min(1).max(500) }), req.body);
      await reorderEntries(req, body.type, body.ids);
      res.json({ ok: true });
    }),
  );

  /** Singletons (homepage layout, navigation, footer) — fetched by type. */
  r.get(
    '/singletons/:type',
    asyncHandler(async (req, res) => {
      const type = parse(typeSchema, req.params.type);
      if (!CMS_SINGLETONS.includes(type)) throw new AppError('VALIDATION_ERROR', 'Not a singleton type');
      const e = await getSingleton(type);
      if (!e) throw new AppError('NOT_FOUND', 'Not set up yet');
      res.json({ entry: entryOut(req, e, await userNames()) });
    }),
  );

  r.get(
    '/entries/:id',
    asyncHandler(async (req, res) => {
      const e = await visibleEntry(req, parse(uuid, req.params.id));
      res.json({ entry: entryOut(req, e, await userNames()) });
    }),
  );

  r.patch(
    '/entries/:id',
    asyncHandler(async (req, res) => {
      const e = await updateEntry(req, parse(uuid, req.params.id), req.body ?? {});
      res.json({ entry: entryOut(req, e, await userNames()) });
    }),
  );

  r.delete(
    '/entries/:id',
    asyncHandler(async (req, res) => {
      await softDeleteEntry(req, parse(uuid, req.params.id));
      res.json({ ok: true });
    }),
  );

  r.get(
    '/entries/:id/versions',
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      await visibleEntry(req, id);
      const names = await userNames();
      const rows = await listVersions(id);
      res.json({ versions: rows.map((v) => ({ ...v, actorName: v.actorId ? names.get(v.actorId) ?? null : 'System' })) });
    }),
  );

  r.post(
    '/entries/:id/restore',
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ versionId: uuid.optional() }), req.body ?? {});
      const e = await restoreEntry(req, parse(uuid, req.params.id), body.versionId);
      res.json({ entry: entryOut(req, e, await userNames()) });
    }),
  );

  r.post(
    '/entries/:id/:action',
    asyncHandler(async (req, res) => {
      const action = parse(z.enum(TRANSITIONS), req.params.action);
      const body = parse(z.object({ note: z.string().max(1000).optional(), scheduledAt: z.string().datetime({ offset: true }).optional() }), req.body ?? {});
      const e = await transitionEntry(req, parse(uuid, req.params.id), action, body);
      res.json({ entry: entryOut(req, e, await userNames()) });
    }),
  );

  // ---------------------------------------------------------------- coupons (4.2)

  /** What a coupon has been used for: counts and totals only, no bookings, customers or ledger. */
  r.get(
    '/entries/:id/coupon-usage',
    asyncHandler(async (req, res) => {
      const e = await visibleEntry(req, parse(uuid, req.params.id));
      if (e.type !== 'coupon') throw new AppError('NOT_FOUND', 'Not a coupon');
      res.json({ usage: await couponUsageForEntry(e.id) });
    }),
  );

  const couponReader = (req: Request) => {
    if (!hasArea(me(req), 'coupons') && !hasArea(me(req), 'promotions') && !hasCap(me(req), 'approve')) throw new AppError('FORBIDDEN', 'You do not have permission to see coupons');
  };

  /** The limits Operations sets, so the editor can show them while marketing writes a coupon. */
  r.get(
    '/coupons/limits',
    asyncHandler(async (req, res) => {
      couponReader(req);
      res.json({ limits: await getCouponLimits() });
    }),
  );

  /** Coupons a promotion can advertise. */
  r.get(
    '/coupons/linkable',
    asyncHandler(async (req, res) => {
      couponReader(req);
      res.json({ coupons: await linkableCoupons() });
    }),
  );

  // ---------------------------------------------------------------- email campaigns (4.5)

  const noCampaigns = () => new AppError('FORBIDDEN', 'You do not have permission to manage email campaigns');

  /** How a campaign went: recipients, sent, failed, skipped, unsubscribed. Counts only, never addresses. */
  r.get(
    '/entries/:id/campaign',
    asyncHandler(async (req, res) => {
      const e = await visibleEntry(req, parse(uuid, req.params.id));
      if (e.type !== 'campaign') throw new AppError('NOT_FOUND', 'Not a campaign');
      res.json({ send: await campaignSend(e.id) });
    }),
  );

  /** How many customers an audience reaches right now (consented, active, not suppressed). */
  r.get(
    '/campaigns/audience',
    asyncHandler(async (req, res) => {
      if (!hasArea(me(req), 'promotions') && !hasCap(me(req), 'approve')) throw noCampaigns();
      const audience = parse(z.enum(CAMPAIGN_AUDIENCES).default('ALL'), req.query.audience);
      res.json({ audience, count: await audienceSize(audience) });
    }),
  );

  /** The email as a customer will get it, from the draft being edited. */
  r.post(
    '/campaigns/preview',
    asyncHandler(async (req, res) => {
      if (!hasArea(me(req), 'promotions') && !hasCap(me(req), 'approve')) throw noCampaigns();
      const data = parse(TYPE_SCHEMAS.campaign, req.body?.data) as CampaignData;
      res.json(await previewCampaign(data));
    }),
  );

  // Suppression list: addresses never sent marketing email.
  r.get(
    '/marketing/suppressions',
    asyncHandler(async (req, res) => {
      if (!hasArea(me(req), 'promotions') && !hasCap(me(req), 'approve')) throw noCampaigns();
      const q = parse(z.object({ q: z.string().trim().toLowerCase().max(120).optional(), page: z.coerce.number().int().min(1).max(1000).default(1) }), req.query);
      const S = schema.marketingSuppressions;
      const where = q.q ? ilike(S.email, `%${q.q.replace(/[%_\\]/g, '\\$&')}%`) : undefined;
      const [rows, total] = await Promise.all([
        db().select({ s: S, by: schema.staffUsers.fullName }).from(S).leftJoin(schema.staffUsers, eq(schema.staffUsers.id, S.createdBy)).where(where).orderBy(desc(S.createdAt)).limit(50).offset((q.page - 1) * 50),
        db().$count(S, where),
      ]);
      res.json({ total, items: rows.map(({ s, by }) => ({ email: s.email, reason: s.reason, note: s.note, createdAt: s.createdAt.toISOString(), createdByName: by })) });
    }),
  );

  r.post(
    '/marketing/suppressions',
    asyncHandler(async (req, res) => {
      if (!hasArea(me(req), 'promotions') && !hasCap(me(req), 'approve')) throw noCampaigns();
      const body = parse(z.object({ email: z.string().trim().toLowerCase().email().max(254), reason: z.enum(['MANUAL', 'BOUNCED', 'COMPLAINT']).default('MANUAL'), note: z.string().trim().max(300).optional() }), req.body);
      const [row] = await db().insert(schema.marketingSuppressions).values({ email: body.email, reason: body.reason, note: body.note || null, createdBy: me(req).sub }).onConflictDoNothing().returning();
      if (!row) throw new AppError('CONFLICT', 'That address is already on the suppression list');
      await cmsAudit(req, 'marketing.suppression.add', { type: 'marketing_suppression', id: body.email }, { reason: body.reason });
      res.status(201).json({ ok: true });
    }),
  );

  r.delete(
    '/marketing/suppressions/:email',
    asyncHandler(async (req, res) => {
      if (!hasArea(me(req), 'promotions') && !hasCap(me(req), 'approve')) throw noCampaigns();
      const email = parse(z.string().trim().toLowerCase().email().max(254), req.params.email);
      const [s] = await db().select().from(schema.marketingSuppressions).where(eq(schema.marketingSuppressions.email, email));
      if (!s) throw new AppError('NOT_FOUND', 'That address isn’t on the suppression list');
      // An unsubscribe is the customer's own choice: only they can undo it, by opting in again.
      if (s.reason === 'UNSUBSCRIBED') throw new AppError('FORBIDDEN', 'This customer unsubscribed. Only they can opt in again, from their account.');
      await db().delete(schema.marketingSuppressions).where(eq(schema.marketingSuppressions.email, email));
      await cmsAudit(req, 'marketing.suppression.remove', { type: 'marketing_suppression', id: email }, { reason: s.reason });
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- SEO overview

  const SEO_TYPES = ['page', 'article', 'destination', 'homepage'];

  /**
   * SEO overview (4.4): every page, article, destination and the homepage with what's missing or wrong, plus
   * site-wide checks. Descriptions and sharing images count the fallbacks the site actually uses (an article's
   * excerpt, a destination's card line, the entry's own image, the site's default sharing image).
   */
  r.get(
    '/seo',
    asyncHandler(async (req, res) => {
      const rows = (await listEntries({ limit: 2000 })).filter((e) => SEO_TYPES.includes(e.type) && e.status !== 'ARCHIVED');
      const [names, site, seoSettings] = await Promise.all([userNames(), getSiteSettings(), getSeoSettings()]);
      const base = (site.customerSiteUrl || req.ctx.env.PUBLIC_WEB_URL).replace(/\/$/, '');
      const prepared = rows.map((e) => {
        const data = e.data as Record<string, any>;
        const seo = (data.seo ?? {}) as Record<string, any>;
        const path = e.type === 'homepage' ? '/' : e.slug ? seoPath(e.type, e.slug, data) : null;
        return { e, data, seo, path, title: (seo.title || e.title).trim().toLowerCase(), description: String(seo.description || data.excerpt || data.description || '').trim().toLowerCase() };
      });
      const count = (k: 'title' | 'description', v: string) => (v ? prepared.filter((p) => p[k] === v).length : 0);
      const items = prepared.map(({ e, data, seo, path, title, description }) => {
        const issues: string[] = [];
        if (!path) issues.push('No URL');
        if (!seo.title) issues.push('No SEO title');
        else if (seo.title.length > SEO_TITLE_MAX) issues.push(`Title over ${SEO_TITLE_MAX} characters`);
        if (count('title', title) > 1) issues.push('Duplicate title');
        if (!description) issues.push('No meta description');
        else if (description.length < SEO_DESCRIPTION_MIN) issues.push('Description is short');
        if (count('description', description) > 1) issues.push('Duplicate description');
        if (!seo.ogImageId && !data.imageId && !site.defaultOgImageId) issues.push('No social image');
        if (seo.robotsIndex === false) issues.push('Hidden from search engines');
        const c = seo.canonicalUrl as string | undefined;
        if (c && path && c !== path && c !== `${base}${path}`) issues.push('Canonical points elsewhere');
        return { ...entryOut(req, e, names), seo, path, issues, canEditSeo: hasArea(me(req), 'seo') || canEditEntry(me(req), e) };
      });
      const siteChecks: string[] = [];
      if (!seoSettings.allowIndexing) siteChecks.push('The whole site is closed to search engines (Site SEO).');
      if (!site.defaultOgImageId) siteChecks.push('No default social sharing image (CMS settings).');
      if (!seoSettings.organizationLogoId) siteChecks.push('No organisation logo for search results (Site SEO).');
      if (!/^https:\/\//.test(base)) siteChecks.push(`The customer site address (${base}) isn't https:// — canonical URLs and the sitemap use it (CMS settings).`);
      res.json({ items, site: { checks: siteChecks, baseUrl: base, allowIndexing: seoSettings.allowIndexing } });
    }),
  );

  // Site SEO (4.4): robots.txt, indexing, organisation logo, Twitter handle. SEO managers and settings admins.
  r.get(
    '/seo/settings',
    asyncHandler(async (req, res) => {
      if (!hasArea(me(req), 'seo') && !hasCap(me(req), 'settings')) throw new AppError('FORBIDDEN', 'You do not have permission to manage SEO');
      const settings = await getSeoSettings();
      res.json({ settings, robotsTxt: robotsTxt(await siteBaseUrl(), settings) });
    }),
  );

  r.patch(
    '/seo/settings',
    asyncHandler(async (req, res) => {
      if (!hasArea(me(req), 'seo') && !hasCap(me(req), 'settings')) throw new AppError('FORBIDDEN', 'You do not have permission to manage SEO');
      const body = parse(
        z.object({
          allowIndexing: z.boolean().optional(),
          robotsExtra: z
            .string()
            .max(4000)
            .optional()
            .superRefine((v, ctx) => {
              const bad = v ? invalidRobotsLines(v) : [];
              if (bad.length) ctx.addIssue({ code: 'custom', message: `Not a robots.txt rule: “${bad[0]!.slice(0, 60)}”. Use User-agent, Allow, Disallow, Crawl-delay or # comments.` });
            }),
          organizationLogoId: uuid.nullable().optional(),
          twitterSite: z
            .string()
            .trim()
            .regex(/^$|^@[A-Za-z0-9_]{1,15}$/, 'Use the @handle, e.g. @yatrahyve')
            .optional(),
        }),
        req.body,
      );
      const before = await getSeoSettings();
      const value = { ...before, ...body };
      await saveSeoSettings(value, me(req).sub);
      bustCmsCache();
      await cmsAudit(req, 'seo.settings.update', { type: 'cms_settings', id: 'seo' }, { changed: Object.keys(body).filter((k) => JSON.stringify((before as any)[k]) !== JSON.stringify((body as any)[k])) });
      res.json({ settings: value, robotsTxt: robotsTxt(await siteBaseUrl(), value) });
    }),
  );

  r.patch(
    '/seo/:id',
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const e = await getEntry(id);
      if (!SEO_TYPES.includes(e.type)) throw new AppError('VALIDATION_ERROR', 'SEO applies to pages, articles, destinations and the homepage');
      const a = me(req);
      if (!hasArea(a, 'seo') && !canEditEntry(a, e)) throw new AppError('FORBIDDEN', 'You do not have permission to edit SEO');
      const seo = req.body?.seo;
      const slug = e.type === 'homepage' ? undefined : req.body?.slug;
      // SEO editors may change only SEO fields (and the URL slug) — never the content itself.
      const saved = await updateEntry(req, id, { data: { ...(e.data as object), seo }, ...(slug !== undefined ? { slug } : {}), version: req.body?.version }, { seoOnly: !canEditEntry(a, e) });
      res.json({ entry: entryOut(req, saved, await userNames()) });
    }),
  );

  // ---------------------------------------------------------------- airports (for pickers)

  r.get(
    '/airports',
    asyncHandler(async (req, res) => {
      res.json({ airports: await listAirports(req.ctx) });
    }),
  );

  r.get(
    '/bus-cities',
    asyncHandler(async (req, res) => {
      res.json({ cities: await listBusCities(req.ctx) });
    }),
  );

  // ---------------------------------------------------------------- media

  const mediaGuard = requireCap('media');
  const raw = express.raw({ type: () => true, limit: '50mb' });
  const fileName = (req: Request) => {
    const h = req.get('x-file-name');
    try {
      return h ? decodeURIComponent(h) : 'upload';
    } catch {
      return 'upload';
    }
  };

  r.get(
    '/media',
    asyncHandler(async (req, res) => {
      const q = parse(
        z.object({ q: z.string().max(80).optional(), folder: z.string().max(40).optional(), type: z.string().max(40).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(40) }),
        req.query,
      );
      const { total, rows } = await listMedia({ search: q.q, folder: q.folder, type: q.type, page: q.page, pageSize: q.pageSize });
      res.json({ total, page: q.page, pageSize: q.pageSize, media: rows.map((m) => toAdminMedia(m)) });
    }),
  );

  r.post(
    '/media',
    mediaGuard,
    limiter(60_000, 60),
    raw,
    asyncHandler(async (req, res) => {
      if (!Buffer.isBuffer(req.body)) throw new AppError('VALIDATION_ERROR', 'Send the image bytes as the request body');
      const m = await uploadMedia({ bytes: req.body, fileName: fileName(req), alt: String(req.query.alt ?? ''), folder: String(req.query.folder ?? 'general'), userId: me(req).sub });
      await cmsAudit(req, 'media.upload', { type: 'cms_media', id: m.id }, { name: m.originalName, size: m.size });
      res.status(201).json({ media: toAdminMedia(m, 0) });
    }),
  );

  r.get(
    '/media/:id',
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const [m] = await db().select().from(schema.cmsMedia).where(and(eq(schema.cmsMedia.id, id), isNull(schema.cmsMedia.deletedAt)));
      if (!m) throw new AppError('NOT_FOUND', 'Media not found');
      res.json({ media: toAdminMedia(m, await mediaUsage(id)) });
    }),
  );

  r.patch(
    '/media/:id',
    mediaGuard,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(z.object({ alt: z.string().trim().max(300).optional(), originalName: z.string().trim().min(1).max(200).optional(), folder: z.enum(['general', 'banners', 'destinations', 'articles', 'logos']).optional() }), req.body);
      const [m] = await db().update(schema.cmsMedia).set({ ...body, updatedAt: new Date() }).where(and(eq(schema.cmsMedia.id, id), isNull(schema.cmsMedia.deletedAt))).returning();
      if (!m) throw new AppError('NOT_FOUND', 'Media not found');
      bustCmsCache(); // alt text is part of public output
      await cmsAudit(req, 'media.update', { type: 'cms_media', id }, body);
      res.json({ media: toAdminMedia(m, await mediaUsage(id)) });
    }),
  );

  r.post(
    '/media/:id/replace',
    mediaGuard,
    raw,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      if (!Buffer.isBuffer(req.body)) throw new AppError('VALIDATION_ERROR', 'Send the image bytes as the request body');
      const m = await replaceMedia(id, req.body, fileName(req));
      bustCmsCache();
      await cmsAudit(req, 'media.replace', { type: 'cms_media', id }, { name: m.originalName });
      res.json({ media: toAdminMedia(m, await mediaUsage(id)) });
    }),
  );

  r.delete(
    '/media/:id',
    mediaGuard,
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      await deleteMedia(id);
      await cmsAudit(req, 'media.delete', { type: 'cms_media', id });
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- preview

  r.post(
    '/preview/token',
    asyncHandler(async (req, res) => {
      const body = parse(z.object({ path: z.string().max(300).regex(/^\/[^\s]*$/).default('/') }), req.body ?? {});
      const settings = await getSiteSettings();
      const token = signPreviewToken(req.ctx, me(req).sub);
      const base = (settings.customerSiteUrl || req.ctx.env.PUBLIC_WEB_URL).replace(/\/$/, '');
      await cmsAudit(req, 'preview.start', undefined, { path: body.path });
      res.json({ token, url: `${base}/cms-preview?token=${encodeURIComponent(token)}&next=${encodeURIComponent(body.path)}`, expiresInMinutes: 30 });
    }),
  );

  // ---------------------------------------------------------------- users & permissions
  // CMS users are staff accounts holding a CMS role. From here a CMS administrator manages only CMS
  // roles and only people whose access is purely CMS: anyone who also works in Operations is managed
  // from Operations (so the CMS can never reset an Operations account's password).

  /** People who can be assigned content (anyone with CMS access). */
  r.get(
    '/users/directory',
    asyncHandler(async (_req, res) => {
      const rows = (await cmsStaff()).filter((u) => u.isActive);
      res.json({ users: rows.map((u) => ({ id: u.id, fullName: u.fullName, role: u.role })) });
    }),
  );

  r.get(
    '/users',
    requireCap('users'),
    asyncHandler(async (_req, res) => {
      res.json({ users: await cmsStaff() });
    }),
  );

  r.post(
    '/users',
    requireCap('users'),
    asyncHandler(async (req, res) => {
      const body = parse(
        z.object({ email: z.string().trim().toLowerCase().email(), fullName: z.string().trim().min(2).max(120), role: z.enum(CMS_ROLES), password: z.string().min(12, 'Use at least 12 characters').max(128) }),
        req.body,
      );
      if (body.role === 'CMS_ADMIN' && !me(req).isCmsAdmin) throw new AppError('FORBIDDEN', 'Only a CMS Administrator can create CMS Administrators');
      const u = await createStaff({ email: body.email, fullName: body.fullName, password: body.password, roleCodes: [body.role], grantedBy: me(req).sub });
      // The administrator chose this password: the person replaces it at first sign-in.
      await db().update(schema.staffUsers).set({ mustChangePassword: true }).where(eq(schema.staffUsers.id, u.id));
      await cmsAudit(req, 'user.create', { type: 'staff_user', id: u.id }, { role: body.role, email: maskValue(body.email) });
      res.status(201).json({ id: u.id });
    }),
  );

  r.patch(
    '/users/:id',
    requireCap('users'),
    asyncHandler(async (req, res) => {
      const id = parse(uuid, req.params.id);
      const body = parse(
        z.object({
          role: z.enum(CMS_ROLES).optional(),
          isActive: z.boolean().optional(),
          fullName: z.string().trim().min(2).max(120).optional(),
          password: z.string().min(12, 'Use at least 12 characters').max(128).optional(),
          unlock: z.boolean().optional(),
          /** End every session of this person now (both apps). */
          signOut: z.boolean().optional(),
          /** Hand the content assigned to this person to someone else (usually when disabling them). */
          reassignTo: uuid.nullable().optional(),
        }),
        req.body,
      );
      if (id === me(req).sub && (body.role || body.isActive === false || body.signOut)) throw new AppError('CONFLICT', 'You cannot change your own role, disable yourself or end your own sessions here');
      if (id === me(req).sub && body.password) throw new AppError('CONFLICT', 'Change your own password from My account');
      const target = (await cmsStaff()).find((u) => u.id === id);
      if (!target) throw new AppError('NOT_FOUND', 'User not found');
      if (!target.cmsOnly) throw new AppError('FORBIDDEN', 'This person also works in Operations; manage their account from YatraHyve Operations');
      if ((target.role === 'CMS_ADMIN' || body.role === 'CMS_ADMIN') && !me(req).isCmsAdmin) throw new AppError('FORBIDDEN', 'Only a CMS Administrator can change CMS Administrators');
      let reassigned = 0;
      if (body.reassignTo) {
        if (body.reassignTo === id) throw new AppError('VALIDATION_ERROR', 'Choose someone else to take over the content');
        const to = (await cmsStaff()).find((u) => u.id === body.reassignTo && u.isActive);
        if (!to) throw new AppError('VALIDATION_ERROR', 'The person taking over must be an active CMS user');
      }
      if (body.role) {
        const scope = await roleIdsByCode(db(), CMS_ROLES);
        await replaceStaffRoles(id, await roleIdsByCode(db(), [body.role]), { scope, grantedBy: me(req).sub });
      }
      await db().transaction(async (tx) => {
        await tx
          .update(schema.staffUsers)
          .set({
            ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
            ...(body.fullName ? { fullName: body.fullName } : {}),
            // An administrator chose this password: the person replaces it at their next sign-in.
            ...(body.password ? { passwordHash: await hashPassword(body.password), mustChangePassword: true } : {}),
            ...(body.unlock || body.password ? { failedLogins: 0, lockedUntil: null } : {}),
            updatedAt: new Date(),
          })
          .where(eq(schema.staffUsers.id, id));
        if (body.isActive === false || body.password || body.signOut) await bumpTokenVersion(tx, id);
        if (body.reassignTo !== undefined) {
          const moved = await tx
            .update(schema.cmsEntries)
            .set({ assignedTo: body.reassignTo })
            .where(and(eq(schema.cmsEntries.assignedTo, id), isNull(schema.cmsEntries.deletedAt)))
            .returning({ id: schema.cmsEntries.id });
          reassigned = moved.length;
        }
      });
      const { password, ...meta } = body;
      await cmsAudit(req, 'user.update', { type: 'staff_user', id }, { ...meta, passwordReset: !!password, ...(body.reassignTo !== undefined ? { reassigned } : {}) });
      res.json({ ok: true, reassigned });
    }),
  );

  r.get(
    '/permissions',
    asyncHandler(async (req, res) => {
      res.json({ matrix: await getPermissionMatrix(), areas: CMS_AREAS, capabilities: CMS_CAPABILITIES, roles: CMS_ROLES, typeAreas: CMS_TYPE_AREA });
    }),
  );

  r.patch(
    '/permissions',
    requireCap('users'),
    asyncHandler(async (req, res) => {
      const policy = z.object({ areas: z.array(z.enum(CMS_AREAS)), capabilities: z.array(z.enum(CMS_CAPABILITIES)), ownOnly: z.boolean() });
      const body = parse(z.object({ matrix: z.object(Object.fromEntries(CMS_ROLES.map((r2) => [r2, policy])) as Record<(typeof CMS_ROLES)[number], typeof policy>) }), req.body);
      // You can only hand out CMS capabilities you hold yourself.
      const mine = me(req).policy;
      for (const [role, p] of Object.entries(body.matrix)) {
        if (role === 'CMS_ADMIN') continue;
        const extraAreas = p.areas.filter((a) => !mine.areas.includes(a));
        const extraCaps = p.capabilities.filter((c) => !mine.capabilities.includes(c));
        if (extraAreas.length || extraCaps.length || (!p.ownOnly && mine.ownOnly)) throw new AppError('FORBIDDEN', "You can't grant CMS permissions you don't hold");
      }
      await savePermissionMatrix(body.matrix);
      invalidatePermissionCache();
      const matrix = await getPermissionMatrix();
      await cmsAudit(req, 'permissions.update', { type: 'roles', id: 'cms' }, { matrix });
      res.json({ matrix });
    }),
  );

  // ---------------------------------------------------------------- settings

  r.get(
    '/settings',
    asyncHandler(async (req, res) => {
      res.json({ settings: await getSiteSettings() });
    }),
  );

  r.patch(
    '/settings',
    requireCap('settings'),
    asyncHandler(async (req, res) => {
      const body = parse(
        z.object({
          siteName: z.string().trim().min(1).max(60).optional(),
          titleTemplate: z.string().trim().max(80).refine((v) => v.includes('%s'), 'Must contain %s where the page title goes').optional(),
          defaultDescription: z.string().trim().max(170).optional(),
          defaultOgImageId: uuid.nullable().optional(),
          requireApproval: z.boolean().optional(),
          customerSiteUrl: z.string().trim().url().optional(),
        }),
        req.body,
      );
      const value = { ...DEFAULT_SITE_SETTINGS, ...(await getSiteSettings()), ...body };
      await db()
        .insert(schema.cmsSettings)
        .values({ key: 'general', value, updatedBy: me(req).sub })
        .onConflictDoUpdate({ target: schema.cmsSettings.key, set: { value, updatedBy: me(req).sub, updatedAt: new Date() } });
      bustCmsCache();
      await cmsAudit(req, 'settings.update', { type: 'cms_settings', id: 'general' }, body);
      res.json({ settings: value });
    }),
  );

  // ---------------------------------------------------------------- activity

  r.get(
    '/activity',
    asyncHandler(async (req, res) => {
      const q = parse(
        z.object({ entityId: z.string().max(60).optional(), actorId: uuid.optional(), action: z.string().max(60).optional(), q: z.string().max(80).optional(), days: z.coerce.number().int().min(1).max(365).default(30), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50) }),
        req.query,
      );
      // Anyone may see the history of one item; the full log needs the activity capability.
      if (!q.entityId && !hasCap(me(req), 'activity')) throw new AppError('FORBIDDEN', 'You do not have permission to view activity logs');
      const where: SQL[] = [like(schema.auditLogs.action, 'cms.%'), gte(schema.auditLogs.createdAt, new Date(Date.now() - q.days * 86400_000))];
      if (q.entityId) where.push(eq(schema.auditLogs.entityId, q.entityId));
      if (q.actorId) where.push(eq(schema.auditLogs.actorId, q.actorId));
      if (q.action) where.push(like(schema.auditLogs.action, `cms.${q.action}%`));
      if (q.q) where.push(or(ilike(sql`${schema.auditLogs.metadata}::text`, `%${q.q}%`), ilike(schema.auditLogs.action, `%${q.q}%`))!);
      const cond = and(...where);
      const [{ total }] = await db().select({ total: sql<number>`count(*)::int` }).from(schema.auditLogs).where(cond);
      const rows = await db().select().from(schema.auditLogs).where(cond).orderBy(desc(schema.auditLogs.createdAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
      res.json({ total, page: q.page, pageSize: q.pageSize, activity: rows.map(activityOut) });
    }),
  );

  return r;
}

function activityOut(a: typeof schema.auditLogs.$inferSelect) {
  const meta = (a.metadata ?? {}) as Record<string, unknown>;
  return { id: a.id, action: a.action.replace(/^cms\./, ''), actorType: a.actorType, actorId: a.actorId, actorName: (meta.actorName as string) ?? null, entityType: a.entityType, entityId: a.entityId, metadata: meta, createdAt: a.createdAt };
}

