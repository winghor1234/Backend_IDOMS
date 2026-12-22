import { z } from 'zod';
import { BranchType } from '@/generated/prisma/client';
import { blankToNull, zOptionalEmail } from '@/common/validation/blank-to-null';
import { zId } from '@/common/validation/id-schema';
import { placeFields } from '@/modules/geo/geo.schema';

/** Letters, digits and "-" only; stored upper-case ("BR-ODX"). */
const code = z
  .string()
  .trim()
  .min(1, 'Code is required')
  .max(20)
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9-]+$/, 'Code may contain only letters, digits and "-"'));

/** Optional text: absent → leave alone, blank → null. */
const text = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable()).optional();

const coordinate = (limit: number) => z.number().min(-limit).max(limit).nullable().optional();

export const branchIdParam = z.object({ id: zId() });

export const branchOptionsQuery = z.object({
  mine: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});
export type BranchOptionsQuery = z.infer<typeof branchOptionsQuery>;
export const branchManagerParam = z.object({ id: zId(), userId: zId() });

/** GET /branches — every branch (an office list is short), one status tab at a time. */
export const listBranchesQuery = z.object({
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  q: z.string().trim().min(1).max(120).optional(),
});

/** GET /branches/check — is this code taken? (the form flags it while typing). */
export const branchCheckQuery = z.object({
  code: z.string().trim().min(1).max(20),
  exclude_id: zId().optional(),
});

const fields = {
  name: z.string().trim().min(1, 'Name is required').max(120),
  code,
  type: z.enum(BranchType),
  area: text(200),
  phone: text(32),
  email: zOptionalEmail(),
  address: text(255),
  ...placeFields,
  latitude: coordinate(90),
  longitude: coordinate(180),
};

/** A new branch: province + district are required (design: ແຂວງ / ເມືອງ / ບ້ານ *). */
export const createBranchSchema = z.object({ ...fields, type: fields.type.default('PROVINCIAL') }).refine(
  (v) => v.province_id != null && v.district_id != null,
  { message: 'Province and district are required', path: ['district_id'] },
);

/** Any subset; `is_main: true` makes it the main branch (false is refused — pick another one). */
export const updateBranchSchema = z
  .object({
    ...fields,
    is_active: z.boolean(),
    accepts_intake: z.boolean(),
    is_main: z.literal(true),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

export const addManagerSchema = z.object({ user_id: zId() });

export type ListBranchesQuery = z.infer<typeof listBranchesQuery>;
export type BranchCheckQuery = z.infer<typeof branchCheckQuery>;
export type CreateBranchInput = z.infer<typeof createBranchSchema>;
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;
