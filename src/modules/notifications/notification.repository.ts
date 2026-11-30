import type { Notification, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

/**
 * Every query is bound to one (organization, user) pair and excludes soft-deleted rows,
 * so a caller can only ever touch their own inbox. `organizationId: null` matches rows
 * with no org (platform staff's own inbox) rather than every org — Prisma compiles it to
 * `organization_id IS NULL`. Notifications are otherwise mutated elsewhere in the
 * pipeline; this repo only lists and flips `read_at`.
 */
export class NotificationRepository extends BaseRepository {
  /** The user's inbox, newest-first. `limit` undefined → the full inbox (no `take`). */
  listForUser(
    organizationId: bigint | null,
    userId: bigint,
    opts: { limit?: number; offset: number },
  ): Promise<Notification[]> {
    return this.db.notification.findMany({
      where: this.ownedBy(organizationId, userId),
      orderBy: { created_at: 'desc' },
      ...(opts.limit !== undefined ? { take: opts.limit } : {}),
      skip: opts.offset,
    });
  }

  findOwned(organizationId: bigint | null, userId: bigint, id: bigint): Promise<Notification | null> {
    return this.db.notification.findFirst({ where: { id, ...this.ownedBy(organizationId, userId) } });
  }

  /**
   * Write one inbox row.
   *
   * This repository was read-only, and nothing in the product ever created a
   * notification — the table was populated by the seed and by nothing else — so
   * every "we should notify someone" in the codebase quietly meant "we don't".
   * Writes are separate from the (organization, user)-bound reads above on
   * purpose: the caller decides the recipient, the reads still can't cross inboxes.
   */
  createMany(rows: Prisma.NotificationCreateManyInput[]): Promise<{ count: number }> {
    if (rows.length === 0) return Promise.resolve({ count: 0 });
    return this.db.notification.createMany({ data: rows });
  }

  markRead(id: bigint): Promise<Notification> {
    return this.db.notification.update({ where: { id }, data: { read_at: new Date() } });
  }

  /** Mark every still-unread notification for the user as read; returns the number updated. */
  async markAllRead(organizationId: bigint | null, userId: bigint): Promise<number> {
    const { count } = await this.db.notification.updateMany({
      where: { ...this.ownedBy(organizationId, userId), read_at: null },
      data: { read_at: new Date() },
    });
    return count;
  }

  private ownedBy(organizationId: bigint | null, userId: bigint): Prisma.NotificationWhereInput {
    return { user_id: userId, organization_id: organizationId, ...this.notDeleted };
  }
}

export const notificationRepository = new NotificationRepository();
