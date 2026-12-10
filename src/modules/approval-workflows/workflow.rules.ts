import type { StageKind } from '@/generated/prisma/client';

/**
 * Request types whose chain an administrator can configure. Staff are invited (no self sign-up),
 * so the design's "usr" tab is not offered.
 */
export const WORKFLOW_TYPES = ['PROJECT_REGISTER', 'OBLIGATION_ISSUE', 'ESCALATION', 'OBJECTION'] as const;
export type WorkflowType = (typeof WORKFLOW_TYPES)[number];

export const STAGE_KINDS = ['REVIEW', 'APPROVE', 'ACKNOWLEDGE'] as const;
export const MAX_STAGES = 10;
export const MAX_SLA_DAYS = 30;

export interface StageInput {
  name: string;
  kind: StageKind;
  role_id: bigint | null;
  sla_days: number;
  allow_return: boolean;
  require_comment: boolean;
  assignee_ids: bigint[];
}

export type StageProblem = 'no_name' | 'bad_days' | 'unassigned' | 'same_person';

export interface StageIssue {
  position: number;
  problem: StageProblem;
}

/** An acknowledgement can only be acknowledged: it is never sent back. */
export function normalizeStage(s: StageInput): StageInput {
  return { ...s, name: s.name.trim(), allow_return: s.kind === 'ACKNOWLEDGE' ? false : s.allow_return };
}

/**
 * Why a workflow cannot be published yet (empty = ready). One person may not decide two steps
 * of a request, so two stages whose ONLY decider is the same person would block every request.
 */
export function publishProblems(stages: readonly StageInput[]): StageIssue[] {
  const issues: StageIssue[] = [];
  const soleDeciders = new Set<bigint>();
  stages.forEach((s, i) => {
    const position = i + 1;
    if (!s.name.trim()) issues.push({ position, problem: 'no_name' });
    if (!Number.isInteger(s.sla_days) || s.sla_days < 1 || s.sla_days > MAX_SLA_DAYS) {
      issues.push({ position, problem: 'bad_days' });
    }
    if (s.assignee_ids.length === 0) issues.push({ position, problem: 'unassigned' });
    const only = s.assignee_ids.length === 1 ? s.assignee_ids[0] : undefined;
    if (only !== undefined) {
      if (soleDeciders.has(only)) issues.push({ position, problem: 'same_person' });
      soleDeciders.add(only);
    }
  });
  return issues;
}
