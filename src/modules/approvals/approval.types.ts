import type { ApprovalType, Department, RequestStatus, StepRole } from '@/generated/prisma/client';

export interface ApprovalStepView {
  step_no: number;
  role: StepRole;
  department: Department;
  decision: RequestStatus | null;
  actor_id: bigint | null;
  comment: string | null;
  decided_at: string | null;
}

export interface ApprovalRequestView {
  id: bigint;
  type: ApprovalType;
  entity_type: string;
  entity_id: bigint;
  status: RequestStatus;
  current_step: number;
  submitted_by: bigint | null;
  submitted_at: string;
  completed_at: string | null;
  /** Display label for the queue (e.g. the company name). */
  title: string | null;
  /** Secondary label (e.g. `PRJ-0001 · project name`). */
  ref: string | null;
  steps: ApprovalStepView[];
}
