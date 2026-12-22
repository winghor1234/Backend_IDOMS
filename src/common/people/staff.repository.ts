import { memberSeesBranch } from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';

/** Active, accepted members of an org whose role grants a permission code. */
export class StaffRepository extends BaseRepository {
  /** `seeing` = only those whose branch data scope covers that branch (assignee pickers / checks). */
  async withPermission(organizationId: bigint, code: string, seeing?: { branchId: bigint | null }): Promise<bigint[]> {
    const rows = await this.db.organizationMember.findMany({
      where: {
        organization_id: organizationId,
        ...(seeing ? memberSeesBranch(seeing.branchId) : {}),
        status: 'ACTIVE',
        accepted_at: { not: null },
        role: { permissions: { some: { deleted_at: null, permission: { code } } } },
      },
      select: { user_id: true },
    });
    return rows.map((r) => r.user_id);
  }
}

export const staffRepository = new StaffRepository();
