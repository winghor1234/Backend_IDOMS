import type { PrismaClient } from '@/generated/prisma/client';
import { seedRoles as seedRolesShared } from '../shared/access';
import { remember } from './registry';

/**
 * Registry key for a system role, derived from its stable slug (`role_owner`, …).
 * Namespaced so a role slug can never collide with an entity key from `./ids.ts`.
 */
export function roleKey(slug: string): string {
  return `role:${slug}`;
}

/**
 * Upserts the system roles via the shared `scripts/seed/shared/access.ts` (same source
 * of truth as uat/prod), then registers each generated id under `roleKey(slug)` — how
 * `./seed.ts` and every dev module downstream (organizations, satellites) resolve
 * `role_id`.
 */
export async function seedRoles(prisma: PrismaClient): Promise<void> {
  const roleIdBySlug = await seedRolesShared(prisma);
  for (const [slug, id] of roleIdBySlug) remember(roleKey(slug), id);
}
