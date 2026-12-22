import type { ImportType } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { branchScopeService } from '@/modules/branches/branch-scope.service';
import { paginate, type Paginated } from '@/common/utils/pagination';
import type { XlsxExport } from '@/common/utils/xlsx';
import { FIELDS, fieldsOf, IMPORT_TYPES } from '@/modules/imports/import.fields';
import { ERROR_LO, FIELD_NOTE_LO } from '@/modules/imports/import.labels';
import { importRepository } from '@/modules/imports/import.repository';
import type { RowError } from '@/modules/imports/import.rules';
import type { ListImportsQuery } from '@/modules/imports/import.schema';
import { canRun, importService, rowItem } from '@/modules/imports/import.service';
import type { ImportSummary, JobListItem, RowItem } from '@/modules/imports/import.types';
import { CHANGED_SINCE_CHECK } from '@/modules/imports/import.rules';

const RECENT = 4;
const COMMIT_FAILED_LO = 'ບັນທຶກບໍ່ສຳເລັດ';
const CHANGED_LO = 'ຂໍ້ມູນໃນລະບົບປ່ຽນແປງຫຼັງການກວດ — ນຳເຂົ້າແຖວນີ້ໃໝ່';

/** Start of the current month in Lao time (UTC+7). */
function monthStart(now: Date): Date {
  const lao = new Date(now.getTime() + 7 * 3_600_000);
  return new Date(Date.UTC(lao.getUTCFullYear(), lao.getUTCMonth(), 1) - 7 * 3_600_000);
}

const labelOf = (type: ImportType, key: string) => FIELDS[type].find((f) => f.key === key)?.label ?? key;

/** "ປະຫວັດການນຳເຂົ້າ", the dashboard, the error report and the blank templates. */
export class ImportReportService {
  async list(organizationId: bigint, scope: DataScope, q: ListImportsQuery): Promise<Paginated<JobListItem>> {
    const by = await branchScopeService.colleagueIds(organizationId, scope);
    const [jobs, total] = await importRepository.list(organizationId, { ...q, by }, q.limit, q.offset);
    return paginate(await importService.listItems(jobs), total, q);
  }

  async summary(organizationId: bigint, scope: DataScope, permissions: string[]): Promise<ImportSummary> {
    const by = await branchScopeService.colleagueIds(organizationId, scope);
    const [lasts, month, recent] = await Promise.all([
      Promise.all(IMPORT_TYPES.map((t) => importRepository.lastOfType(organizationId, by, t))),
      importRepository.monthTotals(organizationId, by, monthStart(new Date())),
      importRepository.recent(organizationId, by, RECENT),
    ]);
    return {
      types: IMPORT_TYPES.map((type, i) => {
        const last = lasts[i];
        return {
          type,
          last: last?.imported_at ? { code: last.code, at: last.imported_at.toISOString() } : null,
          can_run: canRun(type, permissions),
          required: fieldsOf(type).filter((f) => f.required).map((f) => f.key),
        };
      }),
      month: { files: month._count, imported_rows: month._sum.imported_rows ?? 0, total_rows: month._sum.total_rows ?? 0 },
      recent: await importService.listItems(recent),
    };
  }

  /** "ລາຍງານຂໍ້ຜິດພາດ": every problem of every row not written (or still wrong), one line each. */
  async errorReport(organizationId: bigint, id: bigint): Promise<XlsxExport> {
    const job = await importService.load(organizationId, id);
    const rows = (await importRepository.rows(job)).map(rowItem);
    const lines = rows.flatMap((r) => reportLines(job.type, r));
    return {
      filename: `${job.code}-errors.xlsx`,
      sheets: [{ name: 'ຂໍ້ຜິດພາດ', headers: ['ແຖວ', 'ຖັນ', 'ຄ່າໃນໄຟລ໌', 'ເຫດຜົນ', 'ຄ່າທີ່ແນະນຳ'], rows: lines }],
    };
  }

  /** "ໄຟລ໌ແມ່ແບບ": the header row (required columns marked *) + a sheet explaining each column. */
  template(type: ImportType): XlsxExport {
    const fields = fieldsOf(type);
    return {
      filename: `template-${type.toLowerCase()}.xlsx`,
      sheets: [
        { name: 'ຂໍ້ມູນ', headers: fields.map((f) => (f.required ? `${f.label} *` : f.label)), rows: [] },
        {
          name: 'ຄຳອະທິບາຍ',
          headers: ['ຖັນ', 'ບັງຄັບ', 'ຮູບແບບ'],
          rows: fields.map((f) => [f.label, f.required ? 'ບັງຄັບ' : 'ບໍ່ບັງຄັບ', FIELD_NOTE_LO[f.key] ?? '']),
        },
      ],
    };
  }
}

function reportLines(type: ImportType, r: RowItem): (string | number)[][] {
  const line = (e: RowError) => [r.row_no, labelOf(type, e.field), r.data[e.field] ?? '', ERROR_LO[e.code], e.hint ?? ''];
  if (r.errors.length) return r.errors.map(line);
  if (r.outcome === 'FAILED') {
    return [[r.row_no, '', '', r.commit_error === CHANGED_SINCE_CHECK ? CHANGED_LO : `${COMMIT_FAILED_LO}: ${r.commit_error ?? ''}`, '']];
  }
  return [];
}

export const importReportService = new ImportReportService();
