import { describe, expect, it } from '@jest/globals';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { buildActivityWhere } from '@/modules/system/activity/activity.repository';
import { listActivityQuery } from '@/modules/system/activity/activity.schema';

const ORG = 1n;

describe('buildActivityWhere', () => {
  it('always scopes to the organization', () => {
    expect(buildActivityWhere({ organizationId: ORG })).toEqual({ organization_id: ORG });
  });

  it('never filters on deleted_at — the table is append-only', () => {
    expect(buildActivityWhere({ organizationId: ORG })).not.toHaveProperty('deleted_at');
  });

  it('applies a branch filter when the caller is scoped', () => {
    const where = buildActivityWhere({ organizationId: ORG, branchIn: { in: [2n, 3n] } });
    expect(where.branch_id).toEqual({ in: [2n, 3n] });
  });

  it('lets a scoped caller see org-level rows alongside their branches', () => {
    // Most of the audit trail carries no branch (roles, settings, catalog). A bare
    // `branch_id IN (…)` never matches NULL, so without this the page is empty for
    // everyone but the Owner.
    const where = buildActivityWhere({ organizationId: ORG, branchIn: { in: [2n, 3n] }, includeOrgLevel: true });
    expect(where.branch_id).toBeUndefined();
    expect(where.AND).toEqual([{ OR: [{ branch_id: { in: [2n, 3n] } }, { branch_id: null }] }]);
  });

  it('keeps the branch widening clear of the free-text OR', () => {
    // Both want an OR; if the branch one took the top-level `OR` key it would silently
    // replace the search, and the page would return rows that match neither filter.
    const where = buildActivityWhere({
      organizationId: ORG,
      branchIn: { in: [2n] },
      includeOrgLevel: true,
      q: 'latte',
    });
    expect(where.OR).toHaveLength(4);
    expect(where.AND).toHaveLength(1);
  });

  it('does not widen when a specific branch was requested', () => {
    // "Show me Branch 2" means Branch 2 — not Branch 2 plus everything unbranched.
    const where = buildActivityWhere({ organizationId: ORG, branchIn: 2n });
    expect(where.branch_id).toBe(2n);
    expect(where.AND).toBeUndefined();
  });

  it('omits the branch filter entirely for an unscoped owner', () => {
    // `undefined` must mean "no filter", not "branch_id IS NULL" — an owner has to see
    // rows that carry a branch as well as ones that don't.
    expect(buildActivityWhere({ organizationId: ORG, branchIn: undefined })).not.toHaveProperty('branch_id');
  });

  it('turns a free-text query into a search across actor and record', () => {
    const where = buildActivityWhere({ organizationId: ORG, q: 'baht' });
    expect(where.OR).toHaveLength(4);
    expect(where.OR).toContainEqual({ entity_label: { contains: 'baht', mode: 'insensitive' } });
  });

  it('builds a half-open range when only one bound is given', () => {
    const from = new Date('2026-07-01');
    expect(buildActivityWhere({ organizationId: ORG, dateFrom: from }).created_at).toEqual({ gte: from });
  });
});

describe('listActivityQuery', () => {
  it('parses comma-separated actions', () => {
    // Repeated keys would be collapsed by the hpp guard, so multi-value filters are CSV.
    const parsed = listActivityQuery.parse({ action: 'CREATE,UPDATE' });
    expect(parsed.action).toEqual([AuditAction.CREATE, AuditAction.UPDATE]);
  });

  it('drops unknown values rather than 400ing the whole list', () => {
    const parsed = listActivityQuery.parse({ action: 'CREATE,NONSENSE' });
    expect(parsed.action).toEqual([AuditAction.CREATE]);
  });

  it('treats an all-unknown filter as no filter', () => {
    expect(listActivityQuery.parse({ action: 'NONSENSE' }).action).toBeUndefined();
  });

  it('de-duplicates repeated values', () => {
    expect(listActivityQuery.parse({ severity: 'INFO,INFO,CRITICAL' }).severity).toEqual([
      AuditSeverity.INFO,
      AuditSeverity.CRITICAL,
    ]);
  });

  it('parses comma-separated actor ids as bigints', () => {
    expect(listActivityQuery.parse({ actor_id: '3,7' }).actor_id).toEqual([3n, 7n]);
  });

  it('ignores non-numeric actor ids', () => {
    expect(listActivityQuery.parse({ actor_id: '3,abc' }).actor_id).toEqual([3n]);
  });

  it('defaults to a 50-row page and caps at 100', () => {
    expect(listActivityQuery.parse({}).limit).toBe(50);
    expect(() => listActivityQuery.parse({ limit: '500' })).toThrow();
  });

  it('reads `mine` as a boolean', () => {
    expect(listActivityQuery.parse({ mine: 'true' }).mine).toBe(true);
    expect(listActivityQuery.parse({}).mine).toBe(false);
  });
});
