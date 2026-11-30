import type { AuditAction } from '@/generated/prisma/client';

/**
 * The audit-log row returned by the audit-logs feature. A superset of the admin portal's
 * `PlatformAuditLog` (id / action / entity_type / entity_id / user_id / created_at) plus the
 * full request + diff metadata, so a row can be expanded in the UI without another round-trip.
 */
export interface AuditLogView {
  id: bigint;
  action: AuditAction;
  entity_type: string;
  entity_id: string | null;
  /** Which org the row belongs to — `null` for platform-level actions. The listing is
   * cross-org (see `audit-logs.routes.ts`), so this is how a row is attributed. */
  organization_id: bigint | null;
  /**
   * Still `user_id` on the wire even though the column is now `actor_user_id`: the
   * platform console reads this exact key, and renaming a field the client already
   * consumes buys nothing here.
   */
  user_id: bigint | null;
  is_staff_action: boolean;
  request_id: string | null;
  ip: string | null;
  user_agent: string | null;
  http_method: string | null;
  endpoint_path: string | null;
  status_code: number | null;
  duration_ms: number | null;
  old_value: unknown;
  new_value: unknown;
  created_at: string;
}
