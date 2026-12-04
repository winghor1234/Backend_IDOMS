import type { Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import type { PendingAuditRow } from '@/common/audit/audit.types';


export class AuditWriteRepository extends BaseRepository {

  async appendMany(rows: PendingAuditRow[]): Promise<number> {
    if (rows.length === 0) return 0;
    const data = rows.map(({ _roleId: _ignored, ...row }) => ({
      ...row,
      summary_params: (row.summary_params ?? undefined) as Prisma.InputJsonValue | undefined,
      changes: (row.changes ?? undefined) as Prisma.InputJsonValue | undefined,
      old_value: (row.old_value ?? undefined) as Prisma.InputJsonValue | undefined,
      new_value: (row.new_value ?? undefined) as Prisma.InputJsonValue | undefined,
    }));
    const result = await this.db.auditLog.createMany({ data });
    return result.count;
  }


  async roleNames(roleIds: readonly bigint[]): Promise<Map<string, string>> {
    if (roleIds.length === 0) return new Map();
    const rows = await this.db.role.findMany({
      where: { id: { in: [...new Set(roleIds)] } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id.toString(), r.name]));
  }
}

export const auditWriteRepository = new AuditWriteRepository();
