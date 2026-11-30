import type { PrismaClient } from '@/generated/prisma/client';
import { bilingual, LAO_ORGS } from './data/lao';
import { seedImageFile } from './images';

export interface DemoOrgSeed {
  /** "ລາວ (English)" display name. */
  name: string;
  /** Natural key: `Organization.slug` is `@unique`, so this is what the upsert matches on. */
  slug: string;
  currency_code: string;
  /** Asset path for the org logo. */
  logo: string;
}

/**
 * Twenty Lao sample organizations. The first (slug `demo`) is the FLAGSHIP — the deep
 * fixtures attach to it, and it keeps the demo logins (owner@demo.test …). The other nineteen
 * are lighter: they give the platform-staff console a cross-org spread. All are LAK, `lo-LA`.
 */
export const DEMO_ORGS: DemoOrgSeed[] = LAO_ORGS.map((o) => ({
  name: bilingual(o.name),
  slug: o.slug,
  currency_code: 'LAK',
  logo: o.logo,
}));

/** Resolved ids for a seeded organization. */
export interface SeededOrg {
  orgId: bigint;
  slug: string;
}

/**
 * Upserts all demo organizations with their logos. Organizations upsert on `slug`; nothing
 * passes an `id`. (This system has no branches — the department is one organization.)
 *
 * `uploaderId` (the flagship owner) attributes the seeded File rows; images are
 * best-effort (see ./images).
 */
export async function seedOrganizations(
  prisma: PrismaClient,
  uploaderId: bigint | null,
): Promise<Map<string, SeededOrg>> {
  const byOrgKey = new Map<string, SeededOrg>();

  for (const o of DEMO_ORGS) {
    const org = await prisma.organization.upsert({
      where: { slug: o.slug },
      update: { name: o.name, currency_code: o.currency_code, locale: 'lo-LA', vat_rate_bps: 700, prices_include_vat: true },
      create: { name: o.name, slug: o.slug, currency_code: o.currency_code, locale: 'lo-LA', vat_rate_bps: 700, prices_include_vat: true },
    });

    // Org logo → the scalar `logo_url`, storing the KEY (not `.url`): the column has a re-sign
    // path (organization.service → resolveAvatarUrl), so a frozen presigned URL would just
    // expire into a broken image. Best-effort; a null image leaves the previous value.
    const logo = await seedImageFile(prisma, { orgId: org.id, uploaderId, domain: 'logos', slot: o.slug, asset: o.logo });
    if (logo) await prisma.organization.update({ where: { id: org.id }, data: { logo_url: logo.key } });

    byOrgKey.set(o.slug, { orgId: org.id, slug: o.slug });
  }

  console.log(`  ✓ ${DEMO_ORGS.length} organizations (Lao, LAK, +logos)`);
  return byOrgKey;
}
