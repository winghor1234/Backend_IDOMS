import { z } from 'zod';

export const SORT_ORDERS = ['asc', 'desc'] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

/**
 * `?sort=<field>&order=asc|desc` for a list endpoint. Spread into the module's query schema:
 *   listXQuery = paginationQuery.extend({ ...sortQuery(['name', 'created_at'], 'created_at') })
 */
export function sortQuery<F extends string>(fields: readonly [F, ...F[]], defaultField: F, defaultOrder: SortOrder = 'desc') {
  return {
    sort: z.enum(fields).default(defaultField),
    order: z.enum(SORT_ORDERS).default(defaultOrder),
  };
}

/**
 * Prisma `orderBy` for a chosen field, plus `id` as a tie-breaker so paging stays stable when
 * the field repeats. `columns` maps each public field name to how that order is written
 * (it may reach into a relation, e.g. `company_name: (o) => ({ company: { name: o } })`).
 */
export function orderByOf<F extends string, O>(
  columns: Record<F, (order: SortOrder) => O>,
  sort: F,
  order: SortOrder,
): (O | { id: SortOrder })[] {
  return [columns[sort](order), { id: order }];
}
