import { z } from 'zod';

/**
 * List pagination. The frontends send `page` (1-indexed) + `limit`, unlike the platform's
 * `offset`-based `paginationQuery`. Feature list schemas extend `listQueryBase` with their own
 * filters. `toOffset` bridges page → Prisma `skip`.
 */
export const PAGE_DEFAULT = 1;
export const LIMIT_DEFAULT = 20;
export const LIMIT_MAX = 200;

export const listQueryBase = z.object({
  page: z.coerce.number().int().positive().default(PAGE_DEFAULT),
  limit: z.coerce.number().int().positive().max(LIMIT_MAX).default(LIMIT_DEFAULT),
  search: z.string().trim().min(1).max(200).optional(),
  sort: z.string().trim().max(100).optional(),
});

/** Page (1-indexed) → Prisma `skip`. */
export function toOffset(page: number, limit: number): number {
  return (page - 1) * limit;
}
