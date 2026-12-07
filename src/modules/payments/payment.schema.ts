import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { zId } from '@/common/validation/id-schema';
import { sortQuery } from '@/common/utils/sorting';

export const PAYMENT_SORT_FIELDS = ['created_at', 'paid_date', 'verified_at', 'amount', 'code', 'company_name'] as const;

export const PAYMENT_CHANNELS = ['BANK_TRANSFER', 'CASH', 'TAXRIS', 'OTHER'] as const;
export const PAYMENT_STATUSES = ['PENDING_VERIFY', 'NEED_EVIDENCE', 'VERIFIED', 'REJECTED'] as const;
/** Same codes as registration section 7 (`BANKS` in project.schema). */
export const BANK_CODES = ['BCEL', 'LDB', 'ST_BANK', 'JDB'] as const;

/** "ບັນທຶກການຊຳລະ" on an obligation. The amount defaults to the obligation's balance. */
export const recordPaymentSchema = z
  .object({
    amount: z.coerce.number().int().positive().max(1e15).optional(),
    paid_date: z.iso.date().optional(),
    channel: z.enum(PAYMENT_CHANNELS).default('BANK_TRANSFER'),
    bank: z.enum(BANK_CODES).nullable().optional(),
    bank_reference: z.string().trim().max(64).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.channel !== 'BANK_TRANSFER' || !!v.bank, { message: 'Choose the bank', path: ['bank'] });

export const listPaymentsQuery = paginationQuery.extend({
  status: z.enum(PAYMENT_STATUSES).optional(),
  /** Payment code, receipt number or company name. */
  q: z.string().trim().min(1).max(120).optional(),
  ...sortQuery(PAYMENT_SORT_FIELDS, 'created_at'),
});

export const paymentIdParam = z.object({ id: zId() });
export const verifySchema = z.object({ note: z.string().trim().max(1000).optional() });
export const needEvidenceSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required').max(1000) });

export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuery>;
