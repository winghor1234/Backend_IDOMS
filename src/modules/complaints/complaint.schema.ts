import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { zIdCsv } from '@/common/validation/id-list';
import { zId } from '@/common/validation/id-schema';
import {
  COMPLAINT_ACTIVITIES,
  COMPLAINT_CATEGORIES,
  COMPLAINT_CHANNELS,
  COMPLAINT_PRIORITIES,
  COMPLAINT_STATUSES,
  COMPLAINT_TABS,
  REPORT_PERIODS,
  RESOLVE_OUTCOMES,
} from '@/modules/complaints/complaint.rules';

const date = z.iso.date();
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((v) => v || null);
const search = z.string().trim().min(1).max(120).optional();

export const complaintIdParam = z.object({ id: zId() });

const filters = z.object({
  tab: z.enum(COMPLAINT_TABS).optional(),
  q: search,
  category: z.enum(COMPLAINT_CATEGORIES).optional(),
  priority: z.enum(COMPLAINT_PRIORITIES).optional(),
  status: z.enum(COMPLAINT_STATUSES).optional(),
  officer_id: zId().optional(),
  /** One business's complaints (its detail page). */
  project_id: zId().optional(),
});
export type ComplaintFilters = z.infer<typeof filters>;

export const listComplaintsQuery = filters.extend(paginationQuery.shape);
export type ListComplaintsQuery = z.infer<typeof listComplaintsQuery>;
/** The list filters, or `ids=1,2` for the ticked rows. */
export const exportComplaintsQuery = filters.extend({ ids: zIdCsv().optional() });
export type ExportComplaintsQuery = z.infer<typeof exportComplaintsQuery>;

export const optionsQuery = z.object({ q: search });

export const reportQuery = z.object({
  period: z.enum(REPORT_PERIODS).default('quarter'),
  category: z.enum(COMPLAINT_CATEGORIES).optional(),
});
export type ReportQuery = z.infer<typeof reportQuery>;

/**
 * "ບັນທຶກຄຳຮ້ອງ" / "ແກ້ໄຂ". Unless anonymous, a name and a phone or email are needed to report
 * back; no business = "ຍັງບໍ່ຮູ້ວ່າແມ່ນທຸລະກິດໃດ".
 */
export const complaintSchema = z
  .object({
    is_anonymous: z.boolean().default(false),
    complainant_name: optionalText(200),
    complainant_phone: optionalText(40),
    complainant_email: z.email().max(200).nullish().or(z.literal('')).transform((v) => v || null),
    channel: z.enum(COMPLAINT_CHANNELS),
    title: text(200).min(1),
    category: z.enum(COMPLAINT_CATEGORIES),
    priority: z.enum(COMPLAINT_PRIORITIES),
    incident_date: date.nullish().transform((v) => v ?? null),
    description: text(4000).min(1),
    request: optionalText(1000),
    place: optionalText(300),
    project_id: zId().nullish().transform((v) => v ?? null),
    file_ids: z.array(zId()).max(20).default([]),
  })
  .refine((c) => c.is_anonymous || c.complainant_name, { message: 'The complainant name is required', path: ['complainant_name'] })
  .refine((c) => c.is_anonymous || c.complainant_phone || c.complainant_email, {
    message: 'A phone number or an email is required',
    path: ['complainant_phone'],
  });
export type ComplaintInput = z.infer<typeof complaintSchema>;

export const assignSchema = z.object({
  ids: z.array(zId()).min(1).max(100),
  officer_id: zId(),
  note: optionalText(1000),
});
export type AssignInput = z.infer<typeof assignSchema>;

export const entrySchema = z.object({
  activity: z.enum(COMPLAINT_ACTIVITIES),
  date,
  note: text(2000).min(1, 'Write what was found'),
});
export type EntryInput = z.infer<typeof entrySchema>;

export const resolveSchema = z.object({
  outcome: z.enum(RESOLVE_OUTCOMES),
  summary: text(2000).min(1, 'A summary is required'),
  actions: text(2000).min(1, 'The actions are required'),
  action_due: date.nullish().transform((v) => v ?? null),
  notify: z.boolean().default(true),
});
export type ResolveInput = z.infer<typeof resolveSchema>;

export const closeSchema = z.object({ note: optionalText(1000) });
export const linkSchema = z.object({ project_id: zId() });
export const fileSchema = z.object({ file_id: zId() });
