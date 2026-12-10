import type { ApprovalType, Department, RequestStatus, StageKind, StepRole } from '@/generated/prisma/client';

export interface ApprovalStepView {
  step_no: number;
  role: StepRole;
  /** Built-in chain only; null on workflow steps. */
  department: Department | null;
  /** Workflow steps: the stage name and kind; null on the built-in chain. */
  name: string | null;
  kind: StageKind | null;
  decision: RequestStatus | null;
  actor_id: bigint | null;
  actor_name: string | null;
  comment: string | null;
  decided_at: string | null;
  /** SLA deadline once the step has opened. */
  due_at: string | null;
  /** Days the step has once open (null = no deadline). */
  sla_days: number | null;
  /** Who may decide a workflow step (empty = built-in chain: decided by permission). */
  assignee_ids: bigint[];
  assignee_names: string[];
  allow_return: boolean;
  require_comment: boolean;
}

export interface ApprovalRequestView {
  id: bigint;
  type: ApprovalType;
  entity_type: string;
  entity_id: bigint;
  status: RequestStatus;
  current_step: number;
  submitted_by: bigint | null;
  submitted_by_name: string | null;
  submitted_at: string;
  completed_at: string | null;
  /** The workflow version the request follows; null = built-in chain. */
  workflow_id: bigint | null;
  /** Display label for the queue (e.g. the company name). */
  title: string | null;
  /** Secondary label (e.g. `PRJ-0001 · project name`). */
  ref: string | null;
  /** The record: its number, company and kind (e.g. obligation type), and the amount at stake. */
  code: string | null;
  company: string | null;
  subject: string | null;
  amount: bigint | null;
  steps: ApprovalStepView[];
}
