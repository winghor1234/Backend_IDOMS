import type { XlsxExport } from '@/common/utils/xlsx';
import type { DataScope } from '@/common/access/data-scope';
import { messageScope } from '@/common/access/scope-where';
import { actorNames } from '@/common/people/actor-name.repository';
import { isoDate } from '@/common/utils/date-only';
import { type MessageRepository, messageRepository } from '@/modules/messaging/message.repository';
import { filterWhere, tabWhere, toView } from '@/modules/messaging/message.service';
import { laoDateOf as laoDate, laoDayStart, laoTimeOf } from '@/modules/messaging/messaging.rules';
import type { MessageFilters } from '@/modules/messaging/messaging.schema';
import type { MessagingSummary } from '@/modules/messaging/messaging.types';

const DAY_MS = 86_400_000;
const EXPORT_LIMIT = 5000;
const UPCOMING = 5;

const STATUS_LO: Record<string, string> = {
  SCHEDULED: 'ຕັ້ງເວລາ',
  QUEUED: 'ລໍຖ້າ',
  SENDING: 'ລໍຖ້າ',
  SENT: 'ສົ່ງແລ້ວ',
  FAILED: 'ບໍ່ສຳເລັດ',
  CANCELLED: 'ຍົກເລີກແລ້ວ',
};
const CATEGORY_LO: Record<string, string> = { OBLIGATION: 'ເຕືອນພັນທະ', ASSESSMENT: 'ຜົນການປະເມີນ', REPORT: 'ລາຍງານ ແລະຜົນ' };

/** The notifications dashboard and the history export. */
export class MessageReportService {
  constructor(private readonly repo: MessageRepository = messageRepository) {}

  async summary(organizationId: bigint, scope: DataScope, now: Date = new Date()): Promise<MessagingSummary> {
    const today = laoDayStart(now);
    const since30 = new Date(today.getTime() - 29 * DAY_MS);
    const since7 = new Date(today.getTime() - 6 * DAY_MS);
    const [groups, current, outcomes, upcoming] = await Promise.all([
      this.repo.groupSince(organizationId, scope, since30),
      this.repo.countByStatus({ organization_id: organizationId, ...messageScope(scope) }),
      this.repo.outcomesSince(organizationId, scope, since7),
      this.repo.upcoming(organizationId, scope, UPCOMING),
    ]);
    const sum = (pick: (g: (typeof groups)[number]) => boolean) =>
      groups.filter(pick).reduce((n, g) => n + g._count._all, 0);
    const sent = sum((g) => g.status === 'SENT');
    const failed30 = sum((g) => g.status === 'FAILED');
    const channel = (c: 'SMS' | 'EMAIL') => ({
      total: sum((g) => g.channel === c && g.status !== 'CANCELLED'),
      sent: sum((g) => g.channel === c && g.status === 'SENT'),
      failed: sum((g) => g.channel === c && g.status === 'FAILED'),
    });
    const days = Array.from({ length: 7 }, (_, i) => ({ date: laoDate(new Date(since7.getTime() + i * DAY_MS)), sent: 0, failed: 0 }));
    for (const o of outcomes) {
      const day = days.find((d) => d.date === laoDate(o.sent_at ?? o.updated_at));
      if (day) day[o.status === 'SENT' ? 'sent' : 'failed']++;
    }
    const who = await actorNames.lookup(upcoming.map((m) => m.created_by));
    return {
      sent,
      success_rate: sent + failed30 ? Math.round((sent / (sent + failed30)) * 100) : null,
      pending: (current.QUEUED ?? 0) + (current.SENDING ?? 0),
      failed: current.FAILED ?? 0,
      scheduled: current.SCHEDULED ?? 0,
      days,
      by_category: {
        OBLIGATION: sum((g) => g.category === 'OBLIGATION'),
        ASSESSMENT: sum((g) => g.category === 'ASSESSMENT'),
        REPORT: sum((g) => g.category === 'REPORT'),
      },
      by_channel: { SMS: channel('SMS'), EMAIL: channel('EMAIL') },
      upcoming: upcoming.map((m) => toView(m, who)),
      any: Object.values(current).some((n) => (n ?? 0) > 0),
    };
  }

  async exportXlsx(organizationId: bigint, scope: DataScope, f: MessageFilters, now: Date = new Date()): Promise<XlsxExport> {
    const [rows] = await this.repo.list(
      { ...filterWhere(organizationId, scope, f, now), ...tabWhere(f.tab) },
      { limit: EXPORT_LIMIT, offset: 0 },
    );
    const at = (d: Date | null) => (d ? `${laoDate(d)} ${laoTimeOf(d)}` : null);
    return {
      filename: `notifications-${isoDate(now)}.xlsx`,
      sheets: [
        {
          name: 'ປະຫວັດການສົ່ງ',
          headers: ['ລະຫັດ', 'ໝວດ', 'ຊ່ອງທາງ', 'ຜູ້ຮັບ', 'ທີ່ຢູ່', 'ຫົວຂໍ້ / ຂໍ້ຄວາມ', 'ອ້າງອີງ', 'ເວລາ', 'ສົ່ງເມື່ອ', 'ສະຖານະ', 'ຄັ້ງ', 'ສາເຫດ'],
          rows: rows.map((m) => [
            m.code,
            CATEGORY_LO[m.category] ?? m.category,
            m.channel === 'EMAIL' ? 'Email' : 'SMS',
            m.recipient_name,
            m.address,
            m.subject ?? m.body,
            m.ref,
            at(m.scheduled_at),
            at(m.sent_at),
            STATUS_LO[m.status] ?? m.status,
            m.attempts,
            m.error,
          ]),
        },
      ],
    };
  }
}

export const messageReportService = new MessageReportService();
