import type { StageKind, WorkflowStatus } from '@/generated/prisma/client';
import type { StepRule } from '@/modules/approvals/approval.rules';
import type { WorkflowType } from '@/modules/approval-workflows/workflow.rules';

export interface PersonRef {
  id: bigint;
  name: string;
}

export interface StageView {
  position: number;
  name: string;
  kind: StageKind;
  role: PersonRef | null;
  sla_days: number;
  allow_return: boolean;
  require_comment: boolean;
  /** Who may decide; `active: false` = no longer an active member (must be replaced). */
  assignees: Array<PersonRef & { active: boolean }>;
}

export interface WorkflowVersionView {
  id: bigint;
  version: number;
  status: WorkflowStatus;
  published_at: string | null;
  published_by: PersonRef | null;
  updated_at: string;
  updated_by: PersonRef | null;
  stages: StageView[];
}

/** GET /approval-workflows/:type — what is in use, what is being edited. */
export interface WorkflowOverview {
  type: WorkflowType;
  published: WorkflowVersionView | null;
  draft: WorkflowVersionView | null;
  /** The built-in chain used while nothing is published (proposer excluded). */
  builtin: Array<Pick<StepRule, 'step_no' | 'role' | 'department'>>;
  /** Requests still running on an older or the current published version. */
  pending_requests: number;
}

/** GET /approval-workflows/options — roles and people for the stage editor. */
export interface WorkflowOptions {
  roles: PersonRef[];
  people: Array<PersonRef & { role_id: bigint | null }>;
}
