import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { zIdOptional } from '@/common/validation/id-schema';
import { NOTIFY_CHANNELS } from '@/infra/notify/contract/notify.contract';

/**
 * `notification_outbox.status` is a VarChar, not a Prisma enum, so the tuple lives here —
 * the same four values the publisher, the relay and the results worker write.
 */
export const NOTIFY_HISTORY_STATUSES = ['PENDING', 'PUBLISHED', 'SENT', 'FAILED'] as const;
export type NotifyHistoryStatus = (typeof NOTIFY_HISTORY_STATUSES)[number];

/**
 * A multi-value filter, normalized to an array so the repository never branches.
 *
 * ⚠ COMMA-SEPARATED, not a repeated param — `?status=PENDING,PUBLISHED`, never
 * `?status=PENDING&status=PUBLISHED`.
 *
 * `hppMiddleware` (common/middleware/security.ts) is an app-wide parameter-pollution guard
 * that reduces every array-valued query key to its LAST element before any validator runs.
 * So a repeated param does not arrive as an array here — it arrives as the last value, and
 * a two-status filter would silently apply only the second one. Verified against the live
 * API: `?channel=EMAIL&channel=WHATSAPP` returned only the WhatsApp rows.
 *
 * An array is still accepted, for internal callers that bypass HTTP.
 */
function multiValue<T extends readonly [string, ...string[]]>(values: T) {
  const member = z.enum(values);
  return z
    .union([z.string(), z.array(member)])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      if (Array.isArray(v)) return v;
      const parts = v
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      const parsed: T[number][] = [];
      for (const part of parts) {
        const result = member.safeParse(part);
        if (!result.success) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Invalid value "${part}". Expected one of: ${values.join(', ')}.`,
          });
          return z.NEVER;
        }
        parsed.push(result.data);
      }
      return parsed.length ? parsed : undefined;
    });
}

/**
 * `GET /platform/notify/history`.
 *
 * `status` and `channel` take repeated params (`?status=PENDING&status=PUBLISHED`) because
 * the console's "In flight" chip is one control over two statuses.
 */
export const listNotifyHistoryQuery = paginationQuery.extend({
  status: multiValue(NOTIFY_HISTORY_STATUSES),
  channel: multiValue(NOTIFY_CHANNELS),
  type: z.string().trim().min(1).max(64).optional(),
  organization_id: zIdOptional(),
  user_id: zIdOptional(),
  message_id: z.string().uuid().optional(),
  request_id: z.string().trim().min(1).max(64).optional(),
  /** Case-insensitive substring over the clear `recipient` projection. */
  recipient: z.string().trim().min(2).max(320).optional(),
  /** Free text over recipient + subject. Two chars minimum so it cannot scan the table. */
  q: z.string().trim().min(2).max(320).optional(),
  date_from: z.coerce.date().optional(),
  date_to: z.coerce.date().optional(),
  /** `field` ascending, `-field` descending. Whitelisted, so a typo is a 422 not a silent sort. */
  sort: z
    .enum([
      'created_at',
      '-created_at',
      'completed_at',
      '-completed_at',
      'attempts',
      '-attempts',
    ])
    .default('-created_at'),
});
export type ListNotifyHistoryQuery = z.infer<typeof listNotifyHistoryQuery>;

/** The stat-card counts honour the same filters as the list, minus paging and sorting. */
export const notifyHistoryStatsQuery = listNotifyHistoryQuery
  .omit({ limit: true, offset: true, sort: true, status: true })
  .extend({ channel: multiValue(NOTIFY_CHANNELS) });
export type NotifyHistoryStatsQuery = z.infer<typeof notifyHistoryStatsQuery>;

/**
 * The path key is the `message_id` UUID, not the bigint `id`.
 *
 * It is the natural key everything else already agrees on — the BullMQ job id, the Redis
 * dedupe key, the UsageEvent dedupe key and `notification_attempt.message_id` — so a
 * support agent pasting an id from a log lands on the right row without a translation step.
 */
export const notifyMessageParam = z.object({ messageId: z.string().uuid() });
export type NotifyMessageParam = z.infer<typeof notifyMessageParam>;
