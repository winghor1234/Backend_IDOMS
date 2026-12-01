import { z } from 'zod';

const date = z.iso.date();

/** Group obligations by the project's sector or province, optionally within a due-date range. */
export const collectionQuery = z
  .object({
    group: z.enum(['sector', 'province']).default('sector'),
    from: date.optional(),
    to: date.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'from must be on or before to', path: ['to'] });

export const collectionDetailQuery = z
  .object({
    group: z.enum(['sector', 'province']).default('sector'),
    /** The group to open: a sector code, a province name, or `-` for "not set". */
    key: z.string().trim().min(1).max(80),
    from: date.optional(),
    to: date.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'from must be on or before to', path: ['to'] });

export type CollectionQuery = z.infer<typeof collectionQuery>;
export type CollectionDetailQuery = z.infer<typeof collectionDetailQuery>;
