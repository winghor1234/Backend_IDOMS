import { z } from 'zod';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { zIdOptional } from '@/common/validation/id-schema';

/**
 * Multi-value filters arrive COMMA-SEPARATED, not as repeated keys.
 *
 * The app runs an hpp param-pollution guard, which collapses `?action=A&action=B` to a
 * single value — so the obvious array encoding would silently drop every filter but one,
 * and the list would look like it was ignoring the user. One string, split here.
 */
function csvOf<T extends string>(values: readonly T[]) {
  const allowed = new Set<string>(values);
  return z
    .string()
    .optional()
    .transform((raw) =>
      raw
        ? [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].filter((v): v is T => allowed.has(v))
        : undefined,
    )
    .transform((list) => (list && list.length > 0 ? list : undefined));
}

/** Comma-separated ids → bigint[]. Unparseable entries are dropped, not rejected. */
const csvIds = z
  .string()
  .optional()
  .transform((raw) => {
    if (!raw) return undefined;
    const ids = raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s))
      .map((s) => BigInt(s));
    return ids.length > 0 ? [...new Set(ids)] : undefined;
  });

const csvStrings = z
  .string()
  .optional()
  .transform((raw) => {
    if (!raw) return undefined;
    const out = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 25);
    return out.length > 0 ? out : undefined;
  });

/** The filter set shared by the list, the stats tiles and the facet counts. */
export const activityFiltersShape = {
  q: z.string().trim().min(1).max(120).optional(),
  action: csvOf(Object.values(AuditAction)),
  severity: csvOf(Object.values(AuditSeverity)),
  entity_type: csvStrings,
  entity_id: z.string().trim().min(1).max(120).optional(),
  actor_id: csvIds,
  session_id: zIdOptional(),
  /** Narrows TO staff rows; `false` is the same request as omitting it. */
  staff_only: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  branch_id: zIdOptional(),
  date_from: z.coerce.date().optional(),
  date_to: z.coerce.date().optional(),
  /** "Just me" — resolved against the caller, so the client needn't know its own id. */
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
};

export const listActivityQuery = z.object({
  ...activityFiltersShape,
  /** Opaque keyset cursor from the previous page. Beats OFFSET on a table this size. */
  cursor: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

export const activityFiltersQuery = z.object(activityFiltersShape);

export const entityHistoryParams = z.object({
  entity_type: z.string().trim().min(1).max(120),
  entity_id: z.string().trim().min(1).max(120),
});

export const entityHistoryQuery = z.object({
  limit: z.coerce.number().int().positive().max(100).default(20),
});

export type ListActivityQuery = z.infer<typeof listActivityQuery>;
export type ActivityFiltersQuery = z.infer<typeof activityFiltersQuery>;
export type EntityHistoryParams = z.infer<typeof entityHistoryParams>;
export type EntityHistoryQuery = z.infer<typeof entityHistoryQuery>;
