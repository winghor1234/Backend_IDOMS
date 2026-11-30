import { ok, paginated, type Envelope, type PageData } from '@/common/http/envelope';
import { toOffset } from '@/common/http/page-query';
import { auditRepository, type AuditRepository } from './audit.repository';
import type { AuditListQuery } from './audit.schema';
import type { AuditItem, AuditStats } from './audit.types';

/**
 * Modules audit service.
 *
 * The data source is a shared `AuditLog` Prisma model filtered to modules
 * `entity_type` values. That model is not yet present in the Node schema, so the
 * repository returns stubs — the envelope shapes are correct for the frontend.
 */
export class AuditService {
  constructor(private readonly repo: AuditRepository = auditRepository) {}

  async list(orgId: bigint, q: AuditListQuery): Promise<Envelope<PageData<AuditItem>>> {
    const dateFrom = q.date_from ? new Date(q.date_from) : undefined;
    const dateTo = q.date_to ? new Date(q.date_to) : undefined;

    const [rows, total] = await this.repo.list(orgId, {
      limit: q.limit,
      offset: toOffset(q.page, q.limit),
      action: q.action,
      entityType: q.entity_type,
      entityId: q.entity_id,
      userId: q.user_id,
      dateFrom,
      dateTo,
    });

    const items: AuditItem[] = rows.map((r: never) => this.toItem(r));
    return paginated(items, total, q.page, q.limit, 'Audit log retrieved');
  }

  async stats(orgId: bigint): Promise<Envelope<AuditStats>> {
    const base = await this.repo.stats(orgId);
    const data: AuditStats = {
      total: base.total,
      last_24h: base.last_24h,
      last_7d: base.last_7d,
      actions: {},
      entity_types: {},
    };
    return ok(data, 'Audit stats retrieved');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toItem(row: any): AuditItem {
    return {
      id: row.id as bigint,
      action: row.action as string,
      entity_type: row.entity_type as string,
      entity_id: (row.entity_id as string | null) ?? null,
      user: row.user
        ? {
            id: row.user.id as bigint,
            name: (row.user.name as string | null) ?? null,
            email: (row.user.email as string | null) ?? null,
          }
        : null,
      old_value: row.old_value ?? null,
      new_value: row.new_value ?? null,
      request_id: (row.request_id as string | null) ?? null,
      ip: (row.ip as string | null) ?? null,
      created_at: row.created_at instanceof Date
        ? row.created_at.toISOString()
        : (row.created_at as string),
    };
  }
}

export const auditService = new AuditService();
