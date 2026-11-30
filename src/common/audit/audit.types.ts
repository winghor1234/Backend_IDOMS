import type { AuditAction, AuditActorType, AuditSeverity } from '@/generated/prisma/client';

/**
 * One changed field, already redacted. This — not the full row snapshot — is what the
 * Activity UI renders, so the shape is deliberately tiny and JSON-safe.
 */
export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

/** Who did it, snapshotted at the moment of the change. */
export interface AuditActorSnapshot {
  type: AuditActorType;
  userId: bigint | null;
  name: string | null;
  email: string | null;
  /** Role NAME as it read at the time, not a role_id — see the AuditLog model comment. */
  role: string | null;
  sessionId: bigint | null;
  isStaff: boolean;
}

/**
 * What a service passes to `recordAudit`. Everything about the request — actor, ip,
 * endpoint, timing — is filled in from the ambient request context, so a call site only
 * describes the *domain* change.
 */
export interface AuditRecordInput {
  action: AuditAction;
  /** Registry key, e.g. `org_currency`. Use `AUDIT_ENTITY` rather than a bare string. */
  entityType: string;
  entityId?: bigint | string | null;
  /** Human name at the time — "Thai Baht". Survives rename and delete. */
  entityLabel?: string | null;
  severity?: AuditSeverity;
  branchId?: bigint | null;

  /**
   * The row before and after. The recorder diffs and redacts these; pass them and let
   * it work out `changes`, rather than building a diff at the call site.
   */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /** Pre-built diff, for changes that aren't a plain row edit (e.g. permission grants). */
  changes?: FieldChange[] | null;

  /** i18n key + params. Never a baked sentence — the portal ships 5 languages. */
  summaryKey?: string | null;
  summaryParams?: Record<string, unknown> | null;

  /** Whether Activity may offer "change it back". Defaults to false. */
  reversible?: boolean;

  /**
   * The org, for rows written without an org context: jobs and seeds, sign-in, and self-scoped
   * routes (`/me/*`), whose `authGuard` loads none. When the request has an org context, that
   * wins and this is ignored.
   */
  organizationId?: bigint | null;

  /**
   * Who acted, when the request cannot say.
   *
   * `actorOf` normally reads `req.authContext` (a user) or `req.auth` (platform staff). Two cases
   * need saying here instead:
   * - Sign-in, where the caller is anonymous until the moment the row is written. A LOGIN row
   *   would otherwise be attributed to SYSTEM with no name — the opposite of the fact it records.
   * - Self-scoped routes (`/me/*`, passkeys) run `authGuard` alone: `req.auth` with no org context,
   *   which on its own reads as platform staff. Naming the signed-in user here records them acting
   *   on their own account instead.
   *
   * Never outranks the request's own identity: ignored once an org context is loaded, and on an
   * authenticated request honoured only when it names that same user, so it cannot spoof anyone.
   */
  actor?: {
    userId: bigint | null;
    name?: string | null;
    email?: string | null;
    sessionId?: bigint | null;
  } | null;
}

/** A row assembled and waiting for the response to finish. */
export interface PendingAuditRow {
  organization_id: bigint | null;
  branch_id: bigint | null;
  actor_type: AuditActorType;
  actor_user_id: bigint | null;
  actor_name: string | null;
  actor_email: string | null;
  actor_role: string | null;
  session_id: bigint | null;
  is_staff_action: boolean;
  action: AuditAction;
  severity: AuditSeverity;
  entity_type: string;
  entity_id: string | null;
  entity_label: string | null;
  summary_key: string | null;
  summary_params: unknown;
  changes: unknown;
  old_value: unknown;
  new_value: unknown;
  is_reversible: boolean;
  request_id: string | null;
  ip: string | null;
  user_agent: string | null;
  http_method: string | null;
  endpoint_path: string | null;
  /** Needs the client hints, so it cannot be re-derived from `user_agent` on read. */
  device_label: string | null;
  device_type: string | null;
  /** Only ever what the edge already resolved — we never run our own lookup. */
  country_code: string | null;
  region: string | null;
  city: string | null;
  client_app: string | null;
  client_version: string | null;
  created_at: Date;
  /** Filled at flush time, once the response status and duration are known. */
  status_code?: number | null;
  duration_ms?: number | null;
  /** Not persisted — used at flush time to resolve the role name in one query. */
  _roleId?: bigint | null;
}
