import { NotFoundError } from '@/common/errors';
import type { Notification } from '@/generated/prisma/client';
import { type NotificationRepository, notificationRepository } from '@/modules/notifications/notification.repository';
import type { ListNotificationsQuery } from '@/modules/notifications/notification.schema';
import type { NotificationView } from '@/modules/notifications/notification.types';

/** `type`/`title` are nullable in the DB but non-null in the client contract → coalesce. */
function toView(n: Notification): NotificationView {
  return {
    id: n.id,
    type: n.type ?? '',
    title: n.title ?? '',
    body: n.body,
    link: n.link,
    read_at: n.read_at?.toISOString() ?? null,
    created_at: n.created_at.toISOString(),
  };
}

/**
 * The signed-in user's own notification inbox. Every method is scoped to (org, user), so
 * a user can only read or mutate their own notifications — the route's catalog permission
 * gates access, but ownership is enforced here regardless of role. `organizationId` is
 * nullable: platform staff carry no org, and `null` scopes to their own org-less inbox
 * rather than another caller's org (Prisma's `{ organization_id: null }` is `IS NULL`,
 * not "any org").
 */
export class NotificationService {
  constructor(private readonly repo: NotificationRepository = notificationRepository) {}

  async list(
    organizationId: bigint | null,
    userId: bigint,
    params: ListNotificationsQuery,
  ): Promise<NotificationView[]> {
    const rows = await this.repo.listForUser(organizationId, userId, { limit: params.limit, offset: params.offset });
    return rows.map(toView);
  }

  /** Idempotent — marking an already-read notification read is a no-op. */
  async markRead(organizationId: bigint | null, userId: bigint, id: bigint): Promise<NotificationView> {
    const existing = await this.repo.findOwned(organizationId, userId, id);
    if (!existing) throw new NotFoundError('Notification not found');
    if (existing.read_at) return toView(existing);
    return toView(await this.repo.markRead(id));
  }

  async markAllRead(organizationId: bigint | null, userId: bigint): Promise<{ updated: number }> {
    return { updated: await this.repo.markAllRead(organizationId, userId) };
  }
}

export const notificationService = new NotificationService();

/** One in-app notification to one person. `link` is a portal-relative path. */
export interface NotifyInput {
  organizationId: bigint | null;
  userId: bigint;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
}

/**
 * Deliver in-app notifications, fire-and-forget.
 *
 * Deliberately `void`, and deliberately swallowing its own failures: a notification
 * is a courtesy on top of an action that has already committed. Awaiting it would
 * put the inbox on the critical path of a money transaction, and letting it throw
 * would fail a request whose work is already done. Same contract as `recordAudit`.
 *
 * Recipients with no user id are dropped rather than written to a null inbox, and
 * duplicates are collapsed — the same person is often both parties on a change.
 */
export function notifyUsers(inputs: (NotifyInput | null)[]): void {
  const seen = new Set<string>();
  const rows = inputs
    .filter((n): n is NotifyInput => n != null)
    .filter((n) => {
      const key = `${n.userId}:${n.type}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((n) => ({
      user_id: n.userId,
      organization_id: n.organizationId,
      type: n.type,
      channel: 'IN_APP',
      title: n.title,
      body: n.body ?? null,
      link: n.link ?? null,
      delivered_at: new Date(),
    }));
  if (rows.length === 0) return;
  void notificationRepository.createMany(rows).catch(() => {
    // Swallowed by design — see the docblock.
  });
}
