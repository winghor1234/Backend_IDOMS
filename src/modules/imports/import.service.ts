import { unlink } from 'node:fs/promises';
import { ALL_BRANCHES } from '@/common/access/data-scope';
import { type BranchService, branchService } from '@/modules/branches/branch.service';
import { type ImportRowAction, type ImportType, Prisma } from '@/generated/prisma/client';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/common/errors';
import { actorNames } from '@/common/people/actor-name.repository';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { withTransaction } from '@/infra/prisma';
import { filesService } from '@/modules/files/files.service';
import { HANDLERS } from '@/modules/imports/handlers';
import { fieldsOf, TYPE_PERMISSIONS } from '@/modules/imports/import.fields';
import { type CheckWrite, type JobRow, importRepository, type RowRow } from '@/modules/imports/import.repository';
import {
  actionAllowed,
  autoMap,
  countKinds,
  keptAction,
  type Mapping,
  type MatchCard,
  PREVIEW_ROWS,
  planOf,
  type RowData,
  type RowError,
  rowData,
  unmappedRequired,
} from '@/modules/imports/import.rules';
import type { MappingInput, PatchRowInput, RowsQuery } from '@/modules/imports/import.schema';
import type { JobListItem, JobView, RowItem } from '@/modules/imports/import.types';
import { readSheet } from '@/modules/imports/sheet.reader';
import { periodKeyOf } from '@/modules/obligations/obligation.rules';

const EDITABLE = ['UPLOADED', 'MAPPED', 'VALIDATED'] as const;

export const errorsOf = (json: Prisma.JsonValue | null): RowError[] => (json as RowError[] | null) ?? [];
const matchOf = (json: Prisma.JsonValue | null): MatchCard | null => json as MatchCard | null;

export const canRun = (type: ImportType, permissions: readonly string[]): boolean =>
  TYPE_PERMISSIONS[type].some((p) => permissions.includes(p));

/** ນຳເຂົ້າ Excel: upload → map columns → check / fix rows → choose for duplicates → commit (the runner). */
export class ImportService {
  constructor(
    private readonly repo = importRepository,
    private readonly branches: Pick<BranchService, 'scopeOf'> = branchService,
  ) {}

  /** "ອ່ານໄຟລ໌": reads the sheet, keeps the file and stores every non-blank row; columns are matched by name. */
  async upload(organizationId: bigint, userId: bigint, permissions: string[], type: ImportType, file: Express.Multer.File): Promise<JobView> {
    if (!canRun(type, permissions)) {
      await unlink(file.path).catch(() => undefined);
      throw new ForbiddenError('Your role cannot import this kind of data');
    }
    const sheet = await readSheet(file.path, file.originalname).catch(async (e: unknown) => {
      await unlink(file.path).catch(() => undefined);
      throw e;
    });
    const stored = await filesService.upload(organizationId, userId, file);
    const [first] = sheet.rows;
    const headers = first?.cells ?? [];
    const id = await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      const key = periodKeyOf(new Date());
      const job = await repo.createJob({
        organization_id: organizationId,
        code: formatDocumentNo('IMP', await nextDocumentNo(tx, organizationId, 'IMP', key), key),
        type,
        file_id: BigInt(stored.id),
        file_name: file.originalname.slice(0, 255),
        file_size: file.size,
        sheet_name: sheet.sheet,
        first_row_no: first?.row_no ?? 1,
        headers,
        mapping: autoMap(fieldsOf(type), headers, true),
        total_rows: Math.max(sheet.rows.length - 1, 0),
        created_by: userId,
      });
      await repo.createRows(sheet.rows.map((r) => ({ job_id: job.id, row_no: r.row_no, cells: r.cells, data: {} })));
      return job.id;
    });
    return this.get(organizationId, userId, id);
  }

  async get(organizationId: bigint, userId: bigint, id: bigint): Promise<JobView> {
    return this.view(await this.load(organizationId, id), userId);
  }

  /** "ກວດຂໍ້ມູນ" after "ຈັບຄູ່ຖັນ": every required field needs a column, a column fills one field. */
  async setMapping(organizationId: bigint, userId: bigint, id: bigint, input: MappingInput): Promise<JobView> {
    const job = await this.editable(organizationId, userId, id);
    const fields = fieldsOf(job.type);
    const mapping: Mapping = Object.fromEntries(fields.map((f) => [f.key, input.mapping[f.key] ?? null]));
    const columns = Object.values(mapping).filter((c): c is number => c !== null);
    const width = (job.headers as string[]).length;
    if (columns.some((c) => c >= width)) throw new BadRequestError('A mapped column is not in the file');
    if (new Set(columns).size !== columns.length) throw new BadRequestError('A column can fill only one field');
    if (unmappedRequired(fields, mapping).length) throw new BadRequestError('Map every required column');
    const saved = await this.repo.updateJob(job.id, { header_row: input.header_row, mapping, status: 'MAPPED' });
    await this.revalidate(saved);
    return this.get(organizationId, userId, id);
  }

  /** "ກວດຄືນ". */
  async recheck(organizationId: bigint, userId: bigint, id: bigint): Promise<JobView> {
    const job = await this.editable(organizationId, userId, id);
    if (job.status === 'UPLOADED') throw new ConflictError('Map the columns first');
    await this.revalidate(job);
    return this.get(organizationId, userId, id);
  }

  async rows(organizationId: bigint, id: bigint, q: RowsQuery): Promise<Paginated<RowItem>> {
    const job = await this.load(organizationId, id);
    const { items, total } = await this.repo.page(job, q.view, q.limit, q.offset);
    return paginate(items.map(rowItem), total, q);
  }

  /** One row: typed fixes (then the whole file is checked again — repeats may change), "ຂ້າມ", or a duplicate's choice. */
  async patchRow(organizationId: bigint, userId: bigint, id: bigint, rowNo: number, input: PatchRowInput) {
    const job = await this.editable(organizationId, userId, id);
    if (job.status !== 'VALIDATED') throw new ConflictError('Check the rows first');
    const row = await this.repo.findRow(job, rowNo);
    if (!row) throw new NotFoundError('Row not found');
    const patch: Prisma.ImportRowUncheckedUpdateInput = {};
    if (input.ignored !== undefined) patch.ignored = input.ignored;
    if (input.action) patch.action = this.allowedAction(row, input.action);
    if (input.fixes) patch.fixes = mergeFixes(job, row, input.fixes);
    await this.repo.updateRow(row.id, patch);
    if (input.fixes) await this.revalidate(job);
    const fresh = await this.repo.findRow(job, rowNo);
    return { row: rowItem(fresh ?? row), job: await this.get(organizationId, userId, id) };
  }

  /** "ຂ້າມທັງໝົດ / ປັບປຸງທັງໝົດ" — "ປັບປຸງ" only where the card offers it. */
  async setDuplicates(organizationId: bigint, userId: bigint, id: bigint, action: 'SKIP' | 'UPDATE'): Promise<JobView> {
    const job = await this.editable(organizationId, userId, id);
    const { items } = await this.repo.page(job, 'duplicates', 100_000, 0);
    const ids = items.filter((r) => actionAllowed(action, matchOf(r.match))).map((r) => r.id);
    await this.repo.setDuplicateActions(job, ids, action);
    return this.get(organizationId, userId, id);
  }

  /** "ຍົກເລີກການນຳເຂົ້າ" — before the commit; nothing was written. */
  async cancel(organizationId: bigint, userId: bigint, id: bigint): Promise<JobView> {
    const job = await this.editable(organizationId, userId, id);
    await this.repo.updateJob(job.id, { status: 'CANCELLED', result: 'CANCELLED', cancelled_at: new Date() });
    return this.get(organizationId, userId, id);
  }

  /** Marks the job IMPORTING (once); the runner writes the rows. */
  async startCommit(organizationId: bigint, userId: bigint, id: bigint): Promise<JobRow> {
    const job = await this.editable(organizationId, userId, id);
    if (job.status !== 'VALIDATED') throw new ConflictError('Check the rows first');
    if (!(await this.repo.moveJobIf(job.id, ['VALIDATED'], { status: 'IMPORTING', processed_rows: 0 }))) {
      throw new ConflictError('This import is already running');
    }
    return { ...job, status: 'IMPORTING' };
  }

  /** One validation pass over the whole file (nothing written). */
  async check(job: JobRow) {
    const rows = await this.repo.rows(job);
    const fields = fieldsOf(job.type);
    const mapping = (job.mapping ?? {}) as Mapping;
    const data = rows.map((r) => rowData(fields, r.cells as string[], mapping, r.fixes as RowData | null));
    // the rows are checked against the branch of the person who started the job (also in the background run)
    const scope = job.created_by === null ? ALL_BRANCHES : await this.branches.scopeOf(job.organization_id, job.created_by);
    const checked = await HANDLERS[job.type].check(
      job.organization_id,
      rows.map((r, i) => ({ row_no: r.row_no, data: data[i] ?? {} })),
      scope,
    );
    return { rows, data, checked };
  }

  /** Check every row again, keep the duplicate choices that still apply, store the counts. */
  async revalidate(job: JobRow): Promise<void> {
    const { rows, data, checked } = await this.check(job);
    const writes: CheckWrite[] = rows.map((r, i) => {
      const c = checked[i] ?? { errors: [], duplicate_of: null, match: null };
      return {
        id: r.id,
        data: data[i] ?? {},
        errors: c.errors as unknown as Prisma.InputJsonValue,
        duplicate_of: c.duplicate_of,
        match: c.match as unknown as Prisma.InputJsonValue | null,
        action: keptAction(r, c),
      };
    });
    await this.repo.saveChecks(writes);
    const counts = countKinds(checked);
    await this.repo.updateJob(job.id, {
      status: 'VALIDATED',
      total_rows: rows.length,
      valid_rows: counts.valid,
      invalid_rows: counts.invalid,
      duplicate_rows: counts.duplicate,
    });
  }

  async listItems(jobs: JobRow[]): Promise<JobListItem[]> {
    const who = await actorNames.lookup(jobs.map((j) => j.created_by));
    return jobs.map((j) => listItem(j, who(j.created_by)?.name ?? null));
  }

  async load(organizationId: bigint, id: bigint): Promise<JobRow> {
    const job = await this.repo.findJob(organizationId, id);
    if (!job) throw new NotFoundError('Import not found');
    return job;
  }

  private async editable(organizationId: bigint, userId: bigint, id: bigint): Promise<JobRow> {
    const job = await this.load(organizationId, id);
    if (job.created_by !== userId) throw new ForbiddenError('Only the person who started this import can change it');
    if (!(EDITABLE as readonly string[]).includes(job.status)) throw new ConflictError(`This import is ${job.status.toLowerCase()}`);
    return job;
  }

  private allowedAction(row: RowRow, action: ImportRowAction): ImportRowAction {
    if (row.duplicate_of === null || errorsOf(row.errors).length) throw new ConflictError('Only a duplicate row has this choice');
    if (!actionAllowed(action, matchOf(row.match))) throw new ConflictError('This choice is not offered for this row');
    return action;
  }

  private async view(job: JobRow, userId: bigint): Promise<JobView> {
    const [[item], preview, states] = await Promise.all([
      this.listItems([job]),
      this.repo.firstRows(job.id, PREVIEW_ROWS + 1),
      job.status === 'UPLOADED' || job.status === 'MAPPED' ? Promise.resolve([]) : this.repo.states(job),
    ]);
    const plan = { create: 0, update: 0, skip: 0 };
    for (const s of states) plan[planOf({ ...s, errors: errorsOf(s.errors) })]++;
    return {
      ...item!,
      file_size: job.file_size,
      sheet_name: job.sheet_name,
      header_row: job.header_row,
      first_row_no: job.first_row_no,
      headers: job.headers as string[],
      mapping: (job.mapping ?? {}) as Mapping,
      fields: fieldsOf(job.type).map((f) => ({ key: f.key, required: f.required })),
      preview: preview.map((r) => ({ row_no: r.row_no, cells: r.cells as string[] })),
      counts: { total: job.total_rows, valid: job.valid_rows, invalid: job.invalid_rows, duplicate: job.duplicate_rows },
      plan,
      processed_rows: job.processed_rows,
      mine: job.created_by === userId,
    };
  }
}

/** Typed fixes on top of the row's earlier ones; an empty box or the file's own value removes the fix. */
function mergeFixes(job: JobRow, row: RowRow, fixes: Record<string, string>): Prisma.InputJsonValue | typeof Prisma.DbNull {
  const keys = new Set(fieldsOf(job.type).map((f) => f.key));
  const original = rowData(fieldsOf(job.type), row.cells as string[], (job.mapping ?? {}) as Mapping, null);
  const merged: RowData = { ...((row.fixes as RowData | null) ?? {}) };
  for (const [k, v] of Object.entries(fixes)) {
    if (!keys.has(k)) continue;
    if (v.trim() === '' && !original[k]) delete merged[k];
    else if (v.trim() === original[k]) delete merged[k];
    else merged[k] = v.trim();
  }
  return Object.keys(merged).length ? merged : Prisma.DbNull;
}

export function listItem(j: JobRow, createdBy: string | null): JobListItem {
  return {
    id: j.id,
    code: j.code,
    type: j.type,
    file_name: j.file_name,
    status: j.status,
    result: j.result,
    total_rows: j.total_rows,
    imported_rows: j.imported_rows,
    created_rows: j.created_rows,
    updated_rows: j.updated_rows,
    skipped_rows: j.skipped_rows,
    failed_rows: j.failed_rows,
    created_by: createdBy,
    created_at: j.created_at.toISOString(),
    imported_at: j.imported_at?.toISOString() ?? null,
  };
}

export function rowItem(r: RowRow): RowItem {
  return {
    id: r.id,
    row_no: r.row_no,
    data: (r.data ?? {}) as RowData,
    cells: r.cells as string[],
    errors: errorsOf(r.errors),
    fixed: r.fixes !== null,
    ignored: r.ignored,
    duplicate_of: r.duplicate_of,
    match: matchOf(r.match),
    action: r.action,
    outcome: r.outcome,
    commit_error: r.commit_error,
  };
}

export const importService = new ImportService();
