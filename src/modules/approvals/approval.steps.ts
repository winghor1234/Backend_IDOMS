import type { Department, StageKind, StepRole } from '@/generated/prisma/client';

/* The steps a new request gets: from a published workflow's stages or the built-in chain. */

/** The step role a stage is recorded under (the timeline and the old queue read it). */
export function stepRoleOf(kind: StageKind): StepRole {
  return kind === 'REVIEW' ? 'REVIEWER' : 'APPROVER';
}

/** SLA deadline of a step that opens at `from`. */
export function dueAt(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 86_400_000);
}

/** Days a built-in chain step has when the org set no `ApprovalRule.sla_days`. */
export const DEFAULT_SLA_DAYS = 3;

export interface NewStep {
  step_no: number;
  role: StepRole;
  department: Department | null;
  stage_id?: bigint;
  name?: string;
  kind?: StageKind;
  sla_days?: number | null;
  due_at?: Date | null;
}

/** Step 1 is the submission itself; the first open step (2) starts its clock now. */
function openFirst(steps: NewStep[], now: Date): NewStep[] {
  return steps.map((s) => (s.step_no === 2 && s.sla_days ? { ...s, due_at: dueAt(now, s.sla_days) } : s));
}

/** The steps of a request that follows a published workflow: the submission, then one per stage. */
export function stepsFromStages(
  stages: ReadonlyArray<{ id: bigint; name: string; kind: StageKind; sla_days: number }>,
  now: Date,
): NewStep[] {
  return openFirst(
    [
      { step_no: 1, role: 'PROPOSER', department: null },
      ...stages.map((s, i) => ({
        step_no: i + 2,
        role: stepRoleOf(s.kind),
        department: null,
        stage_id: s.id,
        name: s.name,
        kind: s.kind,
        sla_days: s.sla_days,
      })),
    ],
    now,
  );
}

/** The built-in chain (`ApprovalRule` rows or `DEFAULT_RULES`), each step timed too. */
export function builtinSteps(
  rules: ReadonlyArray<{ step_no: number; role: StepRole; department: Department | null; sla_days?: number | null }>,
  now: Date,
): NewStep[] {
  return openFirst(
    rules.map((r) => ({
      step_no: r.step_no,
      role: r.role,
      department: r.department,
      sla_days: r.role === 'PROPOSER' ? null : (r.sla_days ?? DEFAULT_SLA_DAYS),
    })),
    now,
  );
}
