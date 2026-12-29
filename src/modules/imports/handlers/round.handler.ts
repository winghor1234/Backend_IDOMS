import type { Frequency } from '@/generated/prisma/client';
import { OBLIGATION_STATUS_LO } from '@/common/locale/lao-labels';
import { isoDate } from '@/common/utils/date-only';
import { FIELDS } from '@/modules/imports/import.fields';
import { type CompanyHit, importLookupRepository } from '@/modules/imports/import-lookup.repository';
import {
  basicErrors,
  cycleLabel,
  cycleRange,
  dmy,
  parseCycle,
  parseDay,
  parseYear,
  type ReportCycle,
  type RowError,
} from '@/modules/imports/import.rules';
import { bad, type Checked, type Data, dataOf, type ImportHandler, markRepeats, otherBranch } from '@/modules/imports/handlers/handler';
import { cycleAmount, cycleModeOf } from '@/modules/obligations/obligation.rules';
import { obligationService } from '@/modules/obligations/obligation.service';

/**
 * ຂໍ້ມູນຮອບລາຍງານ: one cycle of a business — a new DRAFT obligation for that period (reviewed and
 * approved as usual), or, when the cycle already exists, a new due date ("ປັບປຸງ").
 */
interface RoundValue {
  project_id: bigint;
  obligation_type_id: bigint;
  start: Date;
  due: Date;
  note: string;
}

type Key = 'tin' | 'year' | 'cycle' | 'start' | 'end' | 'due' | 'note' | 'project_code';
const MAX = { tin: 32, note: 1000, project_code: 32 };
const CLOSED = ['CLOSED', 'CANCELLED'];
const CYCLE_HINT: Record<Frequency, string> = { QUARTERLY: 'Q1–Q4', YEARLY: 'ປະຈຳປີ', MONTHLY: 'M1–M12', ONE_TIME: '—' };

type Project = CompanyHit['projects'][number];

/** Which project a row is about: the named one, else the company's only active one. */
function projectOf(c: CompanyHit, code: string): Project | RowError {
  if (code) return c.projects.find((p) => p.code === code) ?? { field: 'project_code', code: 'NO_PROJECT' };
  const active = c.projects.filter((p) => p.status === 'ACTIVE');
  const [only] = active;
  if (only && active.length === 1) return only;
  if (active.length > 1) return { field: 'project_code', code: 'MANY_PROJECTS', hint: active.map((p) => p.code).join(', ') };
  return { field: 'tin', code: c.projects.length ? 'PROJECT_NOT_ACTIVE' : 'NO_PROJECT' };
}

const isError = (x: Project | RowError): x is RowError => 'field' in x;

/** Period problems: the cycle must be the business's kind and the dates its calendar bounds. */
function periodErrors(data: Data<Key>, cycle: ReportCycle, year: number, frequency: Frequency): RowError[] {
  if (cycle.frequency !== frequency) return [{ field: 'cycle', code: 'CYCLE_MISMATCH', hint: CYCLE_HINT[frequency] }];
  const range = cycleRange(year, cycle);
  const out: RowError[] = [];
  const start = parseDay(data.start);
  const end = parseDay(data.end);
  if (!start) out.push({ field: 'start', code: 'BAD_DATE', hint: dmy(range.start) });
  else if (start.getTime() !== range.start.getTime()) out.push({ field: 'start', code: 'PERIOD_MISMATCH', hint: dmy(range.start) });
  if (!end) out.push({ field: 'end', code: 'BAD_DATE', hint: dmy(range.end) });
  else if (end.getTime() !== range.end.getTime()) out.push({ field: 'end', code: 'PERIOD_MISMATCH', hint: dmy(range.end) });
  return out;
}

export const roundHandler: ImportHandler<RoundValue> = {
  async check(organizationId, raw, scope) {
    const rows = raw.map((r) => ({ row_no: r.row_no, data: dataOf<Key>(r.data) }));
    const companies = await importLookupRepository.companiesByTin(
      organizationId,
      [...new Set(rows.map((r) => r.data.tin).filter(Boolean))],
    );
    const byTin = new Map(companies.map((c) => [c.tin, c]));
    const projectIds = [...new Set(companies.flatMap((c) => c.projects.map((p) => p.id)))];
    const schedules = await importLookupRepository.schedules(projectIds);
    const scheduleOf = new Map<string, (typeof schedules)[number]>();
    for (const s of schedules) if (!scheduleOf.has(s.project_id.toString())) scheduleOf.set(s.project_id.toString(), s);

    // First pass: everything that does not need the existing cycles.
    const firsts = rows.map(({ data }) => {
      const errors: RowError[] = basicErrors(FIELDS.REPORT_ROUND, data, MAX);
      const year = data.year ? parseYear(data.year) : null;
      if (data.year && !year) errors.push({ field: 'year', code: 'BAD_YEAR' });
      const cycle = data.cycle ? parseCycle(data.cycle) : null;
      if (data.cycle && !cycle) errors.push({ field: 'cycle', code: 'BAD_CYCLE' });
      const due = data.due ? parseDay(data.due) : null;
      if (data.due && !due) errors.push({ field: 'due', code: 'BAD_DATE' });
      const found = data.tin ? byTin.get(data.tin) : undefined;
      if (data.tin && !found) errors.push({ field: 'tin', code: 'NO_COMPANY' });
      const elsewhere = found ? otherBranch(scope, 'tin', found) : null;
      if (elsewhere) errors.push(elsewhere);
      const company = elsewhere ? undefined : found;
      const picked = company ? projectOf(company, data.project_code) : null;
      if (picked && isError(picked)) errors.push(picked);
      const project = picked && !isError(picked) ? picked : null;
      if (project && project.status !== 'ACTIVE') errors.push({ field: 'project_code', code: 'PROJECT_NOT_ACTIVE' });
      const schedule = project ? scheduleOf.get(project.id.toString()) : undefined;
      if (project && (!schedule || cycleAmount(schedule.amount, schedule.obligation_type.frequency) <= 0n)) {
        errors.push({ field: 'tin', code: 'NO_AMOUNT' });
      }
      // Cycles counted from an anchor day (ວັນເລີ່ມນັບງວດ) are not calendar Q1–Q4 / M1–M12 rounds.
      if (schedule && cycleModeOf(schedule.calc_params)) errors.push({ field: 'cycle', code: 'ANCHORED_CYCLES' });
      else if (schedule && cycle && year) errors.push(...periodErrors(data, cycle, year, schedule.obligation_type.frequency));
      const start = cycle && year ? cycleRange(year, cycle).start : null;
      if (due && start && due < start) errors.push({ field: 'due', code: 'DUE_BEFORE_START' });
      return { errors, company, project, schedule, cycle, year, start, due };
    });

    const valid = firsts.filter((f) => !f.errors.length && f.project && f.start);
    const existing = await importLookupRepository.cycles(
      [...new Set(valid.map((f) => f.project!.id))],
      [...new Set(valid.map((f) => f.start!.getTime()))].map((t) => new Date(t)),
    );
    const cycleKey = (projectId: bigint, start: Date) => `${projectId}:${isoDate(start)}`;
    const byCycle = new Map(existing.map((o) => [cycleKey(o.project_id, o.period_start), o]));

    const checked = firsts.map((f, i): Checked<RoundValue> => {
      if (f.errors.length || !f.company || !f.project || !f.schedule || !f.cycle || !f.year || !f.start || !f.due) {
        return bad(f.errors);
      }
      const value: RoundValue = {
        project_id: f.project.id,
        obligation_type_id: f.schedule.obligation_type.id,
        start: f.start,
        due: f.due,
        note: rows[i]?.data.note ?? '',
      };
      const o = byCycle.get(cycleKey(f.project.id, f.start));
      if (!o) return { errors: [], duplicate_of: null, match: null, value };
      const open = !CLOSED.includes(o.status);
      return {
        errors: [],
        value,
        duplicate_of: o.id,
        match: {
          title: `${f.company.name} · ${cycleLabel(f.cycle)}/${f.year}`,
          key: o.code,
          old: [
            ['due', dmy(o.due_date)],
            ['status', OBLIGATION_STATUS_LO[o.status] ?? o.status],
          ],
          new: [
            ['due', dmy(f.due)],
            ['status', OBLIGATION_STATUS_LO[o.status] ?? o.status],
          ],
          can_update: open,
          can_create: false,
          ...(open ? {} : { update_block: 'OBLIGATION_CLOSED' }),
        },
      };
    });
    return markRepeats(
      checked,
      rows.map((r) => r.row_no),
      'cycle',
      (c) => (c.value ? cycleKey(c.value.project_id, c.value.start) : null),
    );
  },

  async commit(ctx, { value, duplicate_of }) {
    if (duplicate_of !== null) {
      await obligationService.setDueDate(ctx.organizationId, ctx.userId, duplicate_of, value.due, value.note);
      return { outcome: 'UPDATED', id: duplicate_of };
    }
    const o = await obligationService.create(
      ctx.organizationId,
      ctx.userId,
      { project_id: value.project_id, obligation_type_id: value.obligation_type_id, due_date: isoDate(value.due), note: value.note || undefined },
      value.start,
    );
    return { outcome: 'CREATED', id: BigInt(o.id) };
  },
};
