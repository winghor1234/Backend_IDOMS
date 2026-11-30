import { z } from 'zod';
import { AuditAction } from '@/generated/prisma/client';
import { zIdOptional } from '@/common/validation/id-schema';

/**
 * Org audit-log filters, mirroring the reference router: `action` / `entity_type` / `user_id`
 * exact matches + a `created_at` range (date_from..date_to) + limit/offset paging (defaults
 * 50, capped 200, newest-first). Every field is optional; the frontend may send none.
 */
export const listAuditLogsQuery = z.object({
  limit: z.coerce.number().int().positive().max(200).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
  // `action` is an enum column now, so an unknown verb is a 400 rather than a query that
  // silently matches nothing. The platform console filters client-side, so this is unused
  // by the only caller — but a wrong value should still say so.
  action: z.nativeEnum(AuditAction).optional(),
  entity_type: z.string().trim().min(1).max(120).optional(),
  user_id: zIdOptional(),
  date_from: z.coerce.date().optional(),
  date_to: z.coerce.date().optional(),
});

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuery>;
