import type { NotificationAttempt, NotificationOutbox, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import type { ListNotifyHistoryQuery } from '@/modules/notify-history/notify-history.schema';
import { userLabel } from '@/common/utils/user-label';

/**
 * Every filter the list accepts, with paging and sorting removed. `status` is optional
 * rather than merely possibly-undefined because the stats query drops the key entirely —
 * its status breakdown is what the status filter would be filtering.
 */
export type NotifyHistoryFilters = Partial<
  Omit<ListNotifyHistoryQuery, 'limit' | 'offset' | 'sort'>
>;

/**
 * Build the Prisma `where` for a send-history listing. Pure + exported so the filter matrix
 * can be unit-tested without a database, exactly as `buildAuditLogWhere` is.
 *
 * No `deleted_at`: `notification_outbox` has no such column, and a delivery record you can
 * soft-delete answers none of the questions it exists to answer. Rows leave only by the
 * relay's retention sweep.
 *
 * No organization scope by default either — the platform console's view is cross-org, and
 * `organization_id` is a filter here rather than a boundary.
 */
export function buildNotifyHistoryWhere(f: NotifyHistoryFilters): Prisma.NotificationOutboxWhereInput {
  const hasRange = Boolean(f.date_from || f.date_to);
  return {
    ...(f.status?.length ? { status: { in: [...f.status] } } : {}),
    ...(f.channel?.length ? { channel: { in: [...f.channel] } } : {}),
    ...(f.type ? { type: f.type } : {}),
    ...(f.organization_id ? { organization_id: f.organization_id } : {}),
    ...(f.user_id ? { user_id: f.user_id } : {}),
    ...(f.message_id ? { message_id: f.message_id } : {}),
    ...(f.request_id ? { request_id: f.request_id } : {}),
    ...(f.recipient ? { recipient: { contains: f.recipient, mode: 'insensitive' } } : {}),
    // `q` spans the two clear text columns. Deliberately NOT `type` — a search for "invite"
    // would then return every invite ever sent and bury the address someone was looking for.
    ...(f.q
      ? {
          OR: [
            { recipient: { contains: f.q, mode: 'insensitive' as const } },
            { subject: { contains: f.q, mode: 'insensitive' as const } },
          ],
        }
      : {}),
    ...(hasRange
      ? {
          created_at: {
            ...(f.date_from ? { gte: f.date_from } : {}),
            ...(f.date_to ? { lte: f.date_to } : {}),
          },
        }
      : {}),
  };
}

/** `-field` is descending, matching the `sort` convention the usage module established. */
export function buildNotifyHistoryOrderBy(
  sort: ListNotifyHistoryQuery['sort'],
): Prisma.NotificationOutboxOrderByWithRelationInput {
  const descending = sort.startsWith('-');
  const field = (descending ? sort.slice(1) : sort) as 'created_at' | 'completed_at' | 'attempts';
  return { [field]: descending ? 'desc' : 'asc' };
}

/**
 * Read-only over `notification_outbox`, plus the one write the console is allowed: re-arming
 * a failed message. Everything else that mutates this table is the publisher, the relay or
 * the results worker.
 */
export class NotifyHistoryRepository extends BaseRepository {
  list(params: ListNotifyHistoryQuery): Promise<NotificationOutbox[]> {
    return this.db.notificationOutbox.findMany({
      where: buildNotifyHistoryWhere(params),
      orderBy: buildNotifyHistoryOrderBy(params.sort),
      take: params.limit,
      skip: params.offset,
    });
  }

  count(filters: NotifyHistoryFilters): Promise<number> {
    return this.db.notificationOutbox.count({ where: buildNotifyHistoryWhere(filters) });
  }

  findByMessageId(messageId: string): Promise<NotificationOutbox | null> {
    return this.db.notificationOutbox.findUnique({ where: { message_id: messageId } });
  }

  listAttempts(messageId: string): Promise<NotificationAttempt[]> {
    return this.db.notificationAttempt.findMany({
      where: { message_id: messageId },
      orderBy: { attempt_no: 'asc' },
    });
  }

  /** Status and channel breakdowns in two grouped reads rather than one row per message. */
  async stats(filters: NotifyHistoryFilters): Promise<{
    byStatus: { status: string; count: number }[];
    byChannel: { channel: string; count: number }[];
  }> {
    const where = buildNotifyHistoryWhere(filters);
    const [byStatus, byChannel] = await Promise.all([
      this.db.notificationOutbox.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.db.notificationOutbox.groupBy({ by: ['channel'], where, _count: { _all: true } }),
    ]);
    return {
      byStatus: byStatus.map((row) => ({ status: row.status, count: row._count._all })),
      byChannel: byChannel.map((row) => ({ channel: row.channel, count: row._count._all })),
    };
  }

  /**
   * Re-arm a failed message for the relay's next sweep.
   *
   * `updateMany` with `status: 'FAILED'` in the WHERE rather than a bare update, so two
   * operators clicking Retry at the same moment cannot both re-arm it: the second matches
   * zero rows and the caller reports the conflict.
   *
   * `last_error` is cleared because the row is no longer in that state, and the durable
   * record of it now lives in `notification_attempt` — which is what made clearing it safe.
   */
  async retry(messageId: string): Promise<number> {
    const { count } = await this.db.notificationOutbox.updateMany({
      where: { message_id: messageId, status: 'FAILED' },
      data: {
        status: 'PENDING',
        available_at: new Date(),
        published_at: null,
        completed_at: null,
        last_error: null,
        last_error_permanent: null,
      },
    });
    return count;
  }

  /** Org and user names for one page, resolved in one read each — no relation exists here. */
  async labelsFor(
    organizationIds: bigint[],
    userIds: bigint[],
  ): Promise<{ orgs: Map<string, string>; users: Map<string, string> }> {
    const [orgs, users] = await Promise.all([
      organizationIds.length
        ? this.db.organization.findMany({
            where: { id: { in: organizationIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      userIds.length
        ? this.db.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true, username: true, email: true },
          })
        : Promise.resolve([]),
    ]);
    return {
      orgs: new Map(orgs.map((o) => [o.id.toString(), o.name])),
      // The email when there is one (this column has always shown it); a username-only
      // account falls back to its label rather than a blank.
      users: new Map(users.map((u) => [u.id.toString(), u.email ?? userLabel(u)])),
    };
  }
}

export const notifyHistoryRepository = new NotifyHistoryRepository();
