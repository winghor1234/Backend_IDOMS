import { recordAudit } from '@/common/audit';
import { AuditAction } from '@/generated/prisma/client';
import type { ImportResult } from './types';

/**
 * Record that an import ran.
 *
 * ONE row per import, not one per record. A 400-row spreadsheet writing 400 audit rows would
 * bury every other change in the org's history under a single paste — and the question an owner
 * actually asks is "who bulk-loaded this, and how much did it touch", which the counts answer.
 * The per-record trail already exists: each row's own create/update writes its own entry.
 *
 * `AuditAction.IMPORT` had no call site anywhere in the codebase, so the Activity page offered
 * an Import filter that could never match a row. Same for EXPORT — see `recordExportAudit`.
 *
 * Nothing is recorded when an import changed nothing (every row failed validation): that is a
 * rejected paste, not a change to the org's data.
 */
export function recordImportAudit(entityType: string, result: ImportResult): void {
  if (result.created_count === 0 && result.updated_count === 0) return;
  recordAudit({
    action: AuditAction.IMPORT,
    entityType,
    entityId: null,
    branchId: null,
    after: {
      created: result.created_count,
      updated: result.updated_count,
      failed: result.failed_count,
      total: result.total,
    },
  });
}

/**
 * Record that data left the building.
 *
 * `DEFAULT_SEVERITY` in the recorder already maps `EXPORT → NOTICE`, which is the giveaway that
 * this was designed and then never wired: someone decided an export deserves more attention than
 * a routine edit, and no call site was ever added to act on it. An export is the one action that
 * copies customer and sales data somewhere the org can no longer see, so it is worth a row.
 */
export function recordExportAudit(
  entityType: string,
  detail?: Record<string, unknown>,
): void {
  recordAudit({
    action: AuditAction.EXPORT,
    entityType,
    entityId: null,
    branchId: null,
    after: detail ?? null,
  });
}
