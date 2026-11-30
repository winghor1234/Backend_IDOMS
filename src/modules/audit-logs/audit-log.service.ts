import type { AuditLog } from '@/generated/prisma/client';
import { type AuditLogRepository, auditLogRepository } from '@/modules/audit-logs/audit-log.repository';
import type { ListAuditLogsQuery } from '@/modules/audit-logs/audit-log.schema';
import type { AuditLogView } from '@/modules/audit-logs/audit-log.types';

/** `actor_user_id` is exposed as `user_id` — see the note on `AuditLogView`. */
function toView(log: AuditLog): AuditLogView {
  return {
    id: log.id,
    action: log.action,
    entity_type: log.entity_type,
    entity_id: log.entity_id,
    organization_id: log.organization_id,
    user_id: log.actor_user_id,
    is_staff_action: log.is_staff_action,
    request_id: log.request_id,
    ip: log.ip,
    user_agent: log.user_agent,
    http_method: log.http_method,
    endpoint_path: log.endpoint_path,
    status_code: log.status_code,
    duration_ms: log.duration_ms,
    old_value: log.old_value ?? null,
    new_value: log.new_value ?? null,
    created_at: log.created_at.toISOString(),
  };
}

/** Cross-org, read-only audit trail for the platform console. Paging lives in the repository. */
export class AuditLogService {
  constructor(private readonly repo: AuditLogRepository = auditLogRepository) {}

  async list(params: ListAuditLogsQuery): Promise<AuditLogView[]> {
    const rows = await this.repo.list({
      limit: params.limit,
      offset: params.offset,
      action: params.action,
      entity_type: params.entity_type,
      user_id: params.user_id,
      date_from: params.date_from,
      date_to: params.date_to,
    });
    return rows.map(toView);
  }
}

export const auditLogService = new AuditLogService();
