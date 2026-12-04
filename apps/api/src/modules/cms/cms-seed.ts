import { and, eq, isNull, sql } from 'drizzle-orm';
import { DEFAULT_SITE_SETTINGS, LAUNCH_CONTENT } from '@yatrahyve/shared';
import type { Env } from '../../config/env';
import type { Db } from '../../db/client';
import { schema } from '../../db/client';
import { logger } from '../../core/logger';

export { LAUNCH_CONTENT };

/** Settings + launch content, once. Safe to call on every boot. */
export async function ensureCmsSeed(db: Db, env: Env) {
  await seedLaunchContent(db, env);
  await upgradeTo43(db);
}

async function seedLaunchContent(db: Db, env: Env) {
  await db.insert(schema.cmsSettings).values({ key: 'general', value: { ...DEFAULT_SITE_SETTINGS, customerSiteUrl: env.PUBLIC_WEB_URL } }).onConflictDoNothing();
  if (!env.CMS_SEED_CONTENT) return;
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.cmsEntries);
  const [marker] = await db.select().from(schema.cmsSettings).where(eq(schema.cmsSettings.key, 'seeded'));
  if (n > 0 || marker) return;
  const now = new Date();
  await db.transaction(async (tx) => {
    for (const s of LAUNCH_CONTENT) {
      const live = s.publish !== false;
      const [row] = await tx
        .insert(schema.cmsEntries)
        .values({
          type: s.type,
          slug: s.slug ?? null,
          title: s.title,
          status: live ? 'PUBLISHED' : 'DRAFT',
          data: s.data,
          publishedData: live ? s.data : null,
          publishedTitle: live ? s.title : null,
          publishedSlug: live ? s.slug ?? null : null,
          publishedAt: live ? now : null,
          displayOrder: s.order ?? 0,
        })
        .returning();
      await tx.insert(schema.cmsEntryVersions).values({ entryId: row.id, version: 1, action: live ? 'PUBLISH' : 'CREATE', status: row.status, title: row.title, slug: row.slug, data: row.data, note: 'Launch content (previously hardcoded in the customer app)' });
    }
    await tx.insert(schema.cmsSettings).values({ key: 'seeded', value: { at: now.toISOString() } });
  });
  logger.info({ entries: LAUNCH_CONTENT.length }, 'Seeded CMS launch content');
}


const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 100) || 'destination';

/**
 * Content saved before 4.3, brought up to date once (marker `upgrade:4.3`):
 * - destinations get a URL slug from their title, so each has a /destinations/:slug page;
 * - the questions inside the `faqs` page become FAQ entries (category General, same order, live if the page
 *   was live) and the page shows the FAQ library instead. Each change is recorded in the entry's history.
 */
export async function upgradeTo43(db: Db) {
  const [marker] = await db.select().from(schema.cmsSettings).where(eq(schema.cmsSettings.key, 'upgrade:4.3'));
  if (marker) return;
  const note = 'Upgrade 4.3: destinations have their own pages; FAQs are their own content type';
  const done = { slugs: 0, faqs: 0 };
  await db.transaction(async (tx) => {
    const e = schema.cmsEntries;
    const dests = await tx.select().from(e).where(and(eq(e.type, 'destination'), isNull(e.deletedAt)));
    const taken = new Set(dests.flatMap((d) => [d.slug, d.publishedSlug]).filter(Boolean) as string[]);
    for (const d of dests.filter((x) => !x.slug)) {
      const base = slugify(d.title);
      let slug = base;
      for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
      taken.add(slug);
      const [row] = await tx
        .update(e)
        .set({ slug, publishedSlug: d.publishedData ? slug : null, version: d.version + 1 })
        .where(eq(e.id, d.id))
        .returning();
      await tx.insert(schema.cmsEntryVersions).values({ entryId: row.id, version: row.version, action: 'SAVE', status: row.status, title: row.title, slug: row.slug, data: row.data, note });
      done.slugs++;
    }

    const [{ n: faqCount }] = await tx.select({ n: sql<number>`count(*)::int` }).from(e).where(and(eq(e.type, 'faq'), isNull(e.deletedAt)));
    const [page] = await tx.select().from(e).where(and(eq(e.type, 'page'), eq(e.slug, 'faqs'), isNull(e.deletedAt)));
    const items = ((page?.publishedData ?? page?.data) as { faqItems?: { q: string; a: string }[] } | undefined)?.faqItems ?? [];
    if (page && faqCount === 0 && items.length) {
      const live = !!page.publishedData;
      const now = new Date();
      for (const [i, f] of items.entries()) {
        const data = { answer: f.a, category: 'General', showInHelp: true };
        const [row] = await tx
          .insert(e)
          .values({ type: 'faq', title: f.q.slice(0, 200), status: live ? 'PUBLISHED' : 'DRAFT', data, publishedData: live ? data : null, publishedTitle: live ? f.q.slice(0, 200) : null, publishedAt: live ? now : null, displayOrder: i })
          .returning();
        await tx.insert(schema.cmsEntryVersions).values({ entryId: row.id, version: 1, action: live ? 'PUBLISH' : 'CREATE', status: row.status, title: row.title, slug: null, data, note });
      }
      const move = (d: unknown) => (d ? { ...(d as object), faqItems: [], showFaqLibrary: true } : d);
      const [row] = await tx
        .update(e)
        .set({ data: move(page.data), publishedData: move(page.publishedData) ?? null, version: page.version + 1 })
        .where(eq(e.id, page.id))
        .returning();
      await tx.insert(schema.cmsEntryVersions).values({ entryId: row.id, version: row.version, action: 'SAVE', status: row.status, title: row.title, slug: row.slug, data: row.data, note });
      done.faqs = items.length;
    }
    await tx.insert(schema.cmsSettings).values({ key: 'upgrade:4.3', value: { at: new Date().toISOString(), ...done } }).onConflictDoNothing();
  });
  if (done.slugs || done.faqs) logger.info(done, 'Upgraded CMS content for 4.3');
}
