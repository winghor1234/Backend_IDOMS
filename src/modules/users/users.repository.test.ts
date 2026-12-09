import type { Prisma } from '@/generated/prisma/client';
import { buildMemberListWhere } from '@/modules/users/users.repository';

/**
 * Unit coverage for the extracted, pure member-list `where` builder. No database:
 * it asserts the Prisma filter object produced for each filter combination. The
 * status filter must mirror the *derived* status in `users.service.toView` (PENDING,
 * global User.status, then org-scoped member.status) — that coupling is easy to regress.
 */
const notDeleted = { deleted_at: null } as const;
const ORG = 1n;
const ROLE = 42n;

/** The status/search clauses live inside `where.AND`; grab it for assertions. */
function andOf(where: Prisma.OrganizationMemberWhereInput): Prisma.OrganizationMemberWhereInput[] {
  return (where.AND as Prisma.OrganizationMemberWhereInput[] | undefined) ?? [];
}

describe('buildMemberListWhere', () => {
  it('scopes to the org and excludes soft-deleted rows by default (no AND)', () => {
    expect(buildMemberListWhere(ORG, {}, notDeleted)).toEqual({
      organization_id: ORG,
      deleted_at: null,
    });
  });

  it('PENDING filters to not-yet-accepted members and adds no status/user filter', () => {
    const and = andOf(buildMemberListWhere(ORG, { status: 'PENDING' }, notDeleted));
    expect(and).toContainEqual({ accepted_at: null });
    expect(and).toHaveLength(1);
  });

  it('ACTIVE requires accepted + global User.status ACTIVE + org member.status ACTIVE', () => {
    const and = andOf(buildMemberListWhere(ORG, { status: 'ACTIVE' }, notDeleted));
    expect(and).toContainEqual({ accepted_at: { not: null } });
    expect(and).toContainEqual({ user: { status: 'ACTIVE' }, status: 'ACTIVE' });
  });

  it('INACTIVE/SUSPENDED match a global lock OR the org-scoped member status', () => {
    const and = andOf(buildMemberListWhere(ORG, { status: 'SUSPENDED' }, notDeleted));
    expect(and).toContainEqual({ accepted_at: { not: null } });
    expect(and).toContainEqual({
      OR: [
        { user: { status: 'SUSPENDED' } },
        { AND: [{ user: { status: 'ACTIVE' } }, { status: 'SUSPENDED' }] },
      ],
    });
  });

  it('role_id adds a top-level role filter', () => {
    expect(buildMemberListWhere(ORG, { role_id: ROLE }, notDeleted).role_id).toBe(ROLE);
  });

  it('q searches name OR email OR username (case-insensitive) via a nested user where', () => {
    const and = andOf(buildMemberListWhere(ORG, { q: 'ann' }, notDeleted));
    expect(and).toContainEqual({
      user: {
        OR: [
          { name: { contains: 'ann', mode: 'insensitive' } },
          { email: { contains: 'ann', mode: 'insensitive' } },
          { username: { contains: 'ann', mode: 'insensitive' } },
        ],
      },
    });
  });


  it('combines q + status + role_id', () => {
    const where = buildMemberListWhere(
      ORG,
      { q: 'bob', status: 'ACTIVE', role_id: ROLE },
      notDeleted,
    );
    expect(where.role_id).toBe(ROLE);
    const and = andOf(where);
    expect(and).toContainEqual({ accepted_at: { not: null } });
    expect(and.some((c) => 'user' in c && 'OR' in (c.user as object))).toBe(true);
  });
});

describe('buildMemberListWhere · attention filters', () => {
  const NOW = new Date('2026-12-09T00:00:00Z');

  it('mfa_off = accepted, active members without 2FA', () => {
    const and = andOf(buildMemberListWhere(ORG, { attention: 'mfa_off' }, notDeleted, NOW));
    expect(and).toEqual([
      { accepted_at: { not: null }, status: 'ACTIVE', user: { status: 'ACTIVE', mfa_enabled: false } },
    ]);
  });

  it('invite_expired = unaccepted invites whose link ran out', () => {
    const and = andOf(buildMemberListWhere(ORG, { attention: 'invite_expired' }, notDeleted, NOW));
    expect(and).toEqual([{ accepted_at: null, invitation_expires_at: { lt: NOW } }]);
  });
});
