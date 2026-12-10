import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { APPROVAL_TYPES } from '@/modules/approvals/approval.schema';

/** GET /approvals/history — decisions taken, newest first. */
export const historyQuery = paginationQuery.extend({
  q: z.string().trim().min(1).max(120).optional(),
  type: z.enum(APPROVAL_TYPES).optional(),
  result: z.enum(['APPROVED', 'RETURNED', 'REJECTED']).optional(),
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM')
    .optional(),
});

/** POST /approvals/:id/comments — an internal note on a request. */
export const commentSchema = z.object({ body: z.string().trim().min(1).max(2000) });

/** GET /approvals/preview?type= */
export const previewQuery = z.object({ type: z.enum(APPROVAL_TYPES) });

export type PreviewQuery = z.infer<typeof previewQuery>;
export type HistoryQuery = z.infer<typeof historyQuery>;
