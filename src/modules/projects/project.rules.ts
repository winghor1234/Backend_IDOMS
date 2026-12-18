import type { ProjectStatus } from '@/generated/prisma/client';

/**
 * Registration sections, in the design's order (`Biz` form): 1 basic · 2 location · 3 contact ·
 * 4 legal · 5 payment · 6 notify · 7 documents. 1–5 are required to save the registration.
 * Sections 5 and 6 live on the project's registration `ObligationSchedule` (`ScheduleSettings`).
 */
export const SECTION_KEYS = ['basic', 'location', 'contact', 'legal', 'payment', 'notify', 'documents'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export const REQUIRED_SECTIONS: readonly SectionKey[] = ['basic', 'location', 'contact', 'legal', 'payment'];

export interface SectionInput {
  company: { name: string; tin: string };
  project: {
    sector: string | null;
    province_id: bigint | null;
    district_id: bigint | null;
    village_id: bigint | null;
    village: string | null;
  };
  contact: { full_name: string; phone: string | null; email: string | null } | null;
  licenses: Array<{ type: string; issued_date: Date | null; expiry_date: Date | null }>;
  documentCount: number;
  schedule?: { amount: bigint; settings: ScheduleSettings } | null;
}

/** Sections 5 and 6, kept in `ObligationSchedule.calc_params` (frequency/amount are columns). */
export interface ScheduleSettings {
  pay_channel?: string;
  notify_days?: number;
  notify_channels?: string[];
  plan_months?: number;
  pay_method?: string;
  bank?: string | null;
}

/** The channel decides the method: bank transfer → online with a bank, TaxRIS → online, cash → cash. */
export function alignPayMethod(s: ScheduleSettings): ScheduleSettings {
  if (s.pay_channel === 'BANK_TRANSFER') return { ...s, pay_method: 'ONLINE' };
  if (s.pay_channel === 'TAXRIS') return { ...s, pay_method: 'ONLINE', bank: null };
  if (s.pay_channel === 'CASH') return { ...s, pay_method: 'CASH', bank: null };
  return s;
}

const hasLicense = (i: SectionInput, type: string) => i.licenses.some((l) => l.type === type);

export type Sections = Record<SectionKey, boolean>;

/** The design's required fields per section (`Biz` form `required`), on real data. */
export function sectionsOf(i: SectionInput): Sections {
  const p = i.project;
  return {
    basic: Boolean(i.company.name && i.company.tin && p.sector),
    location: Boolean(p.province_id && p.district_id && (p.village_id || p.village)),
    contact: Boolean(i.contact?.full_name && i.contact.phone && i.contact.email),
    legal:
      hasLicense(i, 'CA_MOU') &&
      hasLicense(i, 'ECC') &&
      i.licenses.some((l) => l.type === 'BUSINESS_LICENSE' && l.expiry_date),
    payment: Boolean(i.schedule && i.schedule.amount > 0n),
    notify: Boolean(i.schedule?.settings.notify_channels?.length),
    documents: i.documentCount > 0,
  };
}

export function missingRequired(s: Sections): SectionKey[] {
  return REQUIRED_SECTIONS.filter((k) => !s[k]);
}

/**
 * Project state machine (registration follows the approval workflow — user decision 2026-12-10):
 *   DRAFT / RETURNED ──submit──▶ PENDING_REVIEW ──last approval──▶ ACTIVE
 *                                       ├─ return ──▶ RETURNED (fix and resubmit)
 *                                       └─ reject ──▶ CLOSED
 * The profile is locked while it waits for a decision, so the approver judges what was sent.
 * After approval it stays editable (every change is audited); only CLOSED is frozen.
 */
export const EDITABLE: readonly ProjectStatus[] = ['DRAFT', 'RETURNED', 'ACTIVE', 'SUSPENDED'];
export const SUBMITTABLE: readonly ProjectStatus[] = ['DRAFT', 'RETURNED'];
export const DELETABLE: readonly ProjectStatus[] = ['DRAFT'];

/** "ປິດໃຊ້ງານ" ACTIVE → SUSPENDED (no new obligations; history stays) and back. */
export const canSuspend = (s: ProjectStatus): boolean => s === 'ACTIVE';
export const canReactivate = (s: ProjectStatus): boolean => s === 'SUSPENDED';

export const isEditable = (s: ProjectStatus): boolean => EDITABLE.includes(s);

/** ການປະຕິບັດຕາມ: this year's latest audit verdict, WAIT = not assessed yet. */
export const COMPLIANCE = ['OK', 'PARTIAL', 'NON', 'WAIT'] as const;
export type Compliance = (typeof COMPLIANCE)[number];

/** Which project ids a compliance filter keeps, from the verdicts keyed by project id. */
export function complianceIds(
  verdicts: ReadonlyMap<string, { verdict: string | null }>,
  want: Compliance,
): { idIn?: bigint[]; idNotIn?: bigint[] } {
  const assessed = [...verdicts.entries()].filter(([, v]) => v.verdict);
  if (want === 'WAIT') return { idNotIn: assessed.map(([id]) => BigInt(id)) };
  return { idIn: assessed.filter(([, v]) => v.verdict === want).map(([id]) => BigInt(id)) };
}
