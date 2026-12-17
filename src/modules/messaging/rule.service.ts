import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, ConflictError, NotFoundError } from '@/common/errors';
import { directionOf, offsetOf } from '@/modules/messaging/messaging.rules';
import type { RuleInput } from '@/modules/messaging/messaging.schema';
import type { RuleView } from '@/modules/messaging/messaging.types';
import { type ReminderGenerator, reminderGenerator, type RuleRunResult } from '@/modules/messaging/reminder.generator';
import { type ReminderRepository, reminderRepository } from '@/modules/messaging/reminder.repository';
import { type RuleRow, type TemplateRepository, templateRepository } from '@/modules/messaging/template.repository';

const toView = (r: RuleRow): RuleView => ({
  id: r.id,
  event: r.event,
  offset_days: r.offset_days,
  days: Math.abs(r.offset_days),
  direction: directionOf(r.offset_days),
  channels: r.channels,
  template: r.template,
  is_active: r.is_active,
});

const label = (r: { event: string; offset_days: number }) => `${r.event} ${r.offset_days}`;
const audit = (action: AuditAction, r: { id: bigint; event: string; offset_days: number }, before?: Record<string, unknown>, after?: Record<string, unknown>) =>
  recordAudit({ action, entityType: AUDIT_ENTITY.REMINDER_RULE, entityId: r.id, entityLabel: label(r), before, after });

/** ກຳນົດການເຕືອນ: the automatic reminders (run every day from 08:00). */
export class RuleService {
  constructor(
    private readonly repo: TemplateRepository = templateRepository,
    private readonly reminders: Pick<ReminderRepository, 'findObligation'> = reminderRepository,
    private readonly generator: Pick<ReminderGenerator, 'run'> = reminderGenerator,
  ) {}

  async list(organizationId: bigint): Promise<RuleView[]> {
    return (await this.repo.rules(organizationId)).map(toView);
  }

  async create(organizationId: bigint, userId: bigint, input: RuleInput): Promise<RuleView> {
    const data = await this.data(organizationId, input);
    const r = await this.repo.createRule({ ...data, organization_id: organizationId, created_by: userId, updated_by: userId });
    audit(AuditAction.CREATE, r, undefined, input);
    return toView(r);
  }

  async update(organizationId: bigint, userId: bigint, id: bigint, input: RuleInput): Promise<RuleView> {
    const before = await this.mustFind(organizationId, id);
    const data = await this.data(organizationId, input, id);
    const r = await this.repo.updateRule(id, { ...data, updated_by: userId });
    audit(AuditAction.UPDATE, r, { ...toView(before) }, input);
    return toView(r);
  }

  /** "ເປີດ / ປິດ" on the list. */
  async setActive(organizationId: bigint, userId: bigint, id: bigint, isActive: boolean): Promise<RuleView> {
    const before = await this.mustFind(organizationId, id);
    const r = await this.repo.updateRule(id, { is_active: isActive, updated_by: userId });
    audit(AuditAction.UPDATE, r, { is_active: before.is_active }, { is_active: isActive });
    return toView(r);
  }

  async remove(organizationId: bigint, id: bigint): Promise<void> {
    const r = await this.mustFind(organizationId, id);
    await this.repo.deleteRule(id);
    audit(AuditAction.DELETE, r, { ...toView(r) });
  }

  /** "ກວດດຽວນີ້" for one obligation (same rules — nothing is queued twice). */
  async runFor(organizationId: bigint, obligationId: bigint): Promise<RuleRunResult> {
    if (!(await this.reminders.findObligation(organizationId, obligationId))) throw new NotFoundError('Obligation not found');
    return this.generator.run({ obligationId });
  }

  /** One rule per event and point; the template must be a live one of this org. */
  private async data(organizationId: bigint, input: RuleInput, id?: bigint) {
    const offset_days = offsetOf(input.days, input.direction);
    const clash = await this.repo.findRuleAt(organizationId, input.event, offset_days);
    if (clash && clash.id !== id) throw new ConflictError('A rule for this event and day already exists');
    if (!(await this.repo.findTemplate(organizationId, input.template_id))) throw new BadRequestError('Template not found');
    return { event: input.event, offset_days, channels: input.channels, template_id: input.template_id, is_active: input.is_active };
  }

  private async mustFind(organizationId: bigint, id: bigint): Promise<RuleRow> {
    const r = await this.repo.findRule(organizationId, id);
    if (!r) throw new NotFoundError('Rule not found');
    return r;
  }
}

export const ruleService = new RuleService();
