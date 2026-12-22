import type { Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';

/**
 * Prisma filters for the data scope: every record reaches its branch through
 * project → company (`company.branch_id`). Empty for those who see every branch.
 */
export const companyScope = (s: DataScope): Prisma.CompanyWhereInput => (s.all ? {} : { branch_id: s.branchId });

export const projectScope = (s: DataScope): Prisma.ProjectWhereInput => (s.all ? {} : { company: companyScope(s) });

export const obligationScope = (s: DataScope): Prisma.ObligationWhereInput => (s.all ? {} : { project: projectScope(s) });

export const objectionScope = (s: DataScope): Prisma.ObjectionWhereInput => (s.all ? {} : { obligation: obligationScope(s) });

export const paymentScope = (s: DataScope): Prisma.PaymentWhereInput => (s.all ? {} : { company: companyScope(s) });

export const certificateScope = (s: DataScope): Prisma.CertificateWhereInput => (s.all ? {} : { project: projectScope(s) });

export const auditScope = (s: DataScope): Prisma.AuditWhereInput => (s.all ? {} : { project: projectScope(s) });

/** Members who can see a record of `branchId`: no branch, the main branch, or that branch. */
export const memberSeesBranch = (branchId: bigint | null): Prisma.OrganizationMemberWhereInput => ({
  OR: [{ branch_id: null }, { branch: { is_main: true } }, ...(branchId ? [{ branch_id: branchId }] : [])],
});

/** A people picker for a viewer: everyone, or those who can see the viewer's branch. */
export const peopleSeeing = (s: DataScope): { branchId: bigint | null } | undefined =>
  s.all ? undefined : { branchId: s.branchId };

/** A complaint follows its business; one with no business, the branch that recorded it. */
export const complaintScope = (s: DataScope): Prisma.ComplaintWhereInput =>
  s.all ? {} : { OR: [{ project: projectScope(s) }, { project_id: null, branch_id: s.branchId }] };

/** A message follows its business; one with no business is seen by all-branch staff only. */
export const messageScope = (s: DataScope): Prisma.OutboundMessageWhereInput => (s.all ? {} : { company: companyScope(s) });
