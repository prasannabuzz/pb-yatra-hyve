import { eq } from 'drizzle-orm';
import type { EmailBrand } from '@yatrahyve/shared';
import { env } from '../../config/env';
import { db, schema } from '../../db/client';

/**
 * A storefront's address and brand (7.6), for messages, documents and payment return links. Its own domain once
 * verified, else its subdomain under STOREFRONT_BASE_DOMAIN with the consumer site's scheme and port.
 */
export function subdomainUrl(subdomain: string): string {
  const web = new URL(env().PUBLIC_WEB_URL);
  return `${web.protocol}//${subdomain}.${env().STOREFRONT_BASE_DOMAIN}${web.port ? `:${web.port}` : ''}`;
}

export function storefrontOrigin(row: { subdomain: string; customDomain: string | null; domainVerifiedAt: Date | null }): string {
  if (row.customDomain && row.domainVerifiedAt) return `https://${row.customDomain}`;
  return subdomainUrl(row.subdomain);
}

export interface StorefrontBrandInfo {
  origin: string;
  brand: EmailBrand;
  /** The agency's legal name, for documents. */
  legalName: string;
  address: string | null;
  email: string;
  phone: string;
}

/** The brand of a storefront, by id (null when it no longer exists). Not cached: messages are few. */
export async function storefrontBrand(id: string): Promise<StorefrontBrandInfo | null> {
  const [r] = await db()
    .select({ sf: schema.agencyStorefronts, legalName: schema.agencies.legalName })
    .from(schema.agencyStorefronts)
    .innerJoin(schema.agencies, eq(schema.agencies.id, schema.agencyStorefronts.agencyId))
    .where(eq(schema.agencyStorefronts.id, id));
  if (!r) return null;
  return {
    origin: storefrontOrigin(r.sf),
    brand: { name: r.sf.displayName, color: r.sf.primaryColor, contact: `${r.sf.contactEmail} · ${r.sf.contactPhone}` },
    legalName: r.legalName,
    address: r.sf.address,
    email: r.sf.contactEmail,
    phone: r.sf.contactPhone,
  };
}
