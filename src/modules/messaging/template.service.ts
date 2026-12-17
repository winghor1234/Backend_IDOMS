import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { ConflictError, NotFoundError } from '@/common/errors';
import { todayUtc } from '@/common/utils/date-only';
import { type ChannelService, channelService } from '@/modules/messaging/channel.service';
import { fillTemplate, sampleValues, templateChannels } from '@/modules/messaging/messaging.rules';
import type { TemplateInput, TestTemplateInput } from '@/modules/messaging/messaging.schema';
import type { TemplateView } from '@/modules/messaging/messaging.types';
import { type TemplateRepository, templateRepository } from '@/modules/messaging/template.repository';

type TemplateRow = NonNullable<Awaited<ReturnType<TemplateRepository['findTemplate']>>>;

const toView = (t: TemplateRow): TemplateView => ({
  id: t.id,
  code: t.code,
  name: t.name,
  category: t.category,
  subject: t.subject,
  body: t.body,
  channels: templateChannels(t.subject),
  is_active: t.is_active,
  rules: t._count.rules,
  updated_at: t.updated_at.toISOString(),
});

const audit = (action: AuditAction, t: { id: bigint; name: string }, before?: Record<string, unknown>, after?: Record<string, unknown>) =>
  recordAudit({ action, entityType: AUDIT_ENTITY.MESSAGE_TEMPLATE, entityId: t.id, entityLabel: t.name, before, after });

/** ແມ່ແບບຂໍ້ຄວາມ: reused by the reminder rules and by manual sends. */
export class TemplateService {
  constructor(
    private readonly repo: TemplateRepository = templateRepository,
    private readonly channels: Pick<ChannelService, 'testToMe'> = channelService,
  ) {}

  async list(organizationId: bigint): Promise<TemplateView[]> {
    return (await this.repo.templates(organizationId)).map(toView);
  }

  async get(organizationId: bigint, id: bigint): Promise<TemplateView> {
    return toView(await this.mustFind(organizationId, id));
  }

  async create(organizationId: bigint, userId: bigint, input: TemplateInput): Promise<TemplateView> {
    const t = await this.repo.createTemplate({ ...this.data(input), organization_id: organizationId, created_by: userId, updated_by: userId });
    audit(AuditAction.CREATE, t, undefined, input);
    return this.get(organizationId, t.id);
  }

  async update(organizationId: bigint, userId: bigint, id: bigint, input: TemplateInput): Promise<TemplateView> {
    const before = await this.mustFind(organizationId, id);
    await this.repo.updateTemplate(id, { ...this.data(input), updated_by: userId });
    audit(AuditAction.UPDATE, before, { name: before.name, subject: before.subject, body: before.body, is_active: before.is_active }, input);
    return this.get(organizationId, id);
  }

  /** "ສຳເນົາ": a new, unused template with the same wording. */
  async copy(organizationId: bigint, userId: bigint, id: bigint): Promise<TemplateView> {
    const t = await this.mustFind(organizationId, id);
    return this.create(organizationId, userId, {
      name: `${t.name} (ສຳເນົາ)`.slice(0, 120),
      category: t.category,
      subject: t.subject ?? '',
      body: t.body,
      is_active: t.is_active,
    });
  }

  /** A template a rule uses cannot be deleted ("ລຶບບໍ່ໄດ້ ເພາະກຳນົດການກຳລັງໃຊ້"). */
  async remove(organizationId: bigint, userId: bigint, id: bigint): Promise<void> {
    const t = await this.mustFind(organizationId, id);
    if (t._count.rules > 0) throw new ConflictError('A reminder rule uses this template');
    await this.repo.updateTemplate(id, { deleted_at: new Date(), updated_by: userId });
    audit(AuditAction.DELETE, t);
  }

  /** "ສົ່ງທົດສອບຫາຂ້ອຍ": the wording filled with the sample business, to my own email / phone. */
  test(organizationId: bigint, userId: bigint, input: TestTemplateInput): Promise<{ to: string }> {
    const values = sampleValues(todayUtc());
    return this.channels.testToMe(organizationId, userId, input, fillTemplate(input.body, values), fillTemplate(input.subject, values));
  }

  private data(input: TemplateInput) {
    return { name: input.name, category: input.category, subject: input.subject || null, body: input.body, is_active: input.is_active };
  }

  private async mustFind(organizationId: bigint, id: bigint): Promise<TemplateRow> {
    const t = await this.repo.findTemplate(organizationId, id);
    if (!t) throw new NotFoundError('Template not found');
    return t;
  }
}

export const templateService = new TemplateService();
