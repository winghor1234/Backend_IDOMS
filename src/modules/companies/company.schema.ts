import { z } from 'zod';
import { zId } from '@/common/validation/id-schema';
import { paginationQuery } from '@/common/utils/pagination';
import { placeFields } from '@/modules/geo/geo.schema';

const optText = (max: number) => z.string().trim().max(max).optional();
const nullText = (max: number) => z.string().trim().max(max).nullable().optional();

/** TIN: digits plus `-` / space, as printed on the tax card (e.g. `0100-123456`). */
export const tinSchema = z
  .string()
  .trim()
  .min(3, 'TIN is too short')
  .max(32)
  .regex(/^[0-9A-Za-z\- ]+$/, 'TIN may contain digits, letters, hyphen and space');

export const listCompaniesQuery = paginationQuery.extend({
  q: z.string().trim().min(1).max(120).optional(),
});

/** BU-1 / BU-2: search before registering. At least one of name / tin. */
export const duplicatesQuery = z
  .object({
    name: z.string().trim().max(200).optional(),
    tin: z.string().trim().max(32).optional(),
  })
  .refine((v) => Boolean(v.name || v.tin), { message: 'Enter a name or a TIN' });

export const companyIdParam = z.object({ id: zId() });

/** Company fields of registration section 1 (and the company's own address). */
export const companyFieldsSchema = z.object({
  tin: tinSchema,
  name: z.string().trim().min(1, 'Name is required').max(200),
  name_en: optText(200),
  enterprise_no: optText(64),
  address: optText(300),
  ...placeFields,
  phone: optText(32),
  email: z.email().optional(),
  note: optText(1000),
  /** ສາຂາຮັບຜິດຊອບ */
  branch_id: zId().nullable().optional(),
});

export const updateCompanySchema = z
  .object({
    tin: tinSchema.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    name_en: nullText(200),
    enterprise_no: nullText(64),
    address: nullText(300),
    ...placeFields,
    phone: nullText(32),
    email: z.email().nullable().optional(),
    note: nullText(1000),
    branch_id: zId().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

/** Registration section 3 — ຜູ້ຕິດຕໍ່ຫຼັກ. */
export const primaryContactSchema = z.object({
  full_name: z.string().trim().min(1, 'Name is required').max(120),
  position: nullText(120),
  phone: z.string().trim().min(3, 'Phone is required').max(32),
  whatsapp: nullText(32),
  email: z.email().nullable().optional(),
  receive_reminders: z.boolean().optional(),
});

export type ListCompaniesQuery = z.infer<typeof listCompaniesQuery>;
export type DuplicatesQuery = z.infer<typeof duplicatesQuery>;
export type CompanyFieldsInput = z.infer<typeof companyFieldsSchema>;
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;
export type PrimaryContactInput = z.infer<typeof primaryContactSchema>;
