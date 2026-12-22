import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { type DataScope, dataScopeOf, defaultCompanyBranch, inScope } from '@/common/access/data-scope';
import { BadRequestError, BranchConflictError, BranchInUseError, ForbiddenError, NotFoundError } from '@/common/errors';
import { isUniqueViolation } from '@/common/errors/trashed-conflict';
import { actorNames } from '@/common/people/actor-name.repository';
import { withTransaction } from '@/infra/prisma';
import { type BranchRepository, type BranchRow, branchRepository } from '@/modules/branches/branch.repository';
import { type BranchUsage, deleteBlock, nextFlags } from '@/modules/branches/branch.rules';
import type { BranchCheckQuery, CreateBranchInput, ListBranchesQuery, UpdateBranchInput } from '@/modules/branches/branch.schema';
import type { BranchCheck, BranchDetail, BranchList, BranchOption, BranchView } from '@/modules/branches/branch.types';
import { geoService, placeOf, withoutPlace } from '@/modules/geo/geo.service';

const NO_USAGE: BranchUsage = { members: 0, companies: 0 };

function toView(row: BranchRow, usage: BranchUsage = NO_USAGE): BranchView {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    type: row.type,
    area: row.area,
    phone: row.phone,
    email: row.email,
    address: row.address,
    ...placeOf(row),
    latitude: row.latitude?.toString() ?? null,
    longitude: row.longitude?.toString() ?? null,
    is_main: row.is_main,
    is_active: row.is_active,
    accepts_intake: row.accepts_intake,
    usage,
    delete_block: deleteBlock(row, usage),
    updated_at: row.updated_at.toISOString(),
  };
}

/** ສາຂາ — the department's offices. Editing is admin-only (`branches.manage`); everyone reads the picker. */
export class BranchService {
  constructor(
    private readonly repo: BranchRepository = branchRepository,
    /** Seam for tests: they pass a runner that calls back without a database. */
    private readonly transaction: typeof withTransaction = withTransaction,
    private readonly people: Pick<typeof actorNames, 'lookup'> = actorNames,
  ) {}

  private async views(organizationId: bigint, rows: BranchRow[]): Promise<BranchView[]> {
    if (!rows.length) return [];
    const usage = await this.repo.usage(
      organizationId,
      rows.map((r) => r.id),
    );
    return rows.map((r) => toView(r, usage.get(r.id.toString())));
  }

  async list(organizationId: bigint, query: ListBranchesQuery): Promise<BranchList> {
    const isActive = query.status === 'all' ? undefined : query.status === 'active';
    const [rows, groups] = await Promise.all([
      this.repo.list(organizationId, { is_active: isActive, q: query.q }),
      this.repo.countByStatus(organizationId),
    ]);
    const count = (active: boolean) => groups.find((g) => g.is_active === active)?._count._all ?? 0;
    const counts = { active: count(true), inactive: count(false), all: count(true) + count(false) };
    return { items: await this.views(organizationId, rows), counts };
  }

  /** Active branches; `mine` = only those the user may file a business under. */
  async options(organizationId: bigint, userId: bigint, mine = false): Promise<BranchOption[]> {
    const scope = mine ? await this.scopeOf(organizationId, userId) : null;
    return this.repo.options(organizationId, scope && !scope.all ? scope.branchId : undefined);
  }

  /** Which records the user sees — see `common/access/data-scope.ts`. */
  async scopeOf(organizationId: bigint, userId: bigint): Promise<DataScope> {
    return dataScopeOf(await this.repo.memberBranch(organizationId, userId));
  }

  /**
   * The branch to store on a business being created (`current` undefined) or edited. None asked →
   * create: the user's own / the main branch; edit: unchanged. Staff of a provincial branch work
   * only inside it.
   */
  async companyBranch(
    organizationId: bigint,
    userId: bigint,
    asked: bigint | null | undefined,
    current?: bigint | null,
  ): Promise<bigint | null | undefined> {
    const scope = await this.scopeOf(organizationId, userId);
    if (current !== undefined && !inScope(scope, current)) throw notPermitted(current);
    if (asked == null) return current === undefined ? defaultCompanyBranch(scope, await this.repo.mainId(organizationId)) : undefined;
    if (!inScope(scope, asked)) throw notPermitted(asked);
    await this.assertAssignable(organizationId, asked, current);
    return asked;
  }

  async get(organizationId: bigint, id: bigint): Promise<BranchDetail> {
    const row = await this.require(organizationId, id);
    const [[view], managers, openObligations, who] = await Promise.all([
      this.views(organizationId, [row]),
      this.repo.managers(id),
      this.repo.openObligations(organizationId, id),
      this.people.lookup([row.updated_by]),
    ]);
    return {
      ...view!,
      managers: managers.map(({ user }) => ({ user_id: user.id, name: user.name || user.username, email: user.email })),
      open_obligations: openObligations,
      updated_by_name: who(row.updated_by)?.name ?? null,
    };
  }

  async check(organizationId: bigint, q: BranchCheckQuery): Promise<BranchCheck> {
    const hit = await this.repo.findByCode(organizationId, q.code.toUpperCase());
    return { taken_by: hit && hit.id !== q.exclude_id ? hit : null };
  }

  /** The first branch of an organization becomes its main one. */
  async create(organizationId: bigint, userId: bigint, input: CreateBranchInput): Promise<BranchDetail> {
    await this.assertCodeFree(organizationId, input.code);
    const place = await geoService.placePatch(organizationId, input);
    const isMain = !(await this.repo.hasMain(organizationId));
    const row = await this.saveUnique(organizationId, input.code, () =>
      this.repo.create({
        ...withoutPlace(input),
        ...place,
        organization_id: organizationId,
        is_main: isMain,
        created_by: userId,
        updated_by: userId,
      }),
    );
    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.BRANCH,
      entityId: row.id,
      entityLabel: row.name,
      after: { code: row.code, name: row.name, type: row.type, is_main: row.is_main },
    });
    return this.get(organizationId, row.id);
  }

  /** Details, status switches and "make main" (which demotes the previous main branch). */
  async update(organizationId: bigint, userId: bigint, id: bigint, input: UpdateBranchInput): Promise<BranchDetail> {
    const row = await this.require(organizationId, id);
    const flags = nextFlags(row, input);
    if (!flags) throw new BadRequestError('The main branch cannot be switched off; make another branch the main one first');
    if (input.code !== undefined) await this.assertCodeFree(organizationId, input.code, id);
    const place = await geoService.placePatch(organizationId, input, placeOf(row));
    const data = { ...withoutPlace(input), ...place, ...flags, updated_by: userId };
    await this.saveUnique(
      organizationId,
      data.code ?? row.code,
      () =>
        this.transaction(async (tx) => {
          const repo = this.repo.withDb(tx);
          if (flags.is_main && !row.is_main) await repo.clearMain(organizationId);
          await repo.update(id, data);
        }),
      id,
    );
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.BRANCH,
      entityId: id,
      entityLabel: data.name ?? row.name,
      before: Object.fromEntries(Object.keys(input).map((k) => [k, row[k as keyof BranchRow]])),
      after: input as Record<string, unknown>,
    });
    return this.get(organizationId, id);
  }

  /** Only a branch nobody belongs to; the main one never (another must take over first). */
  async remove(organizationId: bigint, id: bigint): Promise<void> {
    const row = await this.require(organizationId, id);
    const [view] = await this.views(organizationId, [row]);
    if (view!.delete_block) {
      throw new BranchInUseError(
        view!.delete_block === 'main' ? 'The main branch cannot be deleted' : 'Staff or companies still belong to this branch; deactivate it instead',
        { reason: view!.delete_block, ...view!.usage },
      );
    }
    await this.repo.delete(id);
    recordAudit({
      action: AuditAction.DELETE,
      entityType: AUDIT_ENTITY.BRANCH,
      entityId: id,
      entityLabel: row.name,
      before: { code: row.code, name: row.name, type: row.type },
    });
  }

  /** ຫົວໜ້າສາຂາ: any active, signed-up member of the organization. Adding twice is a no-op. */
  async addManager(organizationId: bigint, actorId: bigint, id: bigint, userId: bigint): Promise<BranchDetail> {
    const row = await this.require(organizationId, id);
    if (!(await this.repo.isActiveMember(organizationId, userId))) {
      throw new BadRequestError('Only an active member of this organization can lead a branch');
    }
    await this.repo.addManager(id, userId, actorId);
    this.auditManagers(row, { manager_added: userId.toString() });
    return this.get(organizationId, id);
  }

  async removeManager(organizationId: bigint, id: bigint, userId: bigint): Promise<BranchDetail> {
    const row = await this.require(organizationId, id);
    const { count } = await this.repo.removeManager(id, userId);
    if (count) this.auditManagers(row, { manager_removed: userId.toString() });
    return this.get(organizationId, id);
  }

  /**
   * For forms that assign a branch (staff, companies): it must be this organization's and
   * active — unless the record already had it, so an old record still saves.
   */
  async assertAssignable(organizationId: bigint, branchId: bigint | null | undefined, current?: bigint | null): Promise<void> {
    if (branchId == null || branchId === current) return;
    const row = await this.repo.findInOrg(organizationId, branchId);
    if (!row) throw new BadRequestError('Unknown branch');
    if (!row.is_active) throw new BadRequestError(`The branch "${row.name}" is switched off`);
  }

  private auditManagers(row: BranchRow, after: Record<string, string>): void {
    recordAudit({ action: AuditAction.UPDATE, entityType: AUDIT_ENTITY.BRANCH, entityId: row.id, entityLabel: row.name, after });
  }

  private async require(organizationId: bigint, id: bigint): Promise<BranchRow> {
    const row = await this.repo.findInOrg(organizationId, id);
    if (!row) throw new NotFoundError('Branch not found');
    return row;
  }

  private async assertCodeFree(organizationId: bigint, code: string, selfId?: bigint): Promise<void> {
    const hit = await this.repo.findByCode(organizationId, code);
    if (hit && hit.id !== selfId) {
      throw new BranchConflictError('This branch code is already used', {
        field: 'code',
        existing_id: hit.id.toString(),
        existing_name: hit.name,
      });
    }
  }

  /** Two admins saving the same code at once: the loser gets the same 409 as the pre-check. */
  private async saveUnique<T>(organizationId: bigint, code: string, write: () => Promise<T>, selfId?: bigint): Promise<T> {
    try {
      return await write();
    } catch (err) {
      if (isUniqueViolation(err)) await this.assertCodeFree(organizationId, code, selfId);
      throw err;
    }
  }
}

const notPermitted = (branchId: bigint | null) =>
  new ForbiddenError('This business belongs to another branch', { error: 'branch_not_permitted', branch_id: branchId?.toString() ?? null });

export const branchService = new BranchService();
