import type { Prisma, ProjectStatus } from '@/generated/prisma/client';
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
  q?: string;
  status?: ProjectStatus;
  sector?: Prisma.ProjectWhereInput['sector'];
  province?: string;
  company_id?: bigint;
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
      ...(f.status ? { status: f.status } : {}),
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

  filesByIds(organizationId: bigint, ids: bigint[]) {
    if (!ids.length) return Promise.resolve([]);
    return this.db.file.findMany({
      where: { organization_id: organizationId, id: { in: ids } },
      select: { id: true, filename: true, content_type: true, size_bytes: true, deleted_at: true },
    });
  }

  findFile(organizationId: bigint, id: bigint) {
    return this.db.file.findFirst({ where: { id, organization_id: organizationId, deleted_at: null }, select: { id: true } });
  }
}

export const projectRepository = new ProjectRepository();
