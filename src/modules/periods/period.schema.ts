import { z } from 'zod';
import { zId } from '@/common/validation/id-schema';
import { SECTORS } from '@/modules/projects/project.schema';
import { PERIOD_STATUSES, PLAN_FREQUENCIES } from '@/modules/periods/period.rules';

const date = z.iso.date();
const year = z.coerce.number().int().min(2020).max(2100);

export const periodIdParam = z.object({ id: zId() });

/** GET /periods — the design's tabs, search, year and cycle filters (no paging: a few dozen rows a year). */
export const listPeriodsQuery = z.object({
  status: z.enum(PERIOD_STATUSES).optional(),
  q: z.string().trim().min(1).max(120).optional(),
  year: year.optional(),
  frequency: z.enum(PLAN_FREQUENCIES).optional(),
});
export type ListPeriodsQuery = z.infer<typeof listPeriodsQuery>;

/** GET /periods/calendar — period and obligation due dates between two days (at most a year). */
export const calendarQuery = z
  .object({ from: date, to: date })
  .refine((v) => v.from <= v.to, { message: '`from` must not be after `to`', path: ['to'] })
  .refine((v) => Date.parse(v.to) - Date.parse(v.from) <= 366 * 86_400_000, {
    message: 'At most one year at a time',
    path: ['to'],
  });
export type CalendarQuery = z.infer<typeof calendarQuery>;

/** POST /periods/plans, PATCH /periods/plans/:id — the 3 sections of the form; `publish` = "ບັນທຶກ ແລະເປີດໃຊ້". */
export const planSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(160),
    fiscal_year: year,
    frequency: z.enum(PLAN_FREQUENCIES),
    due_day: z.number().int().min(1).max(31),
    grace_days: z.number().int().min(0).max(90),
    annual_deadline: date,
    sectors: z
      .array(z.enum(SECTORS))
      .min(1, 'Pick at least one sector')
      .refine((s) => new Set(s).size === s.length, 'A sector is listed twice'),
    advance_days: z
      .array(z.number().int().min(1).max(90))
      .max(6)
      .refine((d) => new Set(d).size === d.length, 'A day is listed twice'),
    publish: z.boolean().default(false),
  })
  .refine((v) => Number(v.annual_deadline.slice(0, 4)) >= v.fiscal_year, {
    message: 'The annual deadline must fall in or after the fiscal year',
    path: ['annual_deadline'],
  });
export type PlanInput = z.infer<typeof planSchema>;
