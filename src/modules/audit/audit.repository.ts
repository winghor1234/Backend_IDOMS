import { BaseRepository } from '@/infra/prisma';

/**
 * Audit repository stub.
 *
 * The Python backend reads a shared `AuditLog` Prisma model that is NOT present in
 * this Node schema yet. Until the `AuditLog` model is ported and `prisma generate`
 * is re-run, all methods return empty/zero results so the endpoints still return the
 * correct envelope shape expected by the frontend.
 *
 * When `AuditLog` is added to `prisma/schema.prisma`, replace the stub bodies below
 * with real `this.db.auditLog.*` calls (the accessor will be `auditLog` in camelCase).
 */
export class AuditRepository extends BaseRepository {
   
  async list(_orgId: bigint, _opts: {
    limit: number;
    offset: number;
    action?: string;
    entityType?: string;
    entityId?: string;
    userId?: bigint;
    dateFrom?: Date;
    dateTo?: Date;
  }): Promise<[never[], number]> {
    // STUB: AuditLog model not yet in schema.
    return [[], 0];
  }

   
  async stats(_orgId: bigint): Promise<{ total: number; last_24h: number; last_7d: number }> {
    // STUB: AuditLog model not yet in schema.
    return { total: 0, last_24h: 0, last_7d: 0 };
  }
}

export const auditRepository = new AuditRepository();
