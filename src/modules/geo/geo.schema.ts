import { z } from 'zod';
import { GeoLevel } from '@/generated/prisma/client';
import { zId, zIdNullable } from '@/common/validation/id-schema';
import { paginationQuery } from '@/common/utils/pagination';

const level = z.enum(GeoLevel);

/** Letters, digits and "-" only; stored upper-case (the design types codes as P01, D0101 …). */
const code = z
  .string()
  .trim()
  .min(1, 'Code is required')
  .max(20)
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9-]+$/, 'Code may contain only letters, digits and "-"'));

const nameLo = z.string().trim().min(1, 'Lao name is required').max(120);
const nameEn = z.string().trim().min(1, 'English name is required').max(120);

export const geoIdParam = z.object({ id: zId() });

/** GET /geo/areas — the admin list (ພູມສາດ): one level at a time, with filters. */
export const listGeoQuery = paginationQuery.extend({
  level: level.default('PROVINCE'),
  parent_id: zId().optional(),
  q: z.string().trim().min(1).max(120).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  use: z.enum(['used', 'unused']).optional(),
});

/** GET /geo/options — active areas for a picker (province → district → village). */
export const geoOptionsQuery = z.object({
  level: level,
  parent_id: zId().optional(),
});

/** GET /geo/areas/next-code — the code a new area would get. */
export const geoNextCodeQuery = z
  .object({ level, parent_id: zId().optional() })
  .refine((v) => v.level === 'PROVINCE' || v.parent_id !== undefined, {
    message: 'A district or village needs its parent',
    path: ['parent_id'],
  });

/** GET /geo/areas/check — does a code / name already exist? (the form flags it while typing). */
export const geoCheckQuery = z.object({
  level,
  parent_id: zId().optional(),
  code: z.string().trim().max(20).optional(),
  name_lo: z.string().trim().max(120).optional(),
  /** The area being edited — it never clashes with itself. */
  exclude_id: zId().optional(),
});

export const createGeoSchema = z
  .object({
    level,
    parent_id: zId().nullable().optional(),
    /** Left out = the next code under the parent (`nextCode`). */
    code: code.optional(),
    name_lo: nameLo,
    name_en: nameEn,
    is_active: z.boolean().optional(),
  })
  .refine((v) => v.level === 'PROVINCE' || v.parent_id != null, {
    message: 'A district or village needs its parent',
    path: ['parent_id'],
  });

/** The level is never editable ("ປ່ຽນລະດັບຂອງລາຍການທີ່ມີແລ້ວບໍ່ໄດ້"). */
export const updateGeoSchema = z
  .object({
    parent_id: zId().optional(),
    code: code.optional(),
    name_lo: nameLo.optional(),
    name_en: nameEn.optional(),
    is_active: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

export type ListGeoQuery = z.infer<typeof listGeoQuery>;
export type GeoOptionsQuery = z.infer<typeof geoOptionsQuery>;
export type GeoNextCodeQuery = z.infer<typeof geoNextCodeQuery>;
export type GeoCheckQuery = z.infer<typeof geoCheckQuery>;
export type CreateGeoInput = z.infer<typeof createGeoSchema>;
export type UpdateGeoInput = z.infer<typeof updateGeoSchema>;

/**
 * The place of a project / company (registration section 2): picked areas, plus a typed
 * village name when the village is not in the list yet. A patch that sends any of these
 * fields re-checks the whole place.
 */
export const placeFields = {
  province_id: zIdNullable(),
  district_id: zIdNullable(),
  village_id: zIdNullable(),
  village: z.string().trim().max(80).nullable().optional(),
};
