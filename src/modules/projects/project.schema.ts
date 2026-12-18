import { z } from 'zod';
import { zIdCsv } from '@/common/validation/id-list';
import { zId, zIdOptional } from '@/common/validation/id-schema';
import { paginationQuery } from '@/common/utils/pagination';
import { sortQuery } from '@/common/utils/sorting';
import { companyFieldsSchema } from '@/modules/companies/company.schema';
import { placeFields } from '@/modules/geo/geo.schema';
import { COMPLIANCE } from '@/modules/projects/project.rules';

export const SECTORS = ['ENERGY', 'MINING', 'FACTORY', 'AGRICULTURE', 'OTHER'] as const;
export const PROJECT_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'RETURNED', 'ACTIVE', 'SUSPENDED', 'CLOSED'] as const;
/** Capacity units of section 1: MW (energy), hectare (agriculture), ton/year (mining). */
export const CAPACITY_UNITS = ['MW', 'HA', 'TON_YEAR'] as const;
export const LICENSE_TYPES = ['CA_MOU', 'BUSINESS_LICENSE', 'ECC', 'EIA', 'IEE', 'OTHER'] as const;
/** The 8 attachment kinds of section 6 (prototype `DOCS`). */
export const DOCUMENT_TYPES = [
  'BUSINESS_LICENSE', // ໃບອະນຸຍາດດຳເນີນທຸລະກິດ / ໃບທະນາຄານ
  'ECC', // ໃບຢັ້ງຢືນດ້ານສິ່ງແວດລ້ອມ ECC
  'EIA_IEE', // ບົດລາຍງານ EIA/IEE
  'PAYMENT_SLIP', // ຫຼັກຖານການໂອນເງິນ / slip / ເຊັກ
  'GOV_RECEIPT', // ໃບຮັບເງິນ ຫຼື ໃບເກັບເງິນຂອງລັດ
  'FIELD_INSPECTION', // ບົດບັນທຶກການກວດກາພາກສະໜາມ
  'NOTICE_LETTER', // ໜັງສືແຈ້ງເຕືອນ/ທວງໜີ້
  'OTHER', // ອື່ນໆ (title required)
] as const;

export const PROJECT_SORT_FIELDS = ['updated_at', 'created_at', 'company_name', 'code'] as const;
const optText = (max: number) => z.string().trim().max(max).nullable().optional();
const date = z.iso.date().nullable().optional();
const queryBool = z.union([z.literal('true'), z.literal('false')]).transform((v) => v === 'true');

export const listProjectsQuery = paginationQuery.extend({
  q: z.string().trim().min(1).max(120).optional(),
  /** One status or several, comma-separated (the 'draft' tab = DRAFT,RETURNED). */
  status: z.string().transform((s) => s.split(',')).pipe(z.array(z.enum(PROJECT_STATUSES)).min(1)).optional(),
  sector: z.enum(SECTORS).optional(),
  province: z.string().trim().max(80).optional(),
  company_id: zIdOptional(),
  /** Only projects whose business license expires within N days (BU-12 highlight). */
  expiring_within_days: z.coerce.number().int().min(1).max(3650).optional(),
  mine: queryBool.optional(),
  /** This year's audit verdict (WAIT = not assessed). */
  compliance: z.enum(COMPLIANCE).optional(),
  ...sortQuery(PROJECT_SORT_FIELDS, 'updated_at'),
});

/** "ສົ່ງອອກ" — the list's filters, every row (or only the ticked `ids`, comma-separated). */
export const exportProjectsQuery = listProjectsQuery.omit({ limit: true, offset: true }).extend({
  ids: zIdCsv().optional(),
});

/** "ປິດໃຊ້ງານ" needs a reason. */
/** Approval decisions: an approval comment is optional, a return / rejection needs a reason. */
export const decisionSchema = z.object({ comment: z.string().trim().max(1000).optional() });
export const reasonSchema = z.object({ comment: z.string().trim().min(1, 'A reason is required').max(1000) });

export const suspendSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required').max(1000) });

export const projectIdParam = z.object({ id: zId() });
export const projectDocumentParam = z.object({ id: zId(), docId: zId() });

/** Section 1 + 2 fields that live on the project row. */
const projectFields = {
  name: z.string().trim().min(1).max(200),
  sector: z.enum(SECTORS),
  capacity_value: z.coerce.number().nonnegative().max(1e12).nullable().optional(),
  capacity_unit: z.enum(CAPACITY_UNITS).nullable().optional(),
  ...placeFields,
  address: optText(300),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  start_date: date,
  end_date: date,
  description: optText(2000),
  special_conditions: optText(2000),
};

/**
 * Start a registration (DRAFT). Either LINK an existing company (`company_id`, BU-13) or create
 * a new one (`company`). The project name defaults to the company name, as in the prototype.
 */
export const createProjectSchema = z
  .object({
    company_id: zIdOptional(),
    company: companyFieldsSchema.optional(),
    ...projectFields,
    name: projectFields.name.optional(),
  })
  .refine((v) => Boolean(v.company_id) !== Boolean(v.company), {
    message: 'Provide either company_id (link) or company (new), not both',
    path: ['company_id'],
  });

export const updateProjectSchema = z
  .object({
    name: projectFields.name.optional(),
    sector: projectFields.sector.optional(),
    capacity_value: projectFields.capacity_value,
    capacity_unit: projectFields.capacity_unit,
    ...placeFields,
    address: projectFields.address,
    latitude: projectFields.latitude,
    longitude: projectFields.longitude,
    start_date: projectFields.start_date,
    end_date: projectFields.end_date,
    description: projectFields.description,
    special_conditions: projectFields.special_conditions,
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

const licenseSchema = z.object({
  type: z.enum(LICENSE_TYPES),
  number: z.string().trim().min(1, 'Number is required').max(64),
  issued_by: optText(200),
  issued_date: date,
  expiry_date: date,
});

/** Section 4 — replace the project's whole license set (CA/MOU, business license, ECC …). */
export const putLicensesSchema = z
  .object({ licenses: z.array(licenseSchema).max(20) })
  .refine(
    (v) => v.licenses.every((l) => !l.issued_date || !l.expiry_date || l.issued_date <= l.expiry_date),
    { message: 'Expiry date must be on or after the start/issue date', path: ['licenses'] },
  );

export const addDocumentSchema = z
  .object({
    doc_type: z.enum(DOCUMENT_TYPES),
    file_id: zId(),
    title: z.string().trim().max(200).optional(),
  })
  .refine((v) => v.doc_type !== 'OTHER' || Boolean(v.title), { message: 'Name the document', path: ['title'] });

export const FREQUENCIES = ['MONTHLY', 'QUARTERLY', 'YEARLY'] as const;
export const CALC_METHODS = ['AUTO', 'MANUAL'] as const;
export const PAY_CHANNELS = ['BANK_TRANSFER', 'TAXRIS', 'CASH'] as const;
export const NOTIFY_CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP', 'APP'] as const;
export const PAY_METHODS = ['CASH', 'ONLINE'] as const;
export const BANKS = ['BCEL', 'LDB', 'ST_BANK', 'JDB'] as const;

/**
 * Sections 5 (payment) and 6 (reminders) — a partial update of the project's registration
 * schedule; each section sends only its own fields.
 */
export const scheduleSchema = z
  .object({
    // Section 5 — ພັນທະ ແລະການຊຳລະ
    frequency: z.enum(FREQUENCIES).optional(),
    calc_method: z.enum(CALC_METHODS).optional(),
    pay_channel: z.enum(PAY_CHANNELS).optional(),
    amount: z.coerce.number().int().min(0).max(1e15).optional(),
    plan_months: z.union([z.literal(1), z.literal(6), z.literal(12)]).optional(),
    pay_method: z.enum(PAY_METHODS).optional(),
    bank: z.enum(BANKS).nullable().optional(),
    // Section 6 — ການແຈ້ງເຕືອນ
    notify_days: z.union([z.literal(30), z.literal(15), z.literal(7)]).optional(),
    notify_channels: z.array(z.enum(NOTIFY_CHANNELS)).max(4).optional(),
    // Pause / resume the automatic cycles
    auto_generate: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });


export type ListProjectsQuery = z.infer<typeof listProjectsQuery>;
export type ExportProjectsQuery = z.infer<typeof exportProjectsQuery>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type PutLicensesInput = z.infer<typeof putLicensesSchema>;
export type AddDocumentInput = z.infer<typeof addDocumentSchema>;
export type ScheduleInput = z.infer<typeof scheduleSchema>;
