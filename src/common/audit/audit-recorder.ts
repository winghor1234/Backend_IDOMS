import type { Request } from 'express';
import { AuditAction, AuditActorType, AuditSeverity } from '@/generated/prisma/client';
import { logger } from '@/config/logger';
import {
  type AuditState,
  getAuditState,
  getRequestMetaCached,
  takeAuditRows,
} from '@/common/audit/audit-context';
import { diffRecords, isReversible } from '@/common/audit/audit-diff';
import { redactRecord, redactValue } from '@/common/audit/audit-redact';
import { auditWriteRepository } from '@/common/audit/audit.repository';
import type {
  AuditActorSnapshot,
  AuditRecordInput,
  FieldChange,
  PendingAuditRow,
} from '@/common/audit/audit.types';

/**
 * How much attention an action deserves when the call site doesn't say.
 *
 * Permission changes outrank deletions: a deleted table is annoying and visible, whereas
 * someone quietly gaining the right to void orders is neither, and is the thing an owner
 * most needs surfaced.
 */
const DEFAULT_SEVERITY: Partial<Record<AuditAction, AuditSeverity>> = {
  [AuditAction.PERMISSION_GRANT]: AuditSeverity.CRITICAL,
  [AuditAction.PERMISSION_REVOKE]: AuditSeverity.CRITICAL,
  [AuditAction.DELETE]: AuditSeverity.WARNING,
  [AuditAction.VOID]: AuditSeverity.WARNING,
  // A guest cancelling inside their own window is routine, not a red flag — NOTICE, not WARNING.
  // A cancellation staff approved after the window still lands here; the summary says which.
  [AuditAction.CANCEL]: AuditSeverity.NOTICE,
  [AuditAction.REFUND]: AuditSeverity.WARNING,
  [AuditAction.ARCHIVE]: AuditSeverity.WARNING,
  [AuditAction.LOGIN_FAILED]: AuditSeverity.NOTICE,
  [AuditAction.EXPORT]: AuditSeverity.NOTICE,
};

/**
 * Resolve who is acting from the request, falling back to SYSTEM when nobody is.
 *
 * `override` never outranks the identity the request itself proves. On an authenticated request
 * it is honoured only when it names that same user — someone acting on their own account from a
 * self-scoped route — so it cannot attribute a row to anybody else. Otherwise it is consulted only
 * when the request carries no identity at all: sign-in, where the caller is still anonymous at
 * the moment the row is written.
 */
function actorOf(
  req: Request | undefined,
  override?: AuditRecordInput['actor'],
): AuditActorSnapshot {
  const ctx = req?.authContext;
  if (ctx) {
    return {
      type: AuditActorType.USER,
      userId: ctx.user.id,
      // The username stands in for a missing name — a username-only staff member would
      // otherwise be a blank actor on every row they write (they have no email either).
      name: ctx.user.name?.trim() || ctx.user.username || null,
      email: ctx.user.email,
      role: null, // filled at flush time from membership.role_id
      sessionId: req?.auth?.sid ?? null,
      isStaff: false,
    };
  }
  // Authenticated, no org context, and the call site names the signed-in user: a person changing
  // their OWN account on a self-scoped route (`/me/*`, passkeys), which runs `authGuard` alone.
  // Checked before the staff inference below, which would record their change as a nameless
  // platform-staff action. A call that names nobody, or somebody else, still falls through to it.
  if (req?.auth && override && override.userId === req.auth.userId) {
    return {
      type: AuditActorType.USER,
      userId: req.auth.userId,
      name: override.name?.trim() || null,
      email: override.email ?? null,
      role: null, // no membership is loaded on these routes, so there is no role to resolve
      // The request's own session: the override may name the person, not move the session.
      sessionId: req.auth.sid ?? null,
      isStaff: false,
    };
  }
  // Authenticated but no org context = platform staff acting across orgs.
  if (req?.auth) {
    return {
      type: AuditActorType.STAFF,
      userId: req.auth.userId,
      name: null,
      email: null,
      role: null,
      sessionId: req.auth.sid ?? null,
      isStaff: true,
    };
  }
  // Nobody on the request. A call site that knows who it is (sign-in) can say so.
  if (override) {
    return {
      type: AuditActorType.USER,
      userId: override.userId,
      name: override.name?.trim() || null,
      email: override.email ?? null,
      role: null,
      sessionId: override.sessionId ?? null,
      isStaff: false,
    };
  }
  return {
    type: AuditActorType.SYSTEM,
    userId: null,
    name: null,
    email: null,
    role: null,
    sessionId: null,
    isStaff: false,
  };
}

function entityIdOf(value: AuditRecordInput['entityId']): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'bigint' ? value.toString() : String(value);
}

/** A numeric `branch_id` named by the route itself: `/branches/:branchId/…`, `?branch_id=`, or the body. */
function branchFromRequest(req: Request | undefined): bigint | null {
  if (!req) return null;
  const sources: Array<Record<string, unknown> | undefined> = [
    req.params as Record<string, unknown> | undefined,
    req.query as Record<string, unknown> | undefined,
    (typeof req.body === 'object' && req.body !== null ? req.body : undefined) as
      | Record<string, unknown>
      | undefined,
  ];
  for (const source of sources) {
    for (const key of ['branchId', 'branch_id']) {
      const raw = source?.[key];
      if (typeof raw === 'bigint') return raw;
      if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return BigInt(raw);
      if (typeof raw === 'string' && /^\d+$/.test(raw)) {
        const value = BigInt(raw);
        // 0 is the org-wide sentinel used by the settings stores, not a real branch.
        if (value > 0n) return value;
      }
    }
  }
  return null;
}

/**
 * Record one change.
 *
 * Buffered, never written inline: this is called from the middle of a request, and an
 * audit insert must not add latency to it, hold a row lock alongside it, or fail it.
 * The buffer is flushed once the response has been sent.
 *
 * Outside a request (a cron job, a seed) there is no buffer, so the row is written
 * immediately and `organizationId` must be supplied by the caller.
 *
 * Never throws. A change that happened but wasn't recorded is bad; a change that was
 * rolled back *because* recording it failed is worse.
 */
export function recordAudit(input: AuditRecordInput): void {
  try {
    const state = getAuditState();
    const req = state?.req;
    const actor = actorOf(req, input.actor);

    const changes: FieldChange[] =
      input.changes ?? (input.before || input.after ? diffRecords(input.before, input.after) : []);

    // An UPDATE that changed nothing is noise — the user opened a form and saved it.
    if (input.action === AuditAction.UPDATE && changes.length === 0 && !input.summaryKey) return;

    // One `requestMeta` per REQUEST, not per row — see `getRequestMetaCached`.
    const meta = state ? getRequestMetaCached(state) : null;
    const organizationId = req?.authContext?.organization.id ?? input.organizationId ?? null;

    const row: PendingAuditRow = {
      organization_id: organizationId,
      // What the call site said, else the branch the ROUTE itself names. Deliberately
      // never the member's `default_branch_id`: an owner editing an org-wide price would
      // then be recorded as having changed it "at Branch 2", and that lie is load-bearing —
      // `buildActivityWhere` filters branch-scoped readers on this column, so a wrong
      // branch both misreports and mis-hides. Genuinely org-level rows stay null and read
      // as "Whole organization".
      branch_id: input.branchId ?? branchFromRequest(req),
      actor_type: actor.type,
      actor_user_id: actor.userId,
      actor_name: actor.name,
      actor_email: actor.email,
      actor_role: null,
      session_id: actor.sessionId,
      is_staff_action: actor.isStaff,
      action: input.action,
      severity: input.severity ?? DEFAULT_SEVERITY[input.action] ?? AuditSeverity.INFO,
      entity_type: input.entityType,
      entity_id: entityIdOf(input.entityId),
      entity_label: input.entityLabel?.trim() || null,
      summary_key: input.summaryKey ?? null,
      summary_params: input.summaryParams ? redactValue(input.summaryParams) : null,
      changes: changes.length > 0 ? changes : null,
      old_value: redactRecord(input.before),
      new_value: redactRecord(input.after),
      is_reversible: input.reversible ?? (input.action === AuditAction.UPDATE && isReversible(changes)),
      // `req.id` is typed ReqId (string | number) by pino-http; the column is text.
      request_id: req?.id != null ? String(req.id) : null,
      ip: meta?.ipAddress ?? null,
      // Kept raw as well as parsed: it is BOTH the forensic record and the source the
      // read path re-derives browser/OS/engine from for rows written before these
      // columns existed. `ip_version`/`network_type` are not stored for the same reason —
      // they are total functions of `ip`, on the fastest-growing table in the product.
      user_agent: meta?.userAgent?.slice(0, 512) ?? null,
      http_method: req?.method ?? null,
      endpoint_path: req?.originalUrl?.split('?')[0]?.slice(0, 512) ?? null,
      device_label: meta?.deviceLabel?.slice(0, 96) ?? null,
      device_type: meta?.deviceType ?? null,
      country_code: meta?.countryCode ?? null,
      region: meta?.region?.slice(0, 96) ?? null,
      city: meta?.city?.slice(0, 96) ?? null,
      client_app: meta?.clientApp ?? null,
      client_version: meta?.clientVersion?.slice(0, 32) ?? null,
      created_at: new Date(),
      _roleId: req?.authContext?.membership.role_id ?? null,
    };

    if (state) {
      state.rows.push(row);
      return;
    }
    // No request context — a job or a seed. Write straight through.
    void auditWriteRepository
      .appendMany([row])
      .catch((err) => logger.warn({ err }, 'audit: out-of-request write failed'));
  } catch (err) {
    logger.warn({ err }, 'audit: failed to buffer a change');
  }
}

/**
 * Write everything buffered during this request. Called from the audit middleware once
 * the response has finished, so a slow insert costs the caller nothing and a failed one
 * cannot turn a successful action into an error.
 */
export async function flushAudit(state: AuditState, statusCode: number, durationMs: number): Promise<void> {
  const rows = takeAuditRows(state);
  if (rows.length === 0) return;

  try {
    // Role names are resolved here, not at record time, so the lookup lands after the
    // response rather than inside the transaction the caller was running.
    const roleIds = rows.map((r) => r._roleId).filter((id): id is bigint => id !== null && id !== undefined);
    const names = await auditWriteRepository.roleNames(roleIds);

    for (const row of rows) {
      row.status_code = statusCode;
      row.duration_ms = durationMs;
      if (row._roleId) row.actor_role = names.get(row._roleId.toString()) ?? null;
    }

    await auditWriteRepository.appendMany(rows);
  } catch (err) {
    // The actions themselves already succeeded and the response is already sent. Losing
    // the audit rows is the least-bad outcome available at this point; log loudly.
    logger.error({ err, count: rows.length }, 'audit: flush failed, change history rows lost');
  }
}
