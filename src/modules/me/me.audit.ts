import { AuditAction, AuditSeverity, type User } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { userLabel } from '@/common/utils/user-label';

type AccountHolder = Pick<User, 'id' | 'name' | 'username' | 'email'>;

/**
 * One audit row for a change a person made to their OWN account: password, sign-in details,
 * email, two-factor.
 *
 * The `/me` routes run `authGuard` alone, so no org context is loaded, and on its own the
 * recorder reads "signed in, no org context" as platform staff — a nameless staff action in no
 * org's Activity. Both halves of the fix have to be said here, because the request cannot:
 * - `actor` names the account holder. On a signed-in request the recorder honours an actor only
 *   when it IS the signed-in user, so this cannot put a row on anybody else.
 * - `organizationId` is the org the person is signed in to (the token's `org_id`), so the change
 *   shows in that org's Activity. Null for a token with no org — platform staff in the console,
 *   or someone with no membership left — whose rows only the console's cross-org trail shows.
 *
 * `user` is the account as it was when the person acted, because the actor is who they were at
 * that moment. `updated`, when the change moves the label, is the account as it reads afterwards;
 * the admin-side rows in `users.service.ts` label the same way.
 */
export function recordSelfAudit(input: {
  user: AccountHolder;
  updated?: AccountHolder;
  organizationId: bigint | null;
  before?: Record<string, unknown>;
  after: Record<string, unknown>;
  severity?: AuditSeverity;
}): void {
  const { user } = input;
  recordAudit({
    action: AuditAction.UPDATE,
    severity: input.severity ?? AuditSeverity.NOTICE,
    entityType: AUDIT_ENTITY.USER,
    entityId: user.id,
    entityLabel: userLabel(input.updated ?? user),
    organizationId: input.organizationId,
    // The username stands in for a missing name, as it does for every other actor.
    actor: { userId: user.id, name: user.name?.trim() || user.username, email: user.email },
    before: input.before,
    after: input.after,
  });
}
