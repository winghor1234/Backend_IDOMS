import type { Request } from 'express';
import { AuditAction } from '@/generated/prisma/client';
import { flushAudit, recordAudit } from '@/common/audit';
import { type AuditState, createAuditState, runWithAuditState } from '@/common/audit/audit-context';
import { AUDIT_ENTITY } from '@/common/audit/audit-entities';
import { emitDataChanged } from '@/common/realtime/data-changed';
import { logger } from '@/config/logger';
import { HANDLERS, TYPE_AREA } from '@/modules/imports/handlers';
import type { Checked } from '@/modules/imports/handlers/handler';
import { TYPE_LO } from '@/modules/imports/import.fields';
import { RESULT_LO } from '@/modules/imports/import.labels';
import { type JobRow, importRepository, type RowRow } from '@/modules/imports/import.repository';
import { CHANGED_SINCE_CHECK as CHANGED, planOf, resultOf } from '@/modules/imports/import.rules';
import { errorsOf, importService } from '@/modules/imports/import.service';
import { notifyUsers } from '@/modules/notifications/notification.service';

const PROGRESS_EVERY = 20;

type Outcome = { outcome: RowRow['outcome']; created_id?: bigint; commit_error?: string | null };

/**
 * Writes a confirmed import. The file is checked once more before the first write (data may have
 * moved since the user's check); each row is then written by its module's service in its own
 * transaction, so one failing row never undoes the others. A row whose match changed since the
 * user's decision is not written. Restart-safe: rows already carrying an outcome are not redone.
 *
 * The services' audit rows are buffered per row under the confirming request (its user and
 * device) and written straight away — the request itself has long answered. A commit resumed
 * after a restart has no request, so those rows carry no actor.
 */
export class ImportRunner {
  private readonly running = new Set<string>();

  async run(job: JobRow, req?: Request): Promise<void> {
    const key = job.id.toString();
    if (this.running.has(key)) return;
    this.running.add(key);
    const audit = req ? createAuditState(req) : null;
    try {
      await this.writeRows(job, audit);
      await this.audited(audit, () => this.finish(job));
    } catch (e) {
      logger.error({ err: e, job: job.code }, 'import commit stopped');
    } finally {
      this.running.delete(key);
    }
  }

  /** Commits a restarted server left half way. */
  async resume(): Promise<void> {
    for (const job of await importRepository.importing()) void this.run(job);
  }

  /** Runs `fn` under the request's audit buffer (if any) and writes what it recorded. */
  private async audited<T>(audit: AuditState | null, fn: () => Promise<T>): Promise<T> {
    if (!audit) return fn();
    const out = await runWithAuditState(audit, fn);
    await flushAudit(audit, 200, 0);
    return out;
  }

  private async writeRows(job: JobRow, audit: AuditState | null): Promise<void> {
    const { rows, checked } = await importService.check(job);
    const fresh = new Map(rows.map((r, i) => [r.id.toString(), checked[i]]));
    let done = rows.length - (await importRepository.pendingRows(job)).length;
    for (const row of rows) {
      if (row.outcome) continue;
      const result = await this.audited(audit, () => this.writeRow(job, row, fresh.get(row.id.toString())));
      await importRepository.updateRow(row.id, result);
      if (++done % PROGRESS_EVERY === 0) await importRepository.updateJob(job.id, { processed_rows: done });
    }
  }

  private async writeRow(job: JobRow, row: RowRow, now: Checked<unknown> | undefined): Promise<Outcome> {
    const stored = { errors: errorsOf(row.errors), duplicate_of: row.duplicate_of, action: row.action };
    if (planOf(stored) === 'skip') return { outcome: stored.errors.length ? 'FAILED' : 'SKIPPED' };
    if (!now || now.errors.length || now.value === null) return { outcome: 'FAILED', commit_error: CHANGED };
    if (now.duplicate_of !== row.duplicate_of) return { outcome: 'FAILED', commit_error: CHANGED };
    try {
      const r = await HANDLERS[job.type].commit(
        { organizationId: job.organization_id, userId: job.created_by ?? 0n, fileId: job.file_id },
        { value: now.value, action: row.action, duplicate_of: row.duplicate_of },
      );
      return { outcome: r.outcome, created_id: r.id };
    } catch (e) {
      return { outcome: 'FAILED', commit_error: (e instanceof Error ? e.message : String(e)).slice(0, 500) };
    }
  }

  private async finish(job: JobRow): Promise<void> {
    const n = await importRepository.outcomes(job.id);
    const created = n.CREATED ?? 0;
    const updated = n.UPDATED ?? 0;
    const total = created + updated + (n.SKIPPED ?? 0) + (n.FAILED ?? 0);
    const result = resultOf(created + updated, total);
    await importRepository.updateJob(job.id, {
      status: 'IMPORTED',
      result,
      processed_rows: total,
      created_rows: created,
      updated_rows: updated,
      skipped_rows: n.SKIPPED ?? 0,
      failed_rows: n.FAILED ?? 0,
      imported_rows: created + updated,
      imported_at: new Date(),
    });
    recordAudit({
      organizationId: job.organization_id,
      actor: { userId: job.created_by },
      action: AuditAction.IMPORT,
      entityType: AUDIT_ENTITY.IMPORT_JOB,
      entityId: job.id,
      entityLabel: `${job.code} ${job.file_name}`,
      after: { type: job.type, total, created, updated, skipped: n.SKIPPED ?? 0, failed: n.FAILED ?? 0 },
    });
    emitDataChanged(job.organization_id, TYPE_AREA[job.type]);
    emitDataChanged(job.organization_id, 'imports');
    if (job.created_by) {
      notifyUsers([
        {
          organizationId: job.organization_id,
          userId: job.created_by,
          type: 'import.finished',
          title: `ນຳເຂົ້າ ${job.code} — ${RESULT_LO[result]}`,
          body: `${TYPE_LO[job.type]} · ${created + updated} / ${total} ແຖວ`,
          link: `/imports/${job.id}`,
        },
      ]);
    }
  }
}

export const importRunner = new ImportRunner();
