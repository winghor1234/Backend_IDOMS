import { type ImportResult, type ImportType, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

export type JobRow = Prisma.ImportJobGetPayload<object>;
export type RowRow = Prisma.ImportRowGetPayload<object>;

export interface CheckWrite {
  id: bigint;
  data: Prisma.InputJsonValue;
  errors: Prisma.InputJsonValue;
  duplicate_of: bigint | null;
  match: Prisma.InputJsonValue | null;
  action: RowRow['action'];
}
const CHUNK = 1000;

/** Jobs started by these people only (a provincial user's branch); undefined = everyone's. */
const startedBy = (by?: bigint[]): Prisma.ImportJobWhereInput => (by ? { created_by: { in: by } } : {});

export interface JobFilters {
  by?: bigint[];
  q?: string;
  type?: ImportType;
  /** OPEN = not finished yet (no result). */
  result?: ImportResult | 'OPEN';
}

/** Import jobs (ງານນຳເຂົ້າ) and their rows. */
export class ImportRepository extends BaseRepository {
  createJob(data: Prisma.ImportJobUncheckedCreateInput) {
    return this.db.importJob.create({ data });
  }

  createRows(rows: Prisma.ImportRowCreateManyInput[]) {
    return this.db.importRow.createMany({ data: rows });
  }

  findJob(organizationId: bigint, id: bigint) {
    return this.db.importJob.findFirst({ where: { id, organization_id: organizationId } });
  }

  updateJob(id: bigint, data: Prisma.ImportJobUncheckedUpdateInput) {
    return this.db.importJob.update({ where: { id }, data });
  }

  /** Moves a job only from the given status — two clicks on "ນຳເຂົ້າ" start one commit. */
  async moveJobIf(id: bigint, from: JobRow['status'][], data: Prisma.ImportJobUncheckedUpdateInput): Promise<boolean> {
    const r = await this.db.importJob.updateMany({ where: { id, status: { in: from } }, data });
    return r.count === 1;
  }

  /** Data rows of a job (the header row excluded), in sheet order. */
  rows(job: Pick<JobRow, 'id' | 'header_row' | 'first_row_no'>) {
    return this.db.importRow.findMany({ where: this.dataRows(job), orderBy: { row_no: 'asc' } });
  }

  /** Just what the plan needs ("ສ້າງໃໝ່ · ປັບປຸງ · ຂ້າມ"). */
  states(job: Pick<JobRow, 'id' | 'header_row' | 'first_row_no'>) {
    return this.db.importRow.findMany({ where: this.dataRows(job), select: { errors: true, duplicate_of: true, action: true } });
  }

  findRow(job: Pick<JobRow, 'id' | 'header_row' | 'first_row_no'>, rowNo: number) {
    return this.db.importRow.findFirst({ where: { ...this.dataRows(job), row_no: rowNo } });
  }

  /** Rows of one view, paged: errors (all, or only those still wrong), duplicates, or failed at commit. */
  async page(
    job: Pick<JobRow, 'id' | 'header_row' | 'first_row_no'>,
    view: 'errors' | 'open' | 'duplicates' | 'failed',
    limit: number,
    offset: number,
  ) {
    const where: Prisma.ImportRowWhereInput = { ...this.dataRows(job), ...VIEW_WHERE[view] };
    const [items, total] = await Promise.all([
      this.db.importRow.findMany({ where, orderBy: { row_no: 'asc' }, take: limit, skip: offset }),
      this.db.importRow.count({ where }),
    ]);
    return { items, total };
  }

  /** The first rows of the sheet, header included — the preview step. */
  firstRows(jobId: bigint, take: number) {
    return this.db.importRow.findMany({ where: { job_id: jobId }, orderBy: { row_no: 'asc' }, take, select: { row_no: true, cells: true } });
  }

  /**
   * Writes one validation pass in a few statements (a 5,000-row file would otherwise be 5,000
   * UPDATEs on every typed fix).
   */
  async saveChecks(rows: CheckWrite[]): Promise<void> {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const batch = rows.slice(i, i + CHUNK).map((r) => ({ ...r, id: r.id.toString(), duplicate_of: r.duplicate_of?.toString() ?? null }));
      await this.db.$executeRaw`
        UPDATE import_row AS r
        SET data = x.data, errors = x.errors, duplicate_of = x.duplicate_of, match = x.match, action = x.action::"ImportRowAction"
        FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb)
          AS x(id bigint, data jsonb, errors jsonb, duplicate_of bigint, match jsonb, action text)
        WHERE r.id = x.id`;
    }
  }

  updateRow(id: bigint, data: Prisma.ImportRowUncheckedUpdateInput) {
    return this.db.importRow.update({ where: { id }, data });
  }

  /** "ຂ້າມທັງໝົດ / ປັບປຸງທັງໝົດ" on the duplicates step. */
  setDuplicateActions(job: Pick<JobRow, 'id' | 'header_row' | 'first_row_no'>, ids: bigint[], action: RowRow['action']) {
    return this.db.importRow.updateMany({ where: { ...this.dataRows(job), id: { in: ids } }, data: { action } });
  }

  /** Rows the commit has not written yet (a restarted server carries on from here). */
  pendingRows(job: Pick<JobRow, 'id' | 'header_row' | 'first_row_no'>) {
    return this.db.importRow.findMany({ where: { ...this.dataRows(job), outcome: null }, orderBy: { row_no: 'asc' } });
  }

  async outcomes(jobId: bigint) {
    const rows = await this.db.importRow.groupBy({ by: ['outcome'], where: { job_id: jobId, outcome: { not: null } }, _count: true });
    return Object.fromEntries(rows.map((r) => [r.outcome ?? '', r._count])) as Partial<Record<string, number>>;
  }

  list(organizationId: bigint, f: JobFilters, limit: number, offset: number) {
    const where = this.jobWhere(organizationId, f);
    return Promise.all([
      this.db.importJob.findMany({ where, orderBy: { created_at: 'desc' }, take: limit, skip: offset }),
      this.db.importJob.count({ where }),
    ]);
  }

  recent(organizationId: bigint, by: bigint[] | undefined, take: number) {
    return this.db.importJob.findMany({ where: { organization_id: organizationId, ...startedBy(by) }, orderBy: { created_at: 'desc' }, take });
  }

  /** The newest finished import of each type ("ຄັ້ງຫຼ້າສຸດ"). */
  lastOfType(organizationId: bigint, by: bigint[] | undefined, type: ImportType) {
    return this.db.importJob.findFirst({
      where: { organization_id: organizationId, ...startedBy(by), type, status: 'IMPORTED' },
      orderBy: { imported_at: 'desc' },
      select: { code: true, imported_at: true },
    });
  }

  monthTotals(organizationId: bigint, by: bigint[] | undefined, from: Date) {
    return this.db.importJob.aggregate({
      where: { organization_id: organizationId, ...startedBy(by), created_at: { gte: from } },
      _count: true,
      _sum: { imported_rows: true, total_rows: true },
    });
  }

  /** Commits interrupted by a restart. */
  importing() {
    return this.db.importJob.findMany({ where: { status: 'IMPORTING' } });
  }

  private dataRows(job: Pick<JobRow, 'id' | 'header_row' | 'first_row_no'>): Prisma.ImportRowWhereInput {
    return { job_id: job.id, ...(job.header_row ? { row_no: { gt: job.first_row_no } } : {}) };
  }

  private jobWhere(organizationId: bigint, f: JobFilters): Prisma.ImportJobWhereInput {
    return {
      organization_id: organizationId,
      ...startedBy(f.by),
      ...(f.type ? { type: f.type } : {}),
      ...(f.result === 'OPEN' ? { result: null } : f.result ? { result: f.result } : {}),
      ...(f.q
        ? {
            OR: [
              { code: { contains: f.q, mode: 'insensitive' } },
              { file_name: { contains: f.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }
}

// Validation always writes `errors` as an array; [] = no problems.
const hasErrors: Prisma.ImportRowWhereInput = { NOT: { errors: { equals: [] } } };
const VIEW_WHERE: Record<'errors' | 'open' | 'duplicates' | 'failed', Prisma.ImportRowWhereInput> = {
  // "ທັງໝົດທີ່ເຄີຍຜິດ": rows still wrong, and rows a typed fix has repaired.
  errors: { OR: [hasErrors, { fixes: { not: Prisma.DbNull } }] },
  open: hasErrors,
  duplicates: { duplicate_of: { not: null }, errors: { equals: [] } },
  failed: { outcome: 'FAILED' },
};

export const importRepository = new ImportRepository();
