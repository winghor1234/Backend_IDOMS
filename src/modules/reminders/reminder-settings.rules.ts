import type { MessageChannel } from '@/generated/prisma/client';

/* ຕັ້ງຄ່າການເຕືອນກຳນົດຊຳລະ (design `Per` reminders) — pure rules and the built-in wording. */

/** The reminder points the screen offers: + days before the due date, − days after it. */
export const RULE_OFFSETS = [30, 15, 7, -1, -7] as const;
export type RuleOffset = (typeof RULE_OFFSETS)[number];

export const TEMPLATE_CODES = ['BEFORE_DUE', 'NEAR_DUE', 'OVERDUE', 'SECOND_NOTICE'] as const;
export type TemplateCode = (typeof TEMPLATE_CODES)[number];

export const RULE_CHANNELS = ['SMS', 'EMAIL'] as const satisfies readonly MessageChannel[];

export interface RuleSetting {
  offset_days: RuleOffset;
  is_active: boolean;
  channels: MessageChannel[];
  template_code: TemplateCode;
}

/** Until an administrator saves their own: the design's defaults. */
export const DEFAULT_RULES: readonly RuleSetting[] = [
  { offset_days: 30, is_active: true, channels: ['EMAIL'], template_code: 'BEFORE_DUE' },
  { offset_days: 15, is_active: true, channels: ['SMS', 'EMAIL'], template_code: 'BEFORE_DUE' },
  { offset_days: 7, is_active: true, channels: ['SMS', 'EMAIL'], template_code: 'NEAR_DUE' },
  { offset_days: -1, is_active: true, channels: ['SMS', 'EMAIL'], template_code: 'OVERDUE' },
  { offset_days: -7, is_active: false, channels: ['SMS'], template_code: 'SECOND_NOTICE' },
];

/** Why a set of rules cannot be saved (empty = fine). */
export function rulesProblems(rules: readonly RuleSetting[]): string[] {
  const problems: string[] = [];
  const offsets = rules.map((r) => r.offset_days);
  if (new Set(offsets).size !== offsets.length) problems.push('Each reminder point may appear once');
  for (const r of rules) {
    if (r.is_active && !r.channels.length) problems.push(`Pick at least one channel for ${r.offset_days} days`);
  }
  return problems;
}

/** Every point, saved or default, in the screen's order. */
export function withDefaults(saved: readonly RuleSetting[]): RuleSetting[] {
  return RULE_OFFSETS.map((o) => saved.find((r) => r.offset_days === o) ?? DEFAULT_RULES.find((r) => r.offset_days === o)!);
}

interface Template {
  name: string;
  /** The short line (SMS, in-app); the email wraps it with a greeting and sign-off. */
  short: string;
  subject: string;
}

/** Placeholders: {company} {code} {type} {amount} {due} {when}. The Ntf round moves these to `MessageTemplate`. */
export const TEMPLATES: Record<TemplateCode, Template> = {
  BEFORE_DUE: {
    name: 'ເຕືອນກ່ອນຄົບກຳນົດ',
    short: 'ຮຽນ {company}: ພັນທະ {code} ຍອດ {amount} ຈະຄົບກຳນົດ {due} ({when}).',
    subject: 'ແຈ້ງເຕືອນພັນທະ {code} — ຄົບກຳນົດ {due}',
  },
  NEAR_DUE: {
    name: 'ເຕືອນໃກ້ຄົບກຳນົດ',
    short: 'ໃກ້ຄົບກຳນົດ! {company}: ພັນທະ {code} ຍອດ {amount} ກະລຸນາຊຳລະພາຍໃນ {due}.',
    subject: 'ໃກ້ຄົບກຳນົດ: ພັນທະ {code} — {due}',
  },
  OVERDUE: {
    name: 'ແຈ້ງເກີນກຳນົດ',
    short: '{company}: ພັນທະ {code} ເກີນກຳນົດແລ້ວ ({when}). ຍອດຄ້າງ {amount} ກະລຸນາຊຳລະໂດຍໄວ.',
    subject: 'ເກີນກຳນົດ: ພັນທະ {code}',
  },
  SECOND_NOTICE: {
    name: 'ທວງຄັ້ງທີ 2',
    short: 'ທວງຄັ້ງທີ 2: {company} ພັນທະ {code} ຍັງບໍ່ຊຳລະ ({when}). ຍອດຄ້າງ {amount}.',
    subject: 'ທວງຄັ້ງທີ 2: ພັນທະ {code}',
  },
};
