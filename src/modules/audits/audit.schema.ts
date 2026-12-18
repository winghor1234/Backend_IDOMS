import { z } from 'zod';
import { Sector } from '@/generated/prisma/client';
import { paginationQuery } from '@/common/utils/pagination';
import { zId } from '@/common/validation/id-schema';
import { AUDIT_CATEGORIES, AUDIT_MARKS, AUDIT_TABS, AUDIT_TYPES, WEIGHT_MAX, WEIGHT_MIN } from '@/modules/audits/audit.rules';

const date = z.iso.date();
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((v) => v || null);
const year = z.coerce.number().int().min(2000).max(2100);

export const auditIdParam = z.object({ id: zId() });
export const findingParam = z.object({ id: zId(), findingId: zId() });
export const criterionParam = z.object({ id: zId() });

const filters = z.object({
  tab: z.enum(AUDIT_TABS).optional(),
  q: z.string().trim().min(1).max(120).optional(),
  province_id: zId().optional(),
  lead_id: zId().optional(),
  /** One business's audits (its detail page). */
  project_id: zId().optional(),
});
export type AuditFilters = z.infer<typeof filters>;

/** GET /audits — the design's tabs, search, province and auditor. */
export const listAuditsQuery = filters.extend(paginationQuery.shape);
export type ListAuditsQuery = z.infer<typeof listAuditsQuery>;
export const exportAuditsQuery = filters;

export const yearQuery = z.object({ year: year.default(() => new Date().getUTCFullYear()) });
export type YearQuery = z.infer<typeof yearQuery>;

export const historyQuery = yearQuery.extend({ q: z.string().trim().min(1).max(120).optional() });
export type HistoryQuery = z.infer<typeof historyQuery>;

export const optionsQuery = z.object({ q: z.string().trim().min(1).max(120).optional() });

/** "ເປີດການກວດສອບ" / "ແກ້ໄຂ". */
export const auditSchema = z.object({
  project_id: zId(),
  type: z.enum(AUDIT_TYPES),
  year,
  visit_date: date,
  due_date: date.nullish().transform((v) => v ?? null),
  lead_id: zId(),
  member_ids: z.array(zId()).max(20).default([]),
  categories: z.array(z.enum(AUDIT_CATEGORIES)).min(1, 'Pick at least one criteria group'),
  note: optionalText(1000),
  notify_business: z.boolean().default(true),
});
export type AuditInput = z.infer<typeof auditSchema>;

/** The marks of an assessment — saved as a draft, or saved and sent. */
export const marksSchema = z.object({
  items: z
    .array(z.object({ item_id: zId(), result: z.enum(AUDIT_MARKS).nullable(), note: optionalText(1000) }))
    .max(200),
});
export type MarksInput = z.infer<typeof marksSchema>;

export const evidenceSchema = z.object({ file_id: zId(), item_id: zId().nullish().transform((v) => v ?? null) });
export type EvidenceInput = z.infer<typeof evidenceSchema>;

export const criterionSchema = z.object({
  name: text(200).min(1),
  category: z.enum(AUDIT_CATEGORIES),
  weight: z.number().int().min(WEIGHT_MIN).max(WEIGHT_MAX),
  is_mandatory: z.boolean().default(false),
  pass_if: text(500).min(1),
  partial_if: optionalText(500),
  evidence_hint: optionalText(200),
  sectors: z.array(z.enum(Sector)).max(5).default([]),
});
export type CriterionInput = z.infer<typeof criterionSchema>;

export const activeSchema = z.object({ active: z.boolean() });

export const settingsSchema = z.object({
  ok_min: z.number().int().min(1).max(100),
  partial_min: z.number().int().min(1).max(100),
});
export type SettingsInput = z.infer<typeof settingsSchema>;
