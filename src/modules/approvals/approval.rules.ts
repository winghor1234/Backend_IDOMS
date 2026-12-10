import type { ApprovalType, Department, StepRole } from '@/generated/prisma/client';

export interface StepRule {
  step_no: number;
  role: StepRole;
  department: Department;
}

/**
 * Default approval chains: proposer (tracking) → reviewer (inspection) → approver (head).
 * An org may override a chain with `ApprovalRule` rows. Step 1 is decided by the submitter.
 */
export const DEFAULT_RULES: Partial<Record<ApprovalType, StepRule[]>> = {
  PROJECT_REGISTER: [
    { step_no: 1, role: 'PROPOSER', department: 'TRACKING' },
    { step_no: 2, role: 'REVIEWER', department: 'INSPECTION' },
    { step_no: 3, role: 'APPROVER', department: 'INSPECTION' },
  ],
  OBLIGATION_ISSUE: [
    { step_no: 1, role: 'PROPOSER', department: 'TRACKING' },
    { step_no: 2, role: 'REVIEWER', department: 'INSPECTION' },
    { step_no: 3, role: 'APPROVER', department: 'INSPECTION' },
  ],
  OBJECTION: [
    { step_no: 1, role: 'PROPOSER', department: 'TRACKING' },
    { step_no: 2, role: 'REVIEWER', department: 'INSPECTION' },
    { step_no: 3, role: 'APPROVER', department: 'INSPECTION' },
  ],
  ESCALATION: [
    { step_no: 1, role: 'PROPOSER', department: 'TRACKING' },
    { step_no: 2, role: 'REVIEWER', department: 'INSPECTION' },
    { step_no: 3, role: 'APPROVER', department: 'INSPECTION' },
  ],
};

/**
 * Which permission code a user needs to decide a REVIEWER / APPROVER step of a request type.
 * Departments are mapped to roles through these codes (see `SYSTEM_ROLES`).
 */
export const STEP_PERMISSIONS: Partial<Record<ApprovalType, Partial<Record<StepRole, string>>>> = {
  // The registration chain is decided by the same inspection reviewer / head (confirmed answer 1.3).
  PROJECT_REGISTER: { REVIEWER: 'obligations.review', APPROVER: 'obligations.approve' },
  OBLIGATION_ISSUE: { REVIEWER: 'obligations.review', APPROVER: 'obligations.approve' },
  ESCALATION: { REVIEWER: 'obligations.review', APPROVER: 'obligations.approve' },
  OBJECTION: { REVIEWER: 'obligations.review', APPROVER: 'obligations.approve' },
};
