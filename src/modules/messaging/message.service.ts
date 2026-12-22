import type { MessageChannel, Prisma } from '@/generated/prisma/client';
import { ALL_BRANCHES, type DataScope } from '@/common/access/data-scope';
import { messageScope } from '@/common/access/scope-where';
import { BadRequestError, ConflictError, NotFoundError } from '@/common/errors';
import { actorNames, type ActorLookup } from '@/common/people/actor-name.repository';
import { paginate } from '@/common/utils/pagination';
import { todayUtc } from '@/common/utils/date-only';
import { withTransaction } from '@/infra/prisma';
import { type ChannelService, channelService } from '@/modules/messaging/channel.service';
import { buildMessage, type MessageDraft } from '@/modules/messaging/message.factory';
import { type MessageDispatcher, messageDispatcher } from '@/modules/messaging/message.dispatcher';
import { type MessageRepository, type MessageRow, messageRepository } from '@/modules/messaging/message.repository';
import {
  addressProblem,
  channelOfAddress,
  dateRange,
  laoInstant,
  MESSAGE_TABS,
  TAB_STATUSES,
} from '@/modules/messaging/messaging.rules';
import type {
  CreateMessageInput,
  EditMessageInput,
  FixRecipientInput,
  ListMessagesQuery,
  MessageFilters,
} from '@/modules/messaging/messaging.schema';
import type { MessageDetail, MessageList, MessageView } from '@/modules/messaging/messaging.types';
import { type RecipientService, recipientService } from '@/modules/messaging/recipient.service';
import { type RecipientRepository, recipientRepository } from '@/modules/messaging/recipient.repository';
import { daysUntil } from '@/modules/messaging/reminder.rules';

const has = (q: string) => ({ contains: q, mode: 'insensitive' as const });

/** The history filters except the tab (the tab counts use this). */
export function filterWhere(
  organizationId: bigint,
  scope: DataScope,
  f: Omit<MessageFilters, 'tab'>,
  now: Date,
): Prisma.OutboundMessageWhereInput {
  const range = f.date ? dateRange(f.date, now) : null;
  return {
    organization_id: organizationId,
    ...messageScope(scope),
    ...(f.category ? { category: f.category } : {}),
    ...(f.channel ? { channel: f.channel } : {}),
    ...(f.obligation_id ? { obligation_id: f.obligation_id } : {}),
    ...(range ? { scheduled_at: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lt: range.to } : {}) } } : {}),
    ...(f.q
      ? {
          OR: [
            { code: has(f.q) },
            { subject: has(f.q) },
            { body: has(f.q) },
            { recipient_name: has(f.q) },
            { address: has(f.q) },
            { ref: has(f.q) },
          ],
        }
      : {}),
  };
}

export const tabWhere = (tab: MessageFilters['tab']): Prisma.OutboundMessageWhereInput =>
  tab === 'all' ? {} : { status: { in: [...TAB_STATUSES[tab]] } };

export function toView(m: MessageRow, who: ActorLookup): MessageView {
  return {
    id: m.id,
    code: m.code,
    category: m.category,
    channel: m.channel,
    source: m.source,
    status: m.status,
    company_id: m.company_id,
    obligation_id: m.obligation_id,
    recipient_name: m.recipient_name,
    contact_name: m.contact_name,
    address: m.address,
    subject: m.subject,
    body: m.body,
    ref: m.ref,
    template: m.template,
    rule: m.rule,
    scheduled_at: m.scheduled_at.toISOString(),
    sent_at: m.sent_at?.toISOString() ?? null,
    attempts: m.attempts,
    error_code: m.error_code,
    error: m.error,
    created_by: who(m.created_by),
    created_at: m.created_at.toISOString(),
  };
}

/** `send_at` (Lao date + time) → the instant; null = now. Rejects a time already past. */
function sendTimeOf(sendAt: { date: string; time: string } | null, now: Date): Date | null {
  if (!sendAt) return null;
  const at = laoInstant(sendAt.date, sendAt.time);
  if (at.getTime() < now.getTime() - 60_000) throw new BadRequestError('The send time is in the past');
  return at;
}

/** ການແຈ້ງເຕືອນ: the send log — history, detail, manual sends, edit / cancel / retry. */
export class MessageService {
  constructor(
    private readonly repo: MessageRepository = messageRepository,
    private readonly recipients: Pick<RecipientService, 'resolve'> = recipientService,
    private readonly people: Pick<RecipientRepository, 'saveAddress'> = recipientRepository,
    private readonly channels: Pick<ChannelService, 'enabledChannels'> = channelService,
    private readonly dispatcher: Pick<MessageDispatcher, 'kick'> = messageDispatcher,
  ) {}

  async list(organizationId: bigint, scope: DataScope, query: ListMessagesQuery, now: Date = new Date()): Promise<MessageList> {
    const base = filterWhere(organizationId, scope, query, now);
    const [[rows, total], byStatus] = await Promise.all([
      this.repo.list({ ...base, ...tabWhere(query.tab) }, query),
      this.repo.countByStatus(base),
    ]);
    const who = await actorNames.lookup(rows.map((r) => r.created_by));
    const count = (statuses: readonly string[]) =>
      statuses.reduce((n, s) => n + (byStatus[s as keyof typeof byStatus] ?? 0), 0);
    const counts = {
      all: Object.values(byStatus).reduce((a, b) => a + (b ?? 0), 0),
      ...Object.fromEntries(MESSAGE_TABS.map((t) => [t, count(TAB_STATUSES[t])])),
    } as MessageList['counts'];
    return { ...paginate(rows.map((r) => toView(r, who)), total, query), counts };
  }

  async get(organizationId: bigint, id: bigint): Promise<MessageDetail> {
    const m = await this.repo.find(organizationId, id);
    if (!m) throw new NotFoundError('Notification not found');
    const who = await actorNames.lookup([m.created_by]);
    return {
      ...toView(m, who),
      attempts_log: m.attempt_rows.map((a) => ({
        id: a.id,
        ok: a.ok,
        error_code: a.error_code,
        error: a.error,
        created_at: a.created_at.toISOString(),
      })),
    };
  }

  /** "ສ້າງການແຈ້ງເຕືອນ": one message per recipient and channel, now or at the set time. */
  /** `scope` = the sender's branch data scope (a module sending about a record it already checked passes ALL_BRANCHES). */
  async create(
    organizationId: bigint,
    userId: bigint,
    scope: DataScope,
    input: CreateMessageInput,
    now: Date = new Date(),
  ): Promise<{ created: number; scheduled_at: string | null }> {
    const at = sendTimeOf(input.send_at, now);
    await this.assertChannelsOn(organizationId, input.channels);
    const targets = await this.recipients.resolve(organizationId, scope, input.audience, input.company_ids);
    if (!targets.length) throw new BadRequestError('No recipients match this audience');
    const today = todayUtc(now);
    const drafts: MessageDraft[] = targets.flatMap((t) =>
      input.channels.map((channel) => ({
        organization_id: organizationId,
        category: input.category,
        channel,
        source: 'MANUAL' as const,
        company: t.company,
        subject: input.subject,
        body: input.body,
        facts: t.obligation
          ? { ref: t.obligation.code, amount: t.obligation.balance, due: t.obligation.due_date, daysToDue: daysUntil(t.obligation.due_date, today) }
          : {},
        scheduled_at: at,
        obligation_id: t.obligation?.id ?? null,
        template_id: input.template_id,
        created_by: userId,
      })),
    );
    await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      const codes = await repo.codes(organizationId, drafts.length, now);
      await repo.createMany(drafts.map((d, i) => buildMessage(d, codes[i]!, now)));
    });
    if (!at) this.dispatcher.kick();
    return { created: drafts.length, scheduled_at: at?.toISOString() ?? null };
  }

  /** Edit a scheduled message (wording / time). "ສົ່ງທັນທີ" queues it now. */
  async edit(organizationId: bigint, userId: bigint, id: bigint, input: EditMessageInput, now: Date = new Date()): Promise<MessageDetail> {
    const m = await this.mustFind(organizationId, id);
    if (m.channel === 'EMAIL' && !input.subject) throw new BadRequestError('An email subject is required');
    const at = sendTimeOf(input.send_at, now);
    const moved = await this.repo.moveIf(m.id, ['SCHEDULED'], {
      subject: m.channel === 'EMAIL' ? input.subject : null,
      body: input.body,
      status: at ? 'SCHEDULED' : 'QUEUED',
      scheduled_at: at ?? now,
      next_attempt_at: at ? null : now,
      updated_by: userId,
    });
    if (!moved) throw new ConflictError('Only a scheduled notification can be edited');
    if (!at) this.dispatcher.kick();
    return this.get(organizationId, id);
  }

  /** "ຍົກເລີກການສົ່ງ" — kept in the history as cancelled. */
  async cancel(organizationId: bigint, userId: bigint, id: bigint): Promise<MessageDetail> {
    await this.mustFind(organizationId, id);
    if (!(await this.repo.moveIf(id, ['SCHEDULED'], { status: 'CANCELLED', next_attempt_at: null, updated_by: userId }))) {
      throw new ConflictError('Only a scheduled notification can be cancelled');
    }
    return this.get(organizationId, id);
  }

  /** "ສົ່ງໃໝ່" (one or many failed messages): back to the queue with three fresh tries. */
  async retry(organizationId: bigint, userId: bigint, scope: DataScope, ids: bigint[]): Promise<{ queued: number }> {
    const rows = await this.repo.findMany(organizationId, scope, ids);
    let queued = 0;
    for (const m of rows) {
      if (addressProblem(m.channel, m.address)) continue; // needs "ແກ້ຜູ້ຮັບ" first
      const ok = await this.repo.moveIf(m.id, ['FAILED'], {
        status: 'QUEUED',
        next_attempt_at: new Date(),
        retry_base: m.attempts,
        error_code: null,
        error: null,
        updated_by: userId,
      });
      if (ok) queued++;
    }
    if (queued) this.dispatcher.kick();
    return { queued };
  }

  /** "ແກ້ຂໍ້ມູນຜູ້ຮັບ": a new phone / email, optionally saved to the business, then send again. */
  async fixRecipient(organizationId: bigint, userId: bigint, id: bigint, input: FixRecipientInput): Promise<MessageDetail> {
    const m = await this.mustFind(organizationId, id);
    if (m.status !== 'FAILED') throw new ConflictError('Only a failed notification can be fixed');
    if (channelOfAddress(input.address) !== m.channel) {
      throw new BadRequestError(m.channel === 'SMS' ? 'Enter a valid phone number' : 'Enter a valid email address');
    }
    await this.repo.moveIf(m.id, ['FAILED'], { address: input.address.trim(), updated_by: userId });
    if (input.save_to_company && m.company_id) {
      await this.people.saveAddress(organizationId, m.company_id, m.channel === 'SMS' ? 'phone' : 'email', input.address.trim());
    }
    await this.retry(organizationId, userId, ALL_BRANCHES, [m.id]); // the route guard already checked the branch
    return this.get(organizationId, id);
  }

  private async mustFind(organizationId: bigint, id: bigint) {
    const m = await this.repo.find(organizationId, id);
    if (!m) throw new NotFoundError('Notification not found');
    return m;
  }

  private async assertChannelsOn(organizationId: bigint, wanted: MessageChannel[]): Promise<void> {
    const on = await this.channels.enabledChannels(organizationId);
    const off = wanted.filter((c) => !on.includes(c));
    if (off.length) throw new BadRequestError(`${off.join(', ')} is switched off in the channel settings`);
  }
}

export const messageService = new MessageService();
