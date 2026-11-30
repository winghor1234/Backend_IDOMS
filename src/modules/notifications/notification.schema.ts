import { z } from 'zod';
import { zId, zIdOptional } from '@/common/validation/id-schema';

/**
 * Optional limit/offset paging. The admin portal fetches the whole inbox (no params)
 * and derives read/unread counts client-side, so `limit` is OPTIONAL: omit it and every
 * notification for the user is returned (newest-first). A caller may still page if it wants.
 */
export const listNotificationsQuery = z.object({
  limit: z.coerce.number().int().positive().max(200).optional(),
  offset: z.coerce.number().int().nonnegative().default(0),
});

export const notificationIdParam = z.object({ id: zId() });

/**
 * `branch_id` is OPTIONAL: the portal's SSE client omits it when no branch is selected, and
 * an owner with no branch chosen subscribes to the org firehose.
 */
export const notificationStreamQuery = z.object({ branch_id: zIdOptional() });

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuery>;
export type NotificationStreamQuery = z.infer<typeof notificationStreamQuery>;
