import type { ObligationStatus, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import { companyContactSelect } from '@/modules/messaging/recipient.repository';

const sectionSix = { select: { calc_params: true } } as const;

const obligationSelect = {
  id: true,
  organization_id: true,
  code: true,
  due_date: true,
  balance: true,
  overdue_at: true,
  schedule: sectionSix,
  project: {
    select: {
      schedules: { where: { deleted_at: null }, orderBy: { id: 'asc' }, take: 1, ...sectionSix },
      company: { select: companyContactSelect },
    },
  },
} satisfies Prisma.ObligationSelect;

const licenseSelect = {
  id: true,
  organization_id: true,
  number: true,
  expiry_date: true,
  project: {
    select: {
      schedules: { where: { deleted_at: null }, orderBy: { id: 'asc' }, take: 1, ...sectionSix },
      company: { select: companyContactSelect },
    },
  },
} satisfies Prisma.ProjectLicenseSelect;

export type PaymentCandidate = Prisma.ObligationGetPayload<{ select: typeof obligationSelect }>;
export type LicenseCandidate = Prisma.ProjectLicenseGetPayload<{ select: typeof licenseSelect }>;

/** What the daily rule run reads: open obligations and expiring licences, with their contact. */
export class ReminderRepository extends BaseRepository {
  paymentCandidates(organizationIds: bigint[], statuses: readonly ObligationStatus[], obligationId?: bigint) {
    return this.db.obligation.findMany({
      where: {
        organization_id: { in: organizationIds },
        deleted_at: null,
        status: { in: [...statuses] },
        balance: { gt: 0n },
        ...(obligationId ? { id: obligationId } : {}),
      },
      select: obligationSelect,
    });
  }

  /** Licences of projects in use that expire before `until`. */
  licenseCandidates(organizationIds: bigint[], until: Date) {
    return this.db.projectLicense.findMany({
      where: {
        organization_id: { in: organizationIds },
        deleted_at: null,
        expiry_date: { not: null, lte: until },
        project: { deleted_at: null, status: 'ACTIVE' },
      },
      select: licenseSelect,
    });
  }

  markOverdue(id: bigint, at: Date) {
    return this.db.obligation.update({ where: { id }, data: { overdue_at: at } });
  }

  findObligation(organizationId: bigint, id: bigint) {
    return this.db.obligation.findFirst({ where: { id, organization_id: organizationId, deleted_at: null }, select: { id: true } });
  }
}

export const reminderRepository = new ReminderRepository();
