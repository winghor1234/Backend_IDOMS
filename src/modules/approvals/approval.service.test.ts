import { assertCanDecide, type DecideInput } from '@/modules/approvals/approval.service';
import type { ApprovalRequest, ApprovalStep } from '@/generated/prisma/client';

const SUBMITTER = 1n;
const REVIEWER = 2n;
const APPROVER = 3n;

function step(step_no: number, role: ApprovalStep['role'], over: Partial<ApprovalStep> = {}): ApprovalStep {
  return {
    id: BigInt(step_no),
    request_id: 10n,
    step_no,
    role,
    department: role === 'PROPOSER' ? 'TRACKING' : 'INSPECTION',
    decision: null,
    actor_id: null,
    comment: null,
    decided_at: null,
    due_at: null,
    sla_days: null,
    stage_id: null,
    name: null,
    kind: null,
    ...over,
  };
}

/** An OBLIGATION_ISSUE request just after submit: step 1 decided by the submitter, step 2 open. */
function request(over: Partial<ApprovalRequest> = {}, steps?: Parameters<typeof assertCanDecide>[0]['steps']) {
  return {
    id: 10n,
    organization_id: 1n,
    type: 'OBLIGATION_ISSUE' as const,
    entity_type: 'obligation',
    entity_id: 5n,
    status: 'PENDING' as const,
    current_step: 2,
    submitted_by: SUBMITTER,
    submitted_at: new Date(),
    completed_at: null,
    workflow_id: null,
    ...over,
    steps: steps ?? [
      step(1, 'PROPOSER', { decision: 'APPROVED', actor_id: SUBMITTER }),
      step(2, 'REVIEWER'),
      step(3, 'APPROVER'),
    ],
  };
}

const input = (over: Partial<DecideInput> = {}): DecideInput => ({
  organizationId: 1n,
  actorId: REVIEWER,
  permissions: ['obligations.review', 'obligations.approve'],
  decision: 'APPROVE',
  ...over,
});

describe('assertCanDecide — approval rules', () => {
  it('lets a reviewer decide the open REVIEWER step', () => {
    expect(assertCanDecide(request(), input()).step_no).toBe(2);
  });

  it('needs the permission of the CURRENT step role', () => {
    expect(() => assertCanDecide(request(), input({ permissions: ['obligations.approve'] }))).toThrow('obligations.review');
    const atApprover = request({ current_step: 3 }, [
      step(1, 'PROPOSER', { decision: 'APPROVED', actor_id: SUBMITTER }),
      step(2, 'REVIEWER', { decision: 'APPROVED', actor_id: REVIEWER }),
      step(3, 'APPROVER'),
    ]);
    expect(() => assertCanDecide(atApprover, input({ actorId: APPROVER, permissions: ['obligations.review'] }))).toThrow('obligations.approve');
  });

  it('never lets the submitter decide their own request', () => {
    expect(() => assertCanDecide(request(), input({ actorId: SUBMITTER }))).toThrow('you submitted');
  });

  it('never lets one person decide two steps of the same request', () => {
    const atApprover = request({ current_step: 3 }, [
      step(1, 'PROPOSER', { decision: 'APPROVED', actor_id: SUBMITTER }),
      step(2, 'REVIEWER', { decision: 'APPROVED', actor_id: REVIEWER }),
      step(3, 'APPROVER'),
    ]);
    expect(() => assertCanDecide(atApprover, input({ actorId: REVIEWER }))).toThrow('another step');
    expect(assertCanDecide(atApprover, input({ actorId: APPROVER })).step_no).toBe(3);
  });

  it('requires a reason to send back', () => {
    expect(() => assertCanDecide(request(), input({ decision: 'RETURN' }))).toThrow('reason');
    expect(() => assertCanDecide(request(), input({ decision: 'RETURN', comment: '   ' }))).toThrow('reason');
    expect(assertCanDecide(request(), input({ decision: 'RETURN', comment: 'TIN is wrong' })).step_no).toBe(2);
  });

  it('refuses a request that is no longer pending', () => {
    expect(() => assertCanDecide(request({ status: 'APPROVED' }), input())).toThrow('already been decided');
  });
  describe('workflow steps', () => {
    const OTHER = 9n;
    const stage = (over: Partial<{ allow_return: boolean; require_comment: boolean; assignees: bigint[] }> = {}) => ({
      sla_days: 2,
      allow_return: over.allow_return ?? true,
      require_comment: over.require_comment ?? false,
      assignees: (over.assignees ?? [REVIEWER]).map((user_id) => ({ user_id })),
    });
    const wfRequest = (s: ReturnType<typeof stage>) =>
      request({ workflow_id: 7n }, [
        step(1, 'PROPOSER', { decision: 'APPROVED', actor_id: SUBMITTER }),
        { ...step(2, 'REVIEWER', { stage_id: 70n, kind: 'REVIEW', department: null }), stage: s },
      ]);

    it('lets an assignee decide without the role permission', () => {
      expect(assertCanDecide(wfRequest(stage()), input({ permissions: [] })).step_no).toBe(2);
    });

    it('refuses anyone not assigned, whatever their permissions', () => {
      expect(() => assertCanDecide(wfRequest(stage()), input({ actorId: OTHER }))).toThrow('not assigned');
    });

    it('still refuses the submitter even when assigned', () => {
      expect(() => assertCanDecide(wfRequest(stage({ assignees: [SUBMITTER] })), input({ actorId: SUBMITTER }))).toThrow(
        'you submitted',
      );
    });

    it('blocks sending back where the stage does not allow it', () => {
      const r = wfRequest(stage({ allow_return: false }));
      expect(() => assertCanDecide(r, input({ decision: 'RETURN', comment: 'no' }))).toThrow('cannot be sent back');
    });

    it('requires a comment to approve when the stage asks for one', () => {
      const r = wfRequest(stage({ require_comment: true }));
      expect(() => assertCanDecide(r, input())).toThrow('comment is required');
      expect(assertCanDecide(r, input({ comment: 'OK, checked' })).step_no).toBe(2);
    });
  });
});

describe('rejecting', () => {
  it('needs a reason, and is allowed even where sending back is not', () => {
    expect(() => assertCanDecide(request(), input({ decision: 'REJECT' }))).toThrow('reason is required to reject');
    expect(assertCanDecide(request(), input({ decision: 'REJECT', comment: 'Duplicate' })).step_no).toBe(2);
  });
});
