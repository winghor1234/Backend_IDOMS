import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, NotFoundError } from '@/common/errors';
import { AuditAction } from '@/generated/prisma/client';
import { nextCriterionCode, thresholdProblem } from '@/modules/audits/audit.rules';
import type { CriterionInput, SettingsInput } from '@/modules/audits/audit.schema';
import type { CriteriaLibrary } from '@/modules/audits/audit.types';
import { type CriterionRepository, criterionRepository } from '@/modules/audits/criterion.repository';

/** "ເກນການປະເມີນ": the library (edits apply to audits opened later) and the verdict thresholds. */
export class CriterionService {
  constructor(private readonly repo: CriterionRepository = criterionRepository) {}

  async library(organizationId: bigint): Promise<CriteriaLibrary> {
    const [rows, thresholds] = await Promise.all([this.repo.list(organizationId), this.repo.thresholds(organizationId)]);
    return {
      items: rows.map(({ organization_id: _o, created_by: _c, updated_by: _u, created_at: _ca, updated_at: _ua, ...c }) => c),
      thresholds,
      weight_total: rows.filter((c) => c.is_active).reduce((s, c) => s + c.weight, 0),
    };
  }

  async create(organizationId: bigint, userId: bigint, input: CriterionInput): Promise<CriteriaLibrary> {
    const code = nextCriterionCode((await this.repo.codes(organizationId)).map((c) => c.code));
    const c = await this.repo.create({ organization_id: organizationId, code, ...input, created_by: userId, updated_by: userId });
    recordAudit({ action: AuditAction.CREATE, entityType: AUDIT_ENTITY.AUDIT_CRITERION, entityId: c.id, entityLabel: `${code} ${c.name}` });
    return this.library(organizationId);
  }

  async update(organizationId: bigint, userId: bigint, id: bigint, input: CriterionInput): Promise<CriteriaLibrary> {
    const before = await this.load(organizationId, id);
    const after = await this.repo.update(id, { ...input, updated_by: userId });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.AUDIT_CRITERION,
      entityId: id,
      entityLabel: `${after.code} ${after.name}`,
      before: { ...before },
      after: { ...after },
    });
    return this.library(organizationId);
  }

  /** "ປິດໃຊ້" / "ເປີດໃຊ້": an inactive criterion is left out of new audits; old results keep it. */
  async setActive(organizationId: bigint, userId: bigint, id: bigint, active: boolean): Promise<CriteriaLibrary> {
    const c = await this.load(organizationId, id);
    if (c.is_active === active) return this.library(organizationId);
    await this.repo.update(id, { is_active: active, updated_by: userId });
    recordAudit({
      action: active ? AuditAction.RESTORE : AuditAction.ARCHIVE,
      entityType: AUDIT_ENTITY.AUDIT_CRITERION,
      entityId: id,
      entityLabel: `${c.code} ${c.name}`,
      changes: [{ field: 'is_active', from: c.is_active, to: active }],
    });
    return this.library(organizationId);
  }

  async saveThresholds(organizationId: bigint, userId: bigint, input: SettingsInput): Promise<CriteriaLibrary> {
    const problem = thresholdProblem(input);
    if (problem) throw new BadRequestError(problem);
    await this.repo.saveThresholds(organizationId, userId, input);
    return this.library(organizationId);
  }

  private async load(organizationId: bigint, id: bigint) {
    const c = await this.repo.find(organizationId, id);
    if (!c) throw new NotFoundError('Criterion not found');
    return c;
  }
}

export const criterionService = new CriterionService();
