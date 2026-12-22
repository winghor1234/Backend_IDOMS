import type { Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import type { BranchUsage } from '@/modules/branches/branch.rules';

export type BranchRow = Prisma.BranchGetPayload<object>;

export interface BranchListFilter {
  is_active?: boolean;
  q?: string;
}

/** Statuses that still count as an open obligation on the branch page. */
const DONE = ['CLOSED', 'CANCELLED'] as const;

const countMap = (rows: Array<{ branch_id: bigint | null; _count: { _all: number } }>) =>
  new Map(rows.map((r) => [String(r.branch_id), r._count._all]));

/** ສາຂາ. Rows are hard-deleted, and only when nothing refers to them. */
export class BranchRepository extends BaseRepository {
  list(organizationId: bigint, f: BranchListFilter) {
    return this.db.branch.findMany({
      where: {
        organization_id: organizationId,
        ...(f.is_active !== undefined ? { is_active: f.is_active } : {}),
        ...(f.q
          ? {
              OR: (['name', 'code', 'province', 'district'] as const).map((k) => ({
                [k]: { contains: f.q, mode: 'insensitive' as const },
              })),
            }
          : {}),
      },
      orderBy: [{ is_main: 'desc' }, { name: 'asc' }],
    });
  }

  countByStatus(organizationId: bigint) {
    return this.db.branch.groupBy({
      by: ['is_active'],
      where: { organization_id: organizationId },
      _count: { _all: true },
    });
  }

  options(organizationId: bigint, onlyId?: bigint) {
    return this.db.branch.findMany({
      where: { organization_id: organizationId, is_active: true, ...(onlyId ? { id: onlyId } : {}) },
      select: { id: true, code: true, name: true, is_main: true, accepts_intake: true },
      orderBy: [{ is_main: 'desc' }, { name: 'asc' }],
    });
  }

  /** The member's branch (null = none), for the data scope. */
  async memberBranch(organizationId: bigint, userId: bigint) {
    const m = await this.db.organizationMember.findFirst({
      where: { organization_id: organizationId, user_id: userId },
      select: { branch: { select: { id: true, is_main: true } } },
    });
    return m?.branch ?? null;
  }

  async mainId(organizationId: bigint): Promise<bigint | null> {
    const row = await this.db.branch.findFirst({ where: { organization_id: organizationId, is_main: true }, select: { id: true } });
    return row?.id ?? null;
  }

  findInOrg(organizationId: bigint, id: bigint) {
    return this.db.branch.findFirst({ where: { id, organization_id: organizationId } });
  }

  findByCode(organizationId: bigint, code: string) {
    return this.db.branch.findFirst({
      where: { organization_id: organizationId, code },
      select: { id: true, name: true },
    });
  }

  hasMain(organizationId: bigint) {
    return this.db.branch.count({ where: { organization_id: organizationId, is_main: true } }).then((n) => n > 0);
  }

  create(data: Prisma.BranchUncheckedCreateInput) {
    return this.db.branch.create({ data });
  }

  update(id: bigint, data: Prisma.BranchUncheckedUpdateInput) {
    return this.db.branch.update({ where: { id }, data });
  }

  /** Before another branch becomes the main one. */
  clearMain(organizationId: bigint) {
    return this.db.branch.updateMany({
      where: { organization_id: organizationId, is_main: true },
      data: { is_main: false },
    });
  }

  delete(id: bigint) {
    return this.db.branch.delete({ where: { id } });
  }

  /** Live members and companies per branch id. */
  async usage(organizationId: bigint, ids: bigint[]): Promise<Map<string, BranchUsage>> {
    const where = { organization_id: organizationId, deleted_at: null, branch_id: { in: ids } };
    const [members, companies] = await Promise.all([
      this.db.organizationMember.groupBy({ by: ['branch_id'], where, _count: { _all: true } }),
      this.db.company.groupBy({ by: ['branch_id'], where, _count: { _all: true } }),
    ]);
    const m = countMap(members);
    const c = countMap(companies);
    return new Map(ids.map((id) => [id.toString(), { members: m.get(id.toString()) ?? 0, companies: c.get(id.toString()) ?? 0 }]));
  }

  openObligations(organizationId: bigint, branchId: bigint) {
    return this.db.obligation.count({
      where: {
        organization_id: organizationId,
        deleted_at: null,
        status: { notIn: [...DONE] },
        project: { company: { branch_id: branchId } },
      },
    });
  }

  managers(branchId: bigint) {
    return this.db.branchManager.findMany({
      where: { branch_id: branchId },
      select: { user: { select: { id: true, name: true, email: true, username: true } } },
      orderBy: { created_at: 'asc' },
    });
  }

  /** Is the user a signed-up, active member of the organization (someone who can lead a branch)? */
  isActiveMember(organizationId: bigint, userId: bigint) {
    return this.db.organizationMember
      .count({
        where: {
          organization_id: organizationId,
          user_id: userId,
          deleted_at: null,
          status: 'ACTIVE',
          accepted_at: { not: null },
        },
      })
      .then((n) => n > 0);
  }

  addManager(branchId: bigint, userId: bigint, actorId: bigint) {
    return this.db.branchManager.upsert({
      where: { branch_id_user_id: { branch_id: branchId, user_id: userId } },
      create: { branch_id: branchId, user_id: userId, created_by: actorId },
      update: {},
    });
  }

  removeManager(branchId: bigint, userId: bigint) {
    return this.db.branchManager.deleteMany({ where: { branch_id: branchId, user_id: userId } });
  }
}

export const branchRepository = new BranchRepository();
