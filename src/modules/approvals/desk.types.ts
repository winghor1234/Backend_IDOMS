import type {
  ApprovalType,
  Department,
  Frequency,
  ObjectionType,
  ObligationStatus,
  ProjectStatus,
  RequestStatus,
  Sector,
  StageKind,
  StepRole,
} from '@/generated/prisma/client';
import type { ApprovalRequestView } from '@/modules/approvals/approval.types';

export interface ApprovalCommentView {
  id: bigint;
  author: { id: bigint; name: string } | null;
  body: string;
  created_at: string;
}

/** GET /approvals/:id — the request plus what a decider needs to judge it. */
export interface ApprovalDetail {
  request: ApprovalRequestView;
  obligation: {
    id: bigint;
    code: string;
    status: ObligationStatus;
    type_name: string;
    company: string;
    tin: string;
    project: { id: bigint; code: string; name: string };
    amount: bigint;
    balance: bigint;
    paid_total: bigint;
    due_date: string;
    period_start: string;
    period_end: string;
  } | null;
  /** PROJECT_REGISTER requests: the business being registered. */
  project: {
    id: bigint;
    code: string;
    name: string;
    status: ProjectStatus;
    sector: Sector;
    company: string;
    tin: string;
    place: string;
    license_expiry: string | null;
    frequency: Frequency | null;
    amount: bigint | null;
  } | null;
  /** OBJECTION requests: what the company asked for. */
  objection: {
    type: ObjectionType;
    reason: string;
    requested_amount: bigint | null;
    new_due_date: string | null;
    status: RequestStatus;
  } | null;
  /** What the submitter wrote with the request. */
  note: string | null;
  comments: ApprovalCommentView[];
}

/** GET /approvals/preview — who a new request goes to first, and in how many days. */
export interface ApprovalPreview {
  type: ApprovalType;
  step_name: string | null;
  role: StepRole;
  department: Department | null;
  sla_days: number | null;
  approvers: string[];
}

/** One decision in GET /approvals/history. */
export interface DecisionRow {
  request_id: bigint;
  type: ApprovalType;
  entity_id: bigint;
  code: string | null;
  company: string | null;
  subject: string | null;
  step_no: number;
  step_name: string | null;
  role: StepRole;
  kind: StageKind | null;
  decision: RequestStatus;
  actor: { id: bigint; name: string } | null;
  comment: string | null;
  decided_at: string;
  due_at: string | null;
  late: boolean;
}
