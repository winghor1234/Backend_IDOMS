import type { MessageStatus, Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { messageScope } from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';
import { formatDocumentNo, nextDocumentRange } from '@/common/sequence/document-number';
import { periodKeyOf } from '@/modules/obligations/obligation.rules';

const messageInclude = {
  template: { select: { id: true, name: true } },
  rule: { select: { id: true, event: true, offset_days: true } },
} satisfies Prisma.OutboundMessageInclude;

export type MessageRow = Prisma.OutboundMessageGetPayload<{ include: typeof messageInclude }>;
type Page = { limit: number; offset: number };

/** The send log (`outbound_message`) and its tries. */
export class MessageRepository extends BaseRepository {
  async list(where: Prisma.OutboundMessageWhereInput, page: Page): Promise<[MessageRow[], number]> {
    return Promise.all([
      this.db.outboundMessage.findMany({
        where,
        include: messageInclude,
        orderBy: [{ scheduled_at: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
      }),
      this.db.outboundMessage.count({ where }),
    ]);
  }

  async countByStatus(where: Prisma.OutboundMessageWhereInput): Promise<Partial<Record<MessageStatus, number>>> {
    const rows = await this.db.outboundMessage.groupBy({ by: ['status'], where, _count: { _all: true } });
    return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  }

  find(organizationId: bigint, id: bigint) {
    return this.db.outboundMessage.findFirst({
      where: { id, organization_id: organizationId },
      include: { ...messageInclude, attempt_rows: { orderBy: { id: 'asc' } } },
    });
  }

  findMany(organizationId: bigint, scope: DataScope, ids: bigint[]) {
    return this.db.outboundMessage.findMany({ where: { organization_id: organizationId, ...messageScope(scope), id: { in: ids } } });
  }

  /** `count` new NTF-YYMM-NNNN codes. */
  async codes(organizationId: bigint, count: number, now: Date = new Date()): Promise<string[]> {
    const period = periodKeyOf(now);
    const first = await nextDocumentRange(this.db, organizationId, 'NTF', period, count);
    return Array.from({ length: count }, (_, i) => formatDocumentNo('NTF', first + i, period));
  }

  hasDedupe(organizationId: bigint, key: string) {
    return this.db.outboundMessage.findFirst({ where: { organization_id: organizationId, dedupe_key: key }, select: { id: true } });
  }

  createMany(data: Prisma.OutboundMessageCreateManyInput[]) {
    return this.db.outboundMessage.createManyAndReturn({ data, select: { id: true } });
  }

  /** A rule message: the dedupe key makes a second run insert nothing (ON CONFLICT DO NOTHING). */
  async insertOnce(data: Prisma.OutboundMessageCreateManyInput): Promise<boolean> {
    const rows = await this.db.outboundMessage.createManyAndReturn({ data: [data], skipDuplicates: true, select: { id: true } });
    return rows.length > 0;
  }

  /** Compare-and-swap on the status, so two people (or a person and the dispatcher) never both act. */
  async moveIf(id: bigint, from: readonly MessageStatus[], data: Prisma.OutboundMessageUpdateManyMutationInput): Promise<boolean> {
    const r = await this.db.outboundMessage.updateMany({ where: { id, status: { in: [...from] } }, data });
    return r.count === 1;
  }

  // ─── Dispatcher ────────────────────────────────────────────────────────────

  /** Scheduled messages whose time has come join the queue. */
  promoteScheduled(now: Date) {
    return this.db.outboundMessage.updateMany({
      where: { status: 'SCHEDULED', scheduled_at: { lte: now } },
      data: { status: 'QUEUED', next_attempt_at: now },
    });
  }

  /** A dispatcher that died mid-send leaves SENDING rows: put them back after a while. */
  requeueStuck(before: Date) {
    return this.db.outboundMessage.updateMany({
      where: { status: 'SENDING', updated_at: { lt: before } },
      data: { status: 'QUEUED', next_attempt_at: new Date() },
    });
  }

  dueIds(now: Date, limit: number) {
    return this.db.outboundMessage.findMany({
      where: { status: 'QUEUED', next_attempt_at: { lte: now } },
      orderBy: { next_attempt_at: 'asc' },
      take: limit,
      select: { id: true },
    });
  }

  findById(id: bigint) {
    return this.db.outboundMessage.findUnique({ where: { id } });
  }

  addAttempt(messageId: bigint, ok: boolean, errorCode?: string | null, error?: string | null) {
    return this.db.outboundMessageAttempt.create({
      data: { message_id: messageId, ok, error_code: errorCode ?? null, error: error ?? null },
    });
  }

  /** SMS already sent since `from` (the daily limit). */
  smsSentSince(organizationId: bigint, from: Date) {
    return this.db.outboundMessage.count({
      where: { organization_id: organizationId, channel: 'SMS', status: 'SENT', sent_at: { gte: from } },
    });
  }

  // ─── Dashboard ─────────────────────────────────────────────────────────────

  groupSince(organizationId: bigint, scope: DataScope, from: Date) {
    return this.db.outboundMessage.groupBy({
      by: ['status', 'channel', 'category'],
      where: { organization_id: organizationId, ...messageScope(scope), scheduled_at: { gte: from } },
      _count: { _all: true },
    });
  }

  /** Sent / failed rows of the last days, for the daily bars. */
  outcomesSince(organizationId: bigint, scope: DataScope, from: Date) {
    return this.db.outboundMessage.findMany({
      where: { organization_id: organizationId, ...messageScope(scope), status: { in: ['SENT', 'FAILED'] }, updated_at: { gte: from } },
      select: { status: true, sent_at: true, updated_at: true },
    });
  }

  upcoming(organizationId: bigint, scope: DataScope, take: number) {
    return this.db.outboundMessage.findMany({
      where: { organization_id: organizationId, ...messageScope(scope), status: 'SCHEDULED' },
      orderBy: [{ scheduled_at: 'asc' }, { id: 'asc' }],
      take,
      include: messageInclude,
    });
  }
}

export const messageRepository = new MessageRepository();
