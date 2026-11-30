import type { ProjectStatus } from '@/generated/prisma/client';

/**
 * Registration sections (BU-3). 1–4 are required to submit; 5–7 are optional at registration.
 * Section 5 (obligation & reminders) and 7 (price & payment) are filled by the obligations
 * module — they report `false` until that exists.
 */
export const SECTION_KEYS = ['basic', 'location', 'contact', 'legal', 'obligation', 'documents', 'price'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export const REQUIRED_SECTIONS: readonly SectionKey[] = ['basic', 'location', 'contact', 'legal'];

export interface SectionInput {
  company: { name: string; tin: string };
  project: { sector: string | null; province: string | null; district: string | null };
  contact: { full_name: string; phone: string | null } | null;
  licenses: Array<{ type: string; issued_date: Date | null; expiry_date: Date | null }>;
  documentCount: number;
}

export type Sections = Record<SectionKey, boolean>;

/** The prototype's `RSEC` completeness rules, on real data. */
export function sectionsOf(i: SectionInput): Sections {
  return {
    basic: Boolean(i.company.name && i.company.tin && i.project.sector),
    location: Boolean(i.project.province && i.project.district),
    contact: Boolean(i.contact?.full_name && i.contact.phone),
    legal: i.licenses.some((l) => l.type === 'BUSINESS_LICENSE' && l.issued_date && l.expiry_date),
    obligation: false,
    documents: i.documentCount > 0,
    price: false,
  };
}

export function missingRequired(s: Sections): SectionKey[] {
  return REQUIRED_SECTIONS.filter((k) => !s[k]);
}

/**
 * Project state machine (ANALYSIS §7.2, adapted to the schema):
 *   DRAFT ──submit──▶ PENDING_REVIEW ──approve (last step)──▶ ACTIVE
 *                          └──return──▶ RETURNED ──submit──▶ PENDING_REVIEW
 */
export const EDITABLE: readonly ProjectStatus[] = ['DRAFT', 'RETURNED'];
export const SUBMITTABLE: readonly ProjectStatus[] = ['DRAFT', 'RETURNED'];
export const DELETABLE: readonly ProjectStatus[] = ['DRAFT'];

export const isEditable = (s: ProjectStatus): boolean => EDITABLE.includes(s);
