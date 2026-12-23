import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { zId } from '@/common/validation/id-schema';
import { sortQuery } from '@/common/utils/sorting';

export const PAYMENT_SORT_FIELDS = ['created_at', 'paid_date', 'verified_at', 'amount', 'code', 'company_name'] as const;

export const PAYMENT_CHANNELS = ['BANK_TRANSFER', 'CASH', 'TAXRIS', 'OTHER'] as const;
export const PAYMENT_STATUSES = ['PENDING_VERIFY', 'NEED_EVIDENCE', 'VERIFIED', 'REJECTED'] as const;
/** Same codes as registration section 7 (`BANKS` in project.schema). */
export const BANK_CODES = ['BCEL', 'LDB', 'ST_BANK', 'JDB'] as const;

const reference = z.string().trim().max(64);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');

/** "ບັນທຶກການຊຳລະ" on an obligation: the slip is required; the amount defaults to the balance. */
export const recordPaymentSchema = z
  .object({
    amount: z.coerce.number().int().positive().max(1e15).optional(),
    paid_date: z.iso.date().optional(),
    channel: z.enum(PAYMENT_CHANNELS).default('BANK_TRANSFER'),
    bank: z.enum(BANK_CODES).nullable().optional(),
    bank_reference: reference.optional(),
    evidence_file_id: zId(),
    note: z.string().trim().max(1000).optional(),
    /** ຈ່າຍລ່ວງໜ້າ: 6 or 12 months from this cycle on (the next cycles are created now); default this cycle only. */
    months: z.union([z.literal(1), z.literal(6), z.literal(12)]).optional(),
  })
  .refine((v) => v.channel !== 'BANK_TRANSFER' || !!v.bank, { message: 'Choose the bank', path: ['bank'] });

/** Filters shared by the list and its Excel export. */
export const paymentFilters = z.object({
  status: z.enum(PAYMENT_STATUSES).optional(),
  /** Payment code, receipt number, bank reference, company name or obligation code. */
  q: z.string().trim().min(1).max(120).optional(),
  channel: z.enum(PAYMENT_CHANNELS).optional(),
  bank: z.enum(BANK_CODES).optional(),
  /** Receipts issued in this month (`verified_at`). */
  verified_month: month.optional(),
});
export const listPaymentsQuery = paginationQuery.extend({
  ...paymentFilters.shape,
  ...sortQuery(PAYMENT_SORT_FIELDS, 'created_at'),
});
export const exportPaymentsQuery = paymentFilters.extend({
  ...sortQuery(PAYMENT_SORT_FIELDS, 'created_at'),
});

/** "ລະບົບກວດວ່າເລກນີ້ເຄີຍໃຊ້ແລ້ວ ຫຼືບໍ່". */
export const referenceCheckQuery = z.object({ ref: reference.min(1), exclude: zId().optional() });
/** Obligations a payment can be recorded on ("1. ພັນທະ ແລະງວດ"). */
export const payableQuery = z.object({ q: z.string().trim().max(120).optional() });

export const paymentIdParam = z.object({ id: zId() });
export const verifySchema = z.object({ note: z.string().trim().max(1000).optional() });
export const reasonSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required').max(1000) });
/** Tracking answers "ຂໍຫຼັກຖານເພີ່ມ" with a new slip (and may fix the reference). */
export const resubmitSchema = z.object({
  evidence_file_id: zId(),
  bank_reference: reference.optional(),
  note: z.string().trim().max(1000).optional(),
});

export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;
export type PaymentFilters = z.infer<typeof paymentFilters>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuery>;
export type ExportPaymentsQuery = z.infer<typeof exportPaymentsQuery>;
export type ResubmitInput = z.infer<typeof resubmitSchema>;
