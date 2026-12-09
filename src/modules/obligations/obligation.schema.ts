import { z } from 'zod';
import { zId, zIdOptional } from '@/common/validation/id-schema';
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

export const listObligationsQuery = paginationQuery.extend({
  /** Company name, project name/code or obligation code. */
  q: z.string().trim().min(1).max(120).optional(),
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
  ...sortQuery(OBLIGATION_SORT_FIELDS, 'due_date', 'asc'),
});

export const obligationIdParam = z.object({ id: zId() });

/** "ສ້າງພັນທະ" — a DRAFT for an ACTIVE project. Omitted fields get the type's defaults. */
export const createObligationSchema = z.object({
  project_id: zId(),
  obligation_type_id: zIdOptional(),
  amount: amount.optional(),
  due_date: date.optional(),
  note: z.string().trim().max(1000).optional(),
});

export const updateObligationSchema = z
  .object({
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

export const OBJECTION_TYPES = ['OBJECTION', 'WAIVER', 'REDUCTION', 'EXTENSION'] as const;

/**
 * A request from the company (OBJ-1): dispute the amount, waive it all, reduce it, or extend the
 * due date. OBJECTION / REDUCTION carry the amount to take off; EXTENSION the new due date.
 */
export const objectionSchema = z
  .object({
    type: z.enum(OBJECTION_TYPES),
    reason: z.string().trim().min(1, 'A reason is required').max(2000),
    requested_amount: z.coerce.number().int().positive().max(1e15).optional(),
    new_due_date: date.optional(),
  })
  .refine((v) => v.type !== 'EXTENSION' || !!v.new_due_date, { message: 'Set the new due date', path: ['new_due_date'] })
  .refine((v) => !['OBJECTION', 'REDUCTION'].includes(v.type) || v.requested_amount !== undefined, {
    message: 'Set the amount to take off',
    path: ['requested_amount'],
  });

export type ObjectionInput = z.infer<typeof objectionSchema>;

export const noteSchema = z.object({ note: z.string().trim().max(1000).optional() });
export const decisionSchema = z.object({ comment: z.string().trim().max(1000).optional() });
export const returnSchema = z.object({ comment: z.string().trim().min(1, 'A reason is required').max(1000) });
export const cancelSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required').max(1000) });

export type ListObligationsQuery = z.infer<typeof listObligationsQuery>;
export type CreateObligationInput = z.infer<typeof createObligationSchema>;
export type UpdateObligationInput = z.infer<typeof updateObligationSchema>;
