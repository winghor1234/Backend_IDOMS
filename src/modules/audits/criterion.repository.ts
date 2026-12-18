import type { AuditCategory, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/modules/audits/audit.rules';

/** The criteria library and the verdict thresholds of an org. */
export class CriterionRepository extends BaseRepository {
  list(organizationId: bigint) {
    return this.db.auditCriterion.findMany({ where: { organization_id: organizationId }, orderBy: { code: 'asc' } });
  }

  /** Active criteria of the chosen groups — what a new audit copies. */
  activeIn(organizationId: bigint, categories: AuditCategory[]) {
    return this.db.auditCriterion.findMany({
      where: { organization_id: organizationId, is_active: true, category: { in: categories } },
      orderBy: { code: 'asc' },
    });
  }

  find(organizationId: bigint, id: bigint) {
    return this.db.auditCriterion.findFirst({ where: { id, organization_id: organizationId } });
  }

  codes(organizationId: bigint) {
    return this.db.auditCriterion.findMany({ where: { organization_id: organizationId }, select: { code: true } });
  }

  create(data: Prisma.AuditCriterionUncheckedCreateInput) {
    return this.db.auditCriterion.create({ data });
  }

  update(id: bigint, data: Prisma.AuditCriterionUncheckedUpdateInput) {
    return this.db.auditCriterion.update({ where: { id }, data });
  }

  async thresholds(organizationId: bigint): Promise<Thresholds> {
    const row = await this.db.auditSetting.findUnique({ where: { organization_id: organizationId } });
    return row ? { ok_min: row.ok_min, partial_min: row.partial_min } : DEFAULT_THRESHOLDS;
  }

  saveThresholds(organizationId: bigint, userId: bigint, t: Thresholds) {
    return this.db.auditSetting.upsert({
      where: { organization_id: organizationId },
      create: { organization_id: organizationId, ...t, updated_by: userId },
      update: { ...t, updated_by: userId },
    });
  }
}

export const criterionRepository = new CriterionRepository();
