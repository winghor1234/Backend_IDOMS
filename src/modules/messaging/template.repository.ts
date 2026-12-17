import type { Prisma, ReminderEvent } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

const ruleInclude = { template: { select: { id: true, name: true, is_active: true } } } satisfies Prisma.ReminderRuleInclude;
export type RuleRow = Prisma.ReminderRuleGetPayload<{ include: typeof ruleInclude }>;

/** Message templates (ແມ່ແບບ) and the reminder rules (ກຳນົດການ) that use them. */
export class TemplateRepository extends BaseRepository {
  templates(organizationId: bigint) {
    return this.db.messageTemplate.findMany({
      where: { organization_id: organizationId, deleted_at: null },
      include: { _count: { select: { rules: true } } },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
  }

  findTemplate(organizationId: bigint, id: bigint) {
    return this.db.messageTemplate.findFirst({
      where: { id, organization_id: organizationId, deleted_at: null },
      include: { _count: { select: { rules: true } } },
    });
  }

  createTemplate(data: Prisma.MessageTemplateUncheckedCreateInput) {
    return this.db.messageTemplate.create({ data });
  }

  updateTemplate(id: bigint, data: Prisma.MessageTemplateUncheckedUpdateInput) {
    return this.db.messageTemplate.update({ where: { id }, data });
  }

  rules(organizationId: bigint) {
    return this.db.reminderRule.findMany({
      where: { organization_id: organizationId },
      include: ruleInclude,
      orderBy: [{ event: 'asc' }, { offset_days: 'desc' }],
    });
  }

  findRule(organizationId: bigint, id: bigint) {
    return this.db.reminderRule.findFirst({ where: { id, organization_id: organizationId }, include: ruleInclude });
  }

  findRuleAt(organizationId: bigint, event: ReminderEvent, offsetDays: number) {
    return this.db.reminderRule.findFirst({ where: { organization_id: organizationId, event, offset_days: offsetDays } });
  }

  createRule(data: Prisma.ReminderRuleUncheckedCreateInput) {
    return this.db.reminderRule.create({ data, include: ruleInclude });
  }

  updateRule(id: bigint, data: Prisma.ReminderRuleUncheckedUpdateInput) {
    return this.db.reminderRule.update({ where: { id }, data, include: ruleInclude });
  }

  deleteRule(id: bigint) {
    return this.db.reminderRule.delete({ where: { id } });
  }

  /** Every active rule whose template is usable, for the daily run. */
  activeRules(event: ReminderEvent) {
    return this.db.reminderRule.findMany({
      where: { event, is_active: true, template: { is_active: true, deleted_at: null } },
      select: {
        id: true,
        organization_id: true,
        offset_days: true,
        channels: true,
        template: { select: { id: true, category: true, subject: true, body: true } },
      },
    });
  }
}

export type ActiveRule = Awaited<ReturnType<TemplateRepository['activeRules']>>[number];

export const templateRepository = new TemplateRepository();
