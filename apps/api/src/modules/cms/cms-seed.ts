import { eq, sql } from 'drizzle-orm';
import { DEFAULT_SITE_SETTINGS, LAUNCH_CONTENT } from '@yatrahyve/shared';
import type { Env } from '../../config/env';
import type { Db } from '../../db/client';
import { schema } from '../../db/client';
import { logger } from '../../core/logger';

export { LAUNCH_CONTENT };

/** Settings + launch content, once. Safe to call on every boot. */
export async function ensureCmsSeed(db: Db, env: Env) {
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

