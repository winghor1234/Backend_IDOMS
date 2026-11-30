import { z } from 'zod';
import { zIdOptional } from '@/common/validation/id-schema';
import { listQueryBase } from '@/common/http/page-query';

export const auditListQuery = listQueryBase.extend({
  action: z.string().trim().min(1).max(100).optional(),
  entity_type: z.string().trim().min(1).max(100).optional(),
  entity_id: z.string().trim().min(1).max(100).optional(),
  user_id: zIdOptional(),
  date_from: z.string().datetime({ offset: true }).optional(),
  date_to: z.string().datetime({ offset: true }).optional(),
});

export type AuditListQuery = z.infer<typeof auditListQuery>;
