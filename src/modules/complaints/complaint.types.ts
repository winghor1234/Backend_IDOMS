import type {
  AuditAction,
  ComplaintActivity,
  ComplaintCategory,
  ComplaintChannel,
  ComplaintOutcome,
  ComplaintPriority,
  ComplaintStatus,
} from '@/generated/prisma/client';
import type { ActorRef } from '@/common/people/actor-name.repository';
import type { Paginated } from '@/common/utils/pagination';
import type { CategoryFigures, ComplaintTab, ReportPeriod } from '@/modules/complaints/complaint.rules';

export interface ComplaintBusiness {
  project_id: bigint;
  code: string;
  name: string;
  company: string;
  tin: string;
  province: string | null;
}

export interface ComplaintListItem {
  id: bigint;
  code: string;
  title: string;
  category: ComplaintCategory;
  priority: ComplaintPriority;
  channel: ComplaintChannel;
  status: ComplaintStatus;
  received_date: string;
  due_date: string;
  /** Days from today to the due date (negative = late); null once finished. */
  days_left: number | null;
  late: boolean;
  open: boolean;
  officer: ActorRef | null;
  business: ComplaintBusiness | null;
}

export type ComplaintList = Paginated<ComplaintListItem> & { counts: Record<'all' | ComplaintTab, number> };

/** The complainant; `hidden` = anonymous and the reader may not see the contact. */
export interface Complainant {
  anonymous: boolean;
  hidden: boolean;
  name: string | null;
  phone: string | null;
  email: string | null;
  previous: { id: bigint; code: string; received_date: string; status: ComplaintStatus }[];
}

export interface ComplaintDetail extends ComplaintListItem {
  description: string;
  request: string | null;
  place: string | null;
  incident_date: string | null;
  complainant: Complainant;
  resolution: {
    outcome: ComplaintOutcome;
    summary: string | null;
    actions: string | null;
    action_due: string | null;
    decided_at: string;
    decided_by: ActorRef | null;
  } | null;
  closed_at: string | null;
  entries: { id: bigint; activity: ComplaintActivity; date: string; note: string; created_by: ActorRef | null; created_at: string }[];
  files: { id: bigint; file_id: bigint; name: string | null; size: number | null; mime: string | null; created_by: ActorRef | null; created_at: string }[];
  history: { id: bigint; action: AuditAction; summary_key: string | null; params: Record<string, unknown>; actor: string | null; at: string }[];
}

export interface OfficerLoad {
  officer: ActorRef;
  open: number;
}

export interface ComplaintSummary {
  counts: Record<ComplaintStatus, number>;
  open: number;
  unassigned: number;
  late: number;
  done: number;
  avg_days: number | null;
  urgent: ComplaintListItem[];
  categories: { category: ComplaintCategory; count: number }[];
  officers: OfficerLoad[];
  /** Businesses with the most complaints received in the last 12 months. */
  businesses: { business: ComplaintBusiness; count: number; categories: ComplaintCategory[] }[];
}

export interface ComplaintOptions {
  officers: OfficerLoad[];
  businesses: ComplaintBusiness[];
}

export interface ComplaintReport {
  period: ReportPeriod;
  from: string;
  to: string;
  category: ComplaintCategory | null;
  totals: CategoryFigures;
  months: { month: string; received: number; done: number }[];
  outcomes: { outcome: ComplaintOutcome; count: number }[];
  rows: ({ category: ComplaintCategory } & CategoryFigures)[];
}

export interface RelatedComplaint {
  id: bigint;
  code: string;
  title: string;
  status: ComplaintStatus;
}
