import { z } from 'zod';
import { zIdArray, zIdNullable } from '@/common/validation/id-schema';
import { listQueryBase } from '@/common/http/page-query';
import { TRASH_RESOURCE_KEYS } from './trash.registry';

/**
 * The resource is a validated enum, not a free string: an unknown key must fail at the
 * edge with a 422 rather than reaching a registry lookup that would have to invent an
 * error of its own. The enum is derived from the registry, so adding a resource there is
 * the only edit needed.
 */
export const trashResourceEnum = z.enum(TRASH_RESOURCE_KEYS);
export type TrashResourceParam = z.infer<typeof trashResourceEnum>;

export const trashListQuery = listQueryBase.extend({
  resource: trashResourceEnum,
  /** Narrow to one branch. Clamped to the caller's scope; an out-of-scope id 403s. */
  branch_id: zIdNullable(),
  /** `deleted_at` order. `asc` puts the rows closest to their purge date first. */
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type TrashListQuery = z.infer<typeof trashListQuery>;

/** `{ resource, ids }` — shared by restore and permanent-delete. */
export const trashMutationBody = z.object({
  resource: trashResourceEnum,
  ids: zIdArray(500),
});
export type TrashMutationBody = z.infer<typeof trashMutationBody>;
