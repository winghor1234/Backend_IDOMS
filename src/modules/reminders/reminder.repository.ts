import type { DeliveryStatus, MessageChannel, ObligationStatus, Prisma, ReminderChannel } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

export class ReminderRepository extends BaseRepository {
  /** Obligations that may need a reminder, with contacts and the section-5 settings. */
  candidates(statuses: readonly ObligationStatus[], obligationId?: bigint) {
    return this.db.obligation.findMany({
      where: {
        deleted_at: null,
        status: { in: [...statuses] },
        balance: { gt: 0n },
        ...(obligationId ? { id: obligationId } : {}),
      },
      select: {
        id: true,
        organization_id: true,
        code: true,
        due_date: true,
        balance: true,
        overdue_at: true,
        obligation_type: { select: { name: true } },
        schedule: { select: { calc_params: true } },
        project: {
          select: {
            schedules: { where: { deleted_at: null }, orderBy: { id: 'asc' }, take: 1, select: { calc_params: true } },
            company: {
              select: {
                name: true,
                email: true,
                phone: true,
                contacts: {
                  where: { deleted_at: null, receive_reminders: true },
                  orderBy: [{ is_primary: 'desc' }, { id: 'asc' }],
                  select: { email: true, phone: true, whatsapp: true },
                },
              },
            },
          },
        },
      },
    });
  }

  /**
   * Claim one (obligation, point, channel, recipient). The unique key makes this the
   * compare-and-swap: a second run — or a second replica — gets `null` and sends nothing.
   * `skipDuplicates` (ON CONFLICT DO NOTHING) so the expected clash is not a logged error.
   */
  async claim(data: Prisma.ObligationReminderCreateManyInput) {
    const [row] = await this.db.obligationReminder.createManyAndReturn({
      data: [data],
      skipDuplicates: true,
      select: { id: true },
    });
    return row ?? null;
  }

  finish(id: bigint, status: DeliveryStatus, error?: string | null) {
    return this.db.obligationReminder.update({
      where: { id },
      data: { status, error: error ?? null, sent_at: status === 'SENT' ? new Date() : null },
    });
  }

  markOverdue(id: bigint, at: Date) {
    return this.db.obligation.update({ where: { id }, data: { overdue_at: at } });
  }

  listFor(organizationId: bigint, obligationId: bigint) {
    return this.db.obligationReminder.findMany({
      where: { organization_id: organizationId, obligation_id: obligationId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    });
  }

  findObligation(organizationId: bigint, id: bigint) {
    return this.db.obligation.findFirst({ where: { id, organization_id: organizationId, deleted_at: null }, select: { id: true } });
  }

  /** The department's saved reminder points (empty = the defaults apply). */
  rulesOf(organizationId: bigint) {
    return this.db.reminderRule.findMany({
      where: { organization_id: organizationId, event: 'PAYMENT_DUE' },
      select: { offset_days: true, is_active: true, channels: true, template_code: true },
      orderBy: { offset_days: 'desc' },
    });
  }

  /** Replaces the department's reminder points (one transaction). */
  async saveRules(
    organizationId: bigint,
    userId: bigint,
    rules: { offset_days: number; is_active: boolean; channels: MessageChannel[]; template_code: string }[],
  ) {
    await this.db.$transaction([
      this.db.reminderRule.deleteMany({ where: { organization_id: organizationId, event: 'PAYMENT_DUE' } }),
      this.db.reminderRule.createMany({
        data: rules.map((r) => ({ ...r, organization_id: organizationId, event: 'PAYMENT_DUE' as const, created_by: userId, updated_by: userId })),
      }),
    ]);
  }

  /** Staff who handle obligations in this org (role grants `obligations.manage`). */
  async staffIds(organizationId: bigint): Promise<bigint[]> {
    const rows = await this.db.organizationMember.findMany({
      where: {
        organization_id: organizationId,
        status: 'ACTIVE',
        accepted_at: { not: null },
        role: { permissions: { some: { deleted_at: null, permission: { code: 'obligations.manage' } } } },
      },
      select: { user_id: true },
    });
    return rows.map((r) => r.user_id);
  }
}

export type ReminderCandidate = Awaited<ReturnType<ReminderRepository['candidates']>>[number];
export type ReminderChannelT = ReminderChannel;

export const reminderRepository = new ReminderRepository();
