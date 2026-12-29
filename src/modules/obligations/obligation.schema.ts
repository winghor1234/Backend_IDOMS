import { z } from 'zod';
import { zIdCsv } from '@/common/validation/id-list';
import { zId, zIdOptional } from '@/common/validation/id-schema';
import { SECTORS } from '@/modules/projects/project.schema';
import { CYCLE_MODES, EXTENSION_TYPES, INSTALLMENT_PARTS } from '@/modules/obligations/obligation.rules';
import { paginationQuery } from '@/common/utils/pagination';
import { sortQuery } from '@/common/utils/sorting';

export const OBLIGATION_SORT_FIELDS = ['due_date', 'amount', 'balance', 'code', 'company_name', 'created_at'] as const;

export const OBLIGATION_STATUSES = [
  'DRAFT',
  'REVIEW',
  'RETURNED',
  'NOTIFIED',
  'COLLECTING',
  'ESCALATED',
  'OBJECTION',
  'VERIFYING',
  'CLOSED',
  'CANCELLED',
] as const;

const date = z.iso.date();
/** Whole kip, up to 10^15 — sent as a number or a digit string. */
const amount = z.coerce.number().int().min(0).max(1e15);

/** The list's filters (design `Obl` toolbar), shared by the list, its summary and the export. */
const obligationFilters = {
  /** Company name / TIN, project name/code or obligation code. */
  q: z.string().trim().min(1).max(120).optional(),
  province: z.string().trim().max(80).optional(),
  sector: z.enum(SECTORS).optional(),
  obligation_type_id: zIdOptional(),
  /** Due date range, inclusive. */
  due_from: date.optional(),
  due_to: date.optional(),
  /** Pipeline stage 0–5 (see `STAGE_STATUSES`). */
  stage: z.coerce.number().int().min(0).max(5).optional(),
  status: z.enum(OBLIGATION_STATUSES).optional(),
  project_id: zIdOptional(),
  /** Only the chase list (`TRACKED`: notified, collecting, escalated). */
  track: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** Only open obligations past their due date. */
  overdue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
};

export const listObligationsQuery = paginationQuery.extend({
  ...obligationFilters,
  ...sortQuery(OBLIGATION_SORT_FIELDS, 'due_date', 'asc'),
});

/** GET /obligations/summary — the stage-tab counts and the found total for the same filters. */
export const obligationSummaryQuery = z.object(obligationFilters);

/** "ສົ່ງອອກ" — the list's filters, every row (or only the ticked `ids`). */
export const exportObligationsQuery = z.object({
  ...obligationFilters,
  ...sortQuery(OBLIGATION_SORT_FIELDS, 'due_date', 'asc'),
  ids: zIdCsv().optional(),
});

export const obligationIdParam = z.object({ id: zId() });

/** "ສ້າງພັນທະ" — a DRAFT for an ACTIVE project. Omitted fields get the type's defaults. */
/** ວັນເລີ່ມນັບງວດ of a project's FIRST obligation: its approval day, or a chosen day. */
const cycleStart = z
  .object({ mode: z.enum(CYCLE_MODES), date: date.optional() })
  .refine((v) => v.mode !== 'CUSTOM' || !!v.date, { message: 'Choose the start day', path: ['date'] });

export const createObligationSchema = z.object({
  cycle_start: cycleStart.optional(),
  project_id: zId(),
  obligation_type_id: zIdOptional(),
  amount: amount.optional(),
  due_date: date.optional(),
  note: z.string().trim().max(1000).optional(),
  /** Evidence uploaded first (`POST /files`), attached to the new draft. */
  file_ids: z.array(zId()).max(20).optional(),
});

export const updateObligationSchema = z
  .object({
    cycle_start: cycleStart.optional(),
    obligation_type_id: zIdOptional(),
    amount: amount.optional(),
    period_start: date.optional(),
    period_end: date.optional(),
    due_date: date.optional(),
    note: z.string().trim().max(1000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' })
  .refine((v) => !v.period_start || !v.period_end || v.period_start <= v.period_end, {
    message: 'The period must end on or after it starts',
    path: ['period_end'],
  });

/** Amount requests; the date-only ones (`EXTENSION_TYPES`) are filed as extension requests. */
export const OBJECTION_TYPES = ['OBJECTION', 'WAIVER', 'REDUCTION'] as const;

/**
 * A request from the company (OBJ-1): dispute the amount, waive it all, or reduce it.
 * OBJECTION / REDUCTION carry the amount to take off; any of them may also move the due date.
 */
export const objectionSchema = z
  .object({
    type: z.enum(OBJECTION_TYPES),
    reason: z.string().trim().min(1, 'A reason is required').max(2000),
    requested_amount: z.coerce.number().int().positive().max(1e15).optional(),
    new_due_date: date.optional(),
  })
  .refine((v) => !['OBJECTION', 'REDUCTION'].includes(v.type) || v.requested_amount !== undefined, {
    message: 'Set the amount to take off',
    path: ['requested_amount'],
  });

export type ObjectionInput = z.infer<typeof objectionSchema>;

/** ຄຳຮ້ອງເລື່ອນ / ຜ່ອນຜັນ — saved as a draft, or sent for approval at once (`submit`). */
export const extensionSchema = z
  .object({
    obligation_id: zId(),
    type: z.enum(EXTENSION_TYPES),
    new_due_date: date,
    installments: z.coerce
      .number()
      .int()
      .refine((n) => (INSTALLMENT_PARTS as readonly number[]).includes(n), 'Pick 2, 3, 4 or 6 parts')
      .optional(),
    reason: z.string().trim().min(1, 'A reason is required').max(2000),
    file_ids: z.array(zId()).max(10).default([]),
    submit: z.boolean().default(false),
  })
  .refine((v) => v.type !== 'INSTALLMENT' || v.installments !== undefined, {
    message: 'Pick how many parts',
    path: ['installments'],
  });

export type ExtensionInput = z.infer<typeof extensionSchema>;

export const noteSchema = z.object({ note: z.string().trim().max(1000).optional() });
export const decisionSchema = z.object({ comment: z.string().trim().max(1000).optional() });
export const returnSchema = z.object({ comment: z.string().trim().min(1, 'A reason is required').max(1000) });
/** Cancel, withdraw and "ຂໍທວງຂັ້ນສູງ" all need a reason. */
export const reasonSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required').max(1000) });

/** The channels "ບັນທຶກການຕິດຕາມ" offers (design `Obl` follow-up dialog). */
export const FOLLOW_UP_TYPES = ['PHONE_CALL', 'SMS', 'EMAIL', 'SITE_VISIT', 'LETTER'] as const;

/** "ບັນທຶກການຕິດຕາມ" — one contact with the company while it owes money. */
export const followUpSchema = z.object({
  type: z.enum(FOLLOW_UP_TYPES),
  result: z.string().trim().min(1, 'Write what came of it').max(1000),
  next_follow_up: date.optional(),
});

/** "ແນບຫຼັກຖານ" — an uploaded file attached to the obligation. */
export const addDocumentSchema = z.object({
  file_id: zId(),
  title: z.string().trim().max(200).optional(),
});
export const documentParams = z.object({ id: zId(), docId: zId() });

export type ObligationFilters = z.infer<typeof obligationSummaryQuery>;
export type ExportObligationsQuery = z.infer<typeof exportObligationsQuery>;
export type AddDocumentInput = z.infer<typeof addDocumentSchema>;
export type FollowUpInput = z.infer<typeof followUpSchema>;
export type ListObligationsQuery = z.infer<typeof listObligationsQuery>;
export type CreateObligationInput = z.infer<typeof createObligationSchema>;
export type UpdateObligationInput = z.infer<typeof updateObligationSchema>;

/** GET /obligations/default-terms — the form's defaults for a project (and an optional type). */
export const defaultTermsQuery = z.object({
  project_id: zId(),
  obligation_type_id: zIdOptional(),
  cycle_mode: z.enum(CYCLE_MODES).optional(),
  cycle_date: date.optional(),
});
export type CycleStartInput = z.infer<typeof cycleStart>;
export type DefaultTermsQuery = z.infer<typeof defaultTermsQuery>;
