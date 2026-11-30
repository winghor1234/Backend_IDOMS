import { z } from 'zod';

/**
 * `GET /countries` takes one optional shape switch and one optional search. Nothing here is
 * per-tenant, so there is no branch, no org and no pagination — the whole list is 250 rows and
 * a picker wants all of them.
 */
export const countriesQuery = z.object({
  /**
   * `grouped` returns continents holding zones holding countries — the shape a grouped picker
   * renders directly. `flat` returns the same rows in the same order, one level deep, for a
   * caller that does its own grouping or just needs a lookup table.
   */
  shape: z.enum(['grouped', 'flat']).optional().default('grouped'),
  /**
   * Case-insensitive substring over name, official name and both ISO codes. Applied BEFORE
   * grouping, and a zone that ends up empty is dropped — a picker showing "Western Africa" with
   * nothing under it reads as a bug.
   */
  search: z.string().trim().max(80).optional(),
});

export type CountriesQuery = z.infer<typeof countriesQuery>;
