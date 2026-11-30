import type { ApprovalType, Department, StepRole } from '@/generated/prisma/client';

export interface StepRule {
  step_no: number;
  role: StepRole;
  department: Department;
}

/**
 * Default approval chains (answer 1.3): proposer → reviewer → approver.
 * An org may override a chain with `ApprovalRule` rows; these apply when it has none.
 *
 * Step 1 (PROPOSER) is always decided by the submitter at submit time.
 */
export const DEFAULT_RULES: Partial<Record<ApprovalType, StepRule[]>> = {
  PROJECT_REGISTER: [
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
  PROJECT_REGISTER: { REVIEWER: 'projects.review', APPROVER: 'projects.approve' },
};
