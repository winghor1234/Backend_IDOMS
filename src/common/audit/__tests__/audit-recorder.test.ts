import type { Request } from 'express';
import { AuditAction, AuditActorType } from '@/generated/prisma/client';
import {
  type AuditRecordInput,
  type PendingAuditRow,
  createAuditState,
  recordAudit,
  runWithAuditState,
  takeAuditRows,
} from '@/common/audit';

/**
 * Who the recorder says acted, decided from what the request carries.
 *
 * Four callers have to come out differently: an org member (auth context loaded); platform staff
 * (signed in, no org context); a person changing their OWN account on a self-scoped route such as
 * `/me` (also signed in with no org context, but naming themselves as the actor); and sign-in,
 * where nobody is signed in yet. The third used to read as the second, so a member changing
 * their own password was filed as a nameless staff action that no org could see.
 */

const USER_ID = 7n;
const ORG_ID = 2n;
const SESSION_ID = 40n;

/** What `authGuard` leaves on a request: the verified token, and no org context. */
const SIGNED_IN = { userId: USER_ID, orgId: ORG_ID, sid: SESSION_ID };

function fakeRequest(extra: Record<string, unknown> = {}): Request {
  return { get: () => undefined, ...extra } as unknown as Request;
}

/** Record one change inside a request and hand back the row it buffered. */
function recordIn(req: Request, input: Partial<AuditRecordInput> = {}): PendingAuditRow {
  const state = createAuditState(req);
  runWithAuditState(state, () =>
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: 'user',
      entityId: USER_ID,
      after: { action: 'password_changed' },
      ...input,
    }),
  );
  const rows = takeAuditRows(state);
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

describe('recordAudit — who acted', () => {
  it('reads an org member off the auth context, whatever actor or org the call site names', () => {
    const req = fakeRequest({
      auth: SIGNED_IN,
      authContext: {
        user: { id: USER_ID, name: 'Noy', username: 'noy', email: 'noy@demo.test' },
        organization: { id: ORG_ID },
        membership: { role_id: 3n },
      },
    });
    const row = recordIn(req, {
      actor: { userId: 99n, name: 'Someone else' },
      organizationId: 50n,
    });
    expect(row).toMatchObject({
      actor_type: AuditActorType.USER,
      actor_user_id: USER_ID,
      actor_name: 'Noy',
      organization_id: ORG_ID,
      session_id: SESSION_ID,
      is_staff_action: false,
      _roleId: 3n,
    });
  });

  it('still reads a signed-in request with no org context and no actor as platform staff', () => {
    const row = recordIn(fakeRequest({ auth: { userId: USER_ID, orgId: null, sid: SESSION_ID } }));
    expect(row).toMatchObject({
      actor_type: AuditActorType.STAFF,
      actor_user_id: USER_ID,
      actor_name: null,
      organization_id: null,
      is_staff_action: true,
    });
  });

  it('records a person acting on their own account when the call site names the signed-in user', () => {
    const row = recordIn(fakeRequest({ auth: SIGNED_IN }), {
      actor: { userId: USER_ID, name: ' Noy ', email: 'noy@demo.test' },
      organizationId: ORG_ID,
    });
    expect(row).toMatchObject({
      actor_type: AuditActorType.USER,
      actor_user_id: USER_ID,
      actor_name: 'Noy',
      actor_email: 'noy@demo.test',
      session_id: SESSION_ID,
      organization_id: ORG_ID,
      is_staff_action: false,
    });
  });

  it('ignores an actor naming anybody else on a signed-in request — it cannot spoof one', () => {
    const row = recordIn(fakeRequest({ auth: SIGNED_IN }), {
      actor: { userId: 99n, name: 'Someone else', email: 'else@demo.test' },
    });
    expect(row).toMatchObject({
      actor_type: AuditActorType.STAFF,
      actor_user_id: USER_ID,
      actor_name: null,
      actor_email: null,
      is_staff_action: true,
    });
  });

  it("keeps the request's own session when a self-naming actor offers another", () => {
    const row = recordIn(fakeRequest({ auth: SIGNED_IN }), {
      actor: { userId: USER_ID, sessionId: 999n },
    });
    expect(row.session_id).toBe(SESSION_ID);
  });

  it('takes the actor as given when nobody is signed in yet (sign-in)', () => {
    const row = recordIn(fakeRequest(), {
      actor: { userId: USER_ID, name: 'Noy', sessionId: 41n },
      organizationId: ORG_ID,
    });
    expect(row).toMatchObject({
      actor_type: AuditActorType.USER,
      actor_user_id: USER_ID,
      session_id: 41n,
      organization_id: ORG_ID,
      is_staff_action: false,
    });
  });
});
