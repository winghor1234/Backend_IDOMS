import type { AuditAction, AuditLog, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

export interface AuditLogFilters {
  limit: number;
  offset: number;
  action?: AuditAction;
  entity_type?: string;
  user_id?: bigint;
  date_from?: Date;
  date_to?: Date;
}

/**
 * Build the Prisma `where` for an audit-log listing. Pure + exported so the filter matrix
 * (the exact-match fields + the created_at range) can be unit-tested without a database.
 * No `organization_id`: the platform console's audit trail is cross-org by design.
 */
export function buildAuditLogWhere(f: AuditLogFilters): Prisma.AuditLogWhereInput {
  const hasRange = Boolean(f.date_from || f.date_to);
  return {
    // No `deleted_at` filter: `audit_log` is append-only and has no such column. A
    // history you can soft-delete answers none of the questions it exists to answer.
    ...(f.action ? { action: f.action } : {}),
    ...(f.entity_type ? { entity_type: f.entity_type } : {}),
    ...(f.user_id ? { actor_user_id: f.user_id } : {}),
    ...(hasRange
      ? {
          created_at: {
            ...(f.date_from ? { gte: f.date_from } : {}),
            ...(f.date_to ? { lte: f.date_to } : {}),
          },
        }
      : {}),
  };
}

/** Audit logs are read-only and cross-org; writes happen elsewhere in the request pipeline. */
export class AuditLogRepository extends BaseRepository {
  list(filters: AuditLogFilters): Promise<AuditLog[]> {
    return this.db.auditLog.findMany({
      where: buildAuditLogWhere(filters),
      orderBy: { created_at: 'desc' },
      take: filters.limit,
      skip: filters.offset,
    });
  }
}

export const auditLogRepository = new AuditLogRepository();
