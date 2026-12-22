import type { Prisma, ProjectStatus } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { projectScope } from '@/common/access/scope-where';
import { AUDIT_ENTITY } from '@/common/audit';
import { BaseRepository } from '@/infra/prisma';
import { orderByOf, type SortOrder } from '@/common/utils/sorting';
import type { PROJECT_SORT_FIELDS } from './project.schema';

const listInclude = {
  company: { select: { id: true, name: true, tin: true } },
  licenses: {
    where: { deleted_at: null, type: 'BUSINESS_LICENSE' },
    orderBy: { expiry_date: 'desc' },
    take: 1,
    select: { expiry_date: true },
  },
} satisfies Prisma.ProjectInclude;

const detailInclude = {
  licenses: { where: { deleted_at: null }, orderBy: [{ type: 'asc' }, { id: 'asc' }] },
  documents: { where: { deleted_at: null }, orderBy: { id: 'asc' } },
  // The registration schedule (sections 5 + 7) is the project's first live schedule.
  schedules: { where: { deleted_at: null }, orderBy: { id: 'asc' }, take: 1 },
} satisfies Prisma.ProjectInclude;

export type ProjectListRow = Prisma.ProjectGetPayload<{ include: typeof listInclude }>;
export type ProjectDetailRow = Prisma.ProjectGetPayload<{ include: typeof detailInclude }>;

type ProjectSortField = (typeof PROJECT_SORT_FIELDS)[number];

const SORT_COLUMNS: Record<ProjectSortField, (o: SortOrder) => Prisma.ProjectOrderByWithRelationInput> = {
  updated_at: (o) => ({ updated_at: o }),
  created_at: (o) => ({ created_at: o }),
  company_name: (o) => ({ company: { name: o } }),
  code: (o) => ({ code: o }),
};

export interface ProjectListFilter {
  /** Branch data scope (`common/access/data-scope.ts`). */
  scope: DataScope;
  q?: string;
  status?: ProjectStatus[];
  sector?: Prisma.ProjectWhereInput['sector'];
  province?: string;
  company_id?: bigint;
  ids?: bigint[];
  /** The compliance filter's ids (kept / left out). */
  idIn?: bigint[];
  idNotIn?: bigint[];
  expiresBefore?: Date;
  createdBy?: bigint;
  sort: ProjectSortField;
  order: SortOrder;
  limit: number;
  offset: number;
}

/** Project (+ licenses, documents) — soft-deleted; reads exclude trashed rows. */
export class ProjectRepository extends BaseRepository {
  list(organizationId: bigint, f: ProjectListFilter) {
    const where: Prisma.ProjectWhereInput = {
      organization_id: organizationId,
      ...this.notDeleted,
      ...projectScope(f.scope),
      AND: [
        ...(f.ids ? [{ id: { in: f.ids } }] : []),
        ...(f.idIn ? [{ id: { in: f.idIn } }] : []),
        ...(f.idNotIn ? [{ id: { notIn: f.idNotIn } }] : []),
      ],
      ...(f.status ? { status: { in: f.status } } : {}),
      ...(f.sector ? { sector: f.sector } : {}),
      ...(f.province ? { province: f.province } : {}),
      ...(f.company_id ? { company_id: f.company_id } : {}),
      ...(f.createdBy ? { created_by: f.createdBy } : {}),
      ...(f.expiresBefore
        ? { licenses: { some: { deleted_at: null, type: 'BUSINESS_LICENSE', expiry_date: { lte: f.expiresBefore } } } }
        : {}),
      ...(f.q
        ? {
            OR: [
              { name: { contains: f.q, mode: 'insensitive' } },
              { code: { contains: f.q, mode: 'insensitive' } },
              { company: { name: { contains: f.q, mode: 'insensitive' } } },
              { company: { tin: { contains: f.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    return Promise.all([
      this.db.project.findMany({
        where,
        include: listInclude,
        orderBy: orderByOf(SORT_COLUMNS, f.sort, f.order),
        take: f.limit,
        skip: f.offset,
      }),
      this.db.project.count({ where }),
    ]);
  }

  /** Ids of the projects in the scope (null = every project). */
  async idsIn(organizationId: bigint, scope: DataScope): Promise<Set<string> | null> {
    if (scope.all) return null;
    const rows = await this.db.project.findMany({
      where: { organization_id: organizationId, ...this.notDeleted, ...projectScope(scope) },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id.toString()));
  }

  /** Tab counts of the list: by status, plus business licenses expiring before the date. */
  async summary(organizationId: bigint, scope: DataScope, expiresBefore: Date) {
    const base = { organization_id: organizationId, ...this.notDeleted, ...projectScope(scope) };
    const [byStatus, expiring] = await Promise.all([
      this.db.project.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.db.project.count({
        where: { ...base, licenses: { some: { deleted_at: null, type: 'BUSINESS_LICENSE', expiry_date: { lte: expiresBefore } } } },
      }),
    ]);
    return { byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })), expiring };
  }

  /** Audited changes of the project and of its company, newest first. */
  history(organizationId: bigint, projectId: bigint, companyId: bigint, limit = 100) {
    return this.db.auditLog.findMany({
      where: {
        organization_id: organizationId,
        OR: [
          { entity_type: AUDIT_ENTITY.PROJECT, entity_id: projectId.toString() },
          { entity_type: AUDIT_ENTITY.COMPANY, entity_id: companyId.toString() },
        ],
      },
      orderBy: { created_at: 'desc' },
      take: limit,
      select: {
        id: true,
        entity_type: true,
        action: true,
        summary_key: true,
        summary_params: true,
        changes: true,
        actor_name: true,
        created_at: true,
      },
    });
  }

  findInOrg(organizationId: bigint, id: bigint) {
    return this.db.project.findFirst({ where: { id, organization_id: organizationId, ...this.notDeleted }, include: detailInclude });
  }

  create(data: Prisma.ProjectUncheckedCreateInput) {
    return this.db.project.create({ data });
  }

  update(id: bigint, data: Prisma.ProjectUncheckedUpdateInput) {
    return this.db.project.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
  }

  softDelete(id: bigint, userId: bigint) {
    return this.db.project.update({ where: { id }, data: { deleted_at: new Date(), deleted_by: userId } });
  }

  /** Section 4 is replaced as a set: soft-delete the old rows, insert the new ones. */
  async replaceLicenses(organizationId: bigint, projectId: bigint, userId: bigint, rows: Array<Omit<Prisma.ProjectLicenseCreateManyInput, 'organization_id' | 'project_id'>>) {
    // Hard delete: the unique (org, type, number) index has no deleted_at, so a soft-deleted
    // row would block re-entering the same number. Licenses are configuration, not history.
    await this.db.projectLicense.deleteMany({ where: { project_id: projectId } });
    if (rows.length) {
      await this.db.projectLicense.createMany({
        data: rows.map((r) => ({ ...r, organization_id: organizationId, project_id: projectId, created_by: userId })),
      });
    }
  }

  /** Another project in the org already holding a license number of this type. */
  findLicenseClash(organizationId: bigint, projectId: bigint, type: Prisma.ProjectLicenseWhereInput['type'], number: string) {
    return this.db.projectLicense.findFirst({
      where: { organization_id: organizationId, type, number, project_id: { not: projectId } },
      select: { project: { select: { code: true } } },
    });
  }

  addDocument(data: Prisma.ProjectDocumentUncheckedCreateInput) {
    return this.db.projectDocument.create({ data });
  }

  findDocument(projectId: bigint, docId: bigint) {
    return this.db.projectDocument.findFirst({ where: { id: docId, project_id: projectId, deleted_at: null } });
  }

  removeDocument(docId: bigint) {
    return this.db.projectDocument.update({ where: { id: docId }, data: { deleted_at: new Date() } });
  }

  createSchedule(data: Prisma.ObligationScheduleUncheckedCreateInput) {
    return this.db.obligationSchedule.create({ data });
  }

  updateSchedule(id: bigint, data: Prisma.ObligationScheduleUncheckedUpdateInput) {
    return this.db.obligationSchedule.update({ where: { id }, data });
  }

  /** The obligation type matching a frequency (seeded codes MONTHLY / QUARTERLY / YEARLY), else the first. */
  async typeForFrequency(organizationId: bigint, frequency: string) {
    const types = await this.db.obligationType.findMany({
      where: { organization_id: organizationId, is_active: true },
      orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
      select: { id: true, code: true, frequency: true },
    });
    return types.find((t) => t.frequency === frequency) ?? types[0] ?? null;
  }
}

export const projectRepository = new ProjectRepository();
