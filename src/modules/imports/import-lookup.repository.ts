import type { Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

const companySelect = {
  id: true,
  tin: true,
  name: true,
  phone: true,
  email: true,
  province: true,
  district: true,
  province_id: true,
  district_id: true,
  branch_id: true,
  branch: { select: { name: true } },
  projects: {
    where: { deleted_at: null },
    select: { id: true, code: true, name: true, status: true, sector: true },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.CompanySelect;
export type CompanyHit = Prisma.CompanyGetPayload<{ select: typeof companySelect }>;

const obligationSelect = {
  id: true,
  code: true,
  status: true,
  balance: true,
  project: { select: { company: { select: { tin: true, branch_id: true, branch: { select: { name: true } } } } } },
} satisfies Prisma.ObligationSelect;
export type ObligationHit = Prisma.ObligationGetPayload<{ select: typeof obligationSelect }>;

const scheduleSelect = {
  project_id: true,
  amount: true,
  calc_params: true,
  obligation_type: { select: { id: true, frequency: true } },
} satisfies Prisma.ObligationScheduleSelect;
export type ScheduleHit = Prisma.ObligationScheduleGetPayload<{ select: typeof scheduleSelect }>;

/** The bulk reads one validation pass needs — every lookup is one query for the whole file. */
export class ImportLookupRepository extends BaseRepository {
  places(organizationId: bigint) {
    return this.db.geoArea.findMany({
      where: { organization_id: organizationId, is_active: true, level: { in: ['PROVINCE', 'DISTRICT'] } },
      select: { id: true, level: true, parent_id: true, name_lo: true, name_en: true },
    });
  }

  companiesByTin(organizationId: bigint, tins: string[]) {
    if (!tins.length) return Promise.resolve([] as CompanyHit[]);
    return this.db.company.findMany({
      where: { organization_id: organizationId, deleted_at: null, tin: { in: tins } },
      select: companySelect,
    });
  }

  obligationsByCode(organizationId: bigint, codes: string[]) {
    if (!codes.length) return Promise.resolve([] as ObligationHit[]);
    return this.db.obligation.findMany({
      where: { organization_id: organizationId, deleted_at: null, code: { in: codes } },
      select: obligationSelect,
    });
  }

  /** Obligations with an open approval request — no payment may be recorded on them. */
  async pendingRequestIds(organizationId: bigint, obligationIds: bigint[]): Promise<Set<string>> {
    if (!obligationIds.length) return new Set();
    const rows = await this.db.approvalRequest.findMany({
      where: { organization_id: organizationId, entity_type: 'obligation', entity_id: { in: obligationIds }, status: 'PENDING' },
      select: { entity_id: true },
    });
    return new Set(rows.map((r) => r.entity_id.toString()));
  }

  paymentsByReference(organizationId: bigint, refs: string[]) {
    if (!refs.length) return Promise.resolve([]);
    return this.db.payment.findMany({
      where: { organization_id: organizationId, deleted_at: null, status: { not: 'REJECTED' }, bank_reference: { in: refs } },
      select: {
        id: true,
        code: true,
        amount: true,
        paid_date: true,
        receipt_no: true,
        bank_reference: true,
        allocations: { select: { obligation: { select: { code: true } } }, take: 1 },
      },
    });
  }

  /** Each project's first schedule (registration section 5): its type sets the cycle, its amount the sum. */
  schedules(projectIds: bigint[]) {
    if (!projectIds.length) return Promise.resolve([] as ScheduleHit[]);
    return this.db.obligationSchedule.findMany({
      where: { project_id: { in: projectIds }, deleted_at: null },
      select: scheduleSelect,
      orderBy: { id: 'asc' },
    });
  }

  /** Live obligations of these projects starting on one of these days (an existing cycle = duplicate). */
  cycles(projectIds: bigint[], starts: Date[]) {
    if (!projectIds.length || !starts.length) return Promise.resolve([]);
    return this.db.obligation.findMany({
      where: { project_id: { in: projectIds }, period_start: { in: starts }, deleted_at: null, status: { not: 'CANCELLED' } },
      select: { id: true, code: true, project_id: true, period_start: true, due_date: true, status: true, amount: true },
    });
  }
}

export const importLookupRepository = new ImportLookupRepository();
