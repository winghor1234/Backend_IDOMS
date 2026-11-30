import { z } from 'zod';
import { zId } from '@/common/validation/id-schema';
import { paginationQuery } from '@/common/utils/pagination';

export const APPROVAL_TYPES = [
  'PROJECT_REGISTER',
  'OBLIGATION_ISSUE',
  'ESCALATION',
  'OBJECTION',
  'PAYMENT_VERIFY',
  'CERTIFICATE',
] as const;
export const REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED'] as const;

export const listApprovalsQuery = paginationQuery.extend({
  status: z.enum(REQUEST_STATUSES).optional(),
  type: z.enum(APPROVAL_TYPES).optional(),
});

export const approvalIdParam = z.object({ id: zId() });

export type ListApprovalsQuery = z.infer<typeof listApprovalsQuery>;
