import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError } from '@/common/errors';
import { todayUtc } from '@/common/utils/date-only';
import { type ReminderRepository, reminderRepository } from '@/modules/reminders/reminder.repository';
import { buildMessage } from '@/modules/reminders/reminder.rules';
import {
  RULE_OFFSETS,
  type RuleSetting,
  rulesProblems,
  TEMPLATE_CODES,
  TEMPLATES,
  type TemplateCode,
  withDefaults,
} from '@/modules/reminders/reminder-settings.rules';

/** What the preview card fills the wording with. */
const SAMPLE = { code: 'OB-2612-0001', company: 'ບໍລິສັດ ຕົວຢ່າງ ຈຳກັດ', type: 'ຄ່າທຳນຽມສິ່ງແວດລ້ອມ', balance: 48_500_000n };

export interface ReminderSettingsView {
  rules: RuleSetting[];
  /** False = nothing saved yet: the defaults are in use. */
  saved: boolean;
  templates: { code: TemplateCode; name: string }[];
  /** Each wording at each point, filled with a sample obligation ("ຕົວຢ່າງ"). */
  previews: Record<TemplateCode, Record<string, { short: string; subject: string }>>;
}

const isTemplate = (c: string): c is TemplateCode => (TEMPLATE_CODES as readonly string[]).includes(c);

/** ຕັ້ງຄ່າການເຕືອນກຳນົດຊຳລະ: the department's reminder points (read by the scheduler). */
export class ReminderSettingsService {
  constructor(private readonly repo: ReminderRepository = reminderRepository) {}

  /** The points the scheduler uses: saved ones, the defaults for the rest. */
  async rulesFor(organizationId: bigint): Promise<RuleSetting[]> {
    const rows = await this.repo.rulesOf(organizationId);
    const saved = rows.flatMap((r): RuleSetting[] =>
      (RULE_OFFSETS as readonly number[]).includes(r.offset_days) && isTemplate(r.template_code)
        ? [{ ...r, offset_days: r.offset_days as RuleSetting['offset_days'], template_code: r.template_code }]
        : [],
    );
    return withDefaults(saved);
  }

  async get(organizationId: bigint): Promise<ReminderSettingsView> {
    const [rules, rows] = await Promise.all([this.rulesFor(organizationId), this.repo.rulesOf(organizationId)]);
    return {
      rules,
      saved: rows.length > 0,
      templates: TEMPLATE_CODES.map((code) => ({ code, name: TEMPLATES[code].name })),
      previews: previews(),
    };
  }

  async save(organizationId: bigint, userId: bigint, rules: RuleSetting[]): Promise<ReminderSettingsView> {
    const problems = rulesProblems(rules);
    if (problems.length) throw new BadRequestError(problems.join('; '));
    const before = await this.rulesFor(organizationId);
    await this.repo.saveRules(organizationId, userId, withDefaults(rules));
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.SETTING,
      entityId: organizationId,
      entityLabel: 'reminder rules',
      before: { rules: before },
      after: { rules },
    });
    return this.get(organizationId);
  }
}

function previews(): ReminderSettingsView['previews'] {
  const today = todayUtc();
  const at = (offset: number) => new Date(today.getTime() + offset * 86_400_000);
  return Object.fromEntries(
    TEMPLATE_CODES.map((code) => [
      code,
      Object.fromEntries(
        RULE_OFFSETS.map((offset) => {
          const m = buildMessage({ ...SAMPLE, due: at(offset), daysToDue: offset }, code);
          return [String(offset), { short: m.short, subject: m.subject }];
        }),
      ),
    ]),
  ) as ReminderSettingsView['previews'];
}

export const reminderSettingsService = new ReminderSettingsService();
