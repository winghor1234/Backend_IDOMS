import { z } from 'zod';
import { ReportFormat, ReportKind, Sector } from '@/generated/prisma/client';
import { paginationQuery } from '@/common/utils/pagination';
import { idParam, zId } from '@/common/validation/id-schema';
import { COMPLIANCE } from '@/modules/reports/report.rules';

/** Year (+ quarter), place, sector, compliance and a name / TIN search — shared by every report. */
export const reportFilters = z.object({
  year: z.coerce
    .number()
    .int()
    .min(2000)
    .max(2100)
    .default(() => new Date().getUTCFullYear()),
  quarter: z.coerce.number().int().min(1).max(4).optional(),
  province_id: zId().optional(),
  district_id: zId().optional(),
  sector: z.enum(Sector).optional(),
  compliance: z.enum(COMPLIANCE).optional(),
  q: z.string().trim().min(1).max(120).optional(),
});

/** "ສ້າງໄຟລ໌": the report, the format and what goes in; filters as on the screen. */
export const createExportSchema = z.object({
  kind: z.enum(ReportKind),
  format: z.enum(ReportFormat),
  filters: reportFilters,
  /** The filters in words, as the screen shows them. */
  filter_label: z.string().trim().min(1).max(300),
  summary: z.boolean().default(true),
  chart: z.boolean().default(true),
});

export const listExportsQuery = paginationQuery.extend({
  q: z.string().trim().min(1).max(120).optional(),
  format: z.enum(ReportFormat).optional(),
});

export const exportParam = idParam('id');

export type ReportFilters = z.infer<typeof reportFilters>;
export type CreateExportInput = z.infer<typeof createExportSchema>;
export type ListExportsQuery = z.infer<typeof listExportsQuery>;
