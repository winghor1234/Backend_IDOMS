import type { ProjectStatus } from '@/generated/prisma/client';

/**
 * Registration sections (BU-3). 1–4 are required to submit; 5–7 are optional at registration.
 * Section 5 (obligation & reminders) and 7 (price & payment) live on the project's
 * registration `ObligationSchedule` (see `ScheduleSettings`).
 */
export const SECTION_KEYS = ['basic', 'location', 'contact', 'legal', 'obligation', 'documents', 'price'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export const REQUIRED_SECTIONS: readonly SectionKey[] = ['basic', 'location', 'contact', 'legal'];

export interface SectionInput {
  company: { name: string; tin: string };
  project: { sector: string | null; province_id: bigint | null; district_id: bigint | null };
  contact: { full_name: string; phone: string | null } | null;
  licenses: Array<{ type: string; issued_date: Date | null; expiry_date: Date | null }>;
  documentCount: number;
  schedule?: { amount: bigint; settings: ScheduleSettings } | null;
}

/** Sections 5 and 7, kept in `ObligationSchedule.calc_params` (frequency/amount are columns). */
export interface ScheduleSettings {
  pay_channel?: string;
  notify_days?: number;
  notify_channels?: string[];
  plan_months?: number;
  pay_method?: string;
  bank?: string | null;
}

/** Section 5 decides section 7: a bank transfer is paid online, cash in cash (no bank). */
export function alignPayMethod(s: ScheduleSettings): ScheduleSettings {
  if (s.pay_channel === 'BANK_TRANSFER') return { ...s, pay_method: 'ONLINE' };
  if (s.pay_channel === 'CASH') return { ...s, pay_method: 'CASH', bank: null };
  return s;
}

export type Sections = Record<SectionKey, boolean>;

/** The prototype's `RSEC` completeness rules, on real data. */
export function sectionsOf(i: SectionInput): Sections {
  return {
    basic: Boolean(i.company.name && i.company.tin && i.project.sector),
    location: Boolean(i.project.province_id && i.project.district_id),
    contact: Boolean(i.contact?.full_name && i.contact.phone),
    legal: i.licenses.some((l) => l.type === 'BUSINESS_LICENSE' && l.issued_date && l.expiry_date),
    obligation: Boolean(i.schedule?.settings.notify_channels?.length),
    documents: i.documentCount > 0,
    price: Boolean(i.schedule && i.schedule.amount > 0n && i.schedule.settings.plan_months),
  };
}

export function missingRequired(s: Sections): SectionKey[] {
  return REQUIRED_SECTIONS.filter((k) => !s[k]);
}

/**
 * Project state machine (ANALYSIS §7.2, adapted to the schema):
 *   DRAFT ──submit──▶ ACTIVE  (registration needs no approval)
 * PENDING_REVIEW / RETURNED only exist on rows from before that; submitting them activates too.
 */
// The profile stays editable after submission (and after approval) — a finished section can
// always be corrected; every change is audited. Only a CLOSED project is frozen.
export const EDITABLE: readonly ProjectStatus[] = ['DRAFT', 'PENDING_REVIEW', 'RETURNED', 'ACTIVE', 'SUSPENDED'];
export const SUBMITTABLE: readonly ProjectStatus[] = ['DRAFT', 'PENDING_REVIEW', 'RETURNED'];
export const DELETABLE: readonly ProjectStatus[] = ['DRAFT'];

export const isEditable = (s: ProjectStatus): boolean => EDITABLE.includes(s);
