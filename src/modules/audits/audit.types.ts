import type { AuditCategory, AuditMark, AuditStatus, AuditType, AuditVerdict, FindingSeverity, FindingStatus, Sector } from '@/generated/prisma/client';
import type { Paginated } from '@/common/utils/pagination';
import type { ActorRef } from '@/common/people/actor-name.repository';
import type { AuditTab, Thresholds } from '@/modules/audits/audit.rules';
import type { RelatedComplaint } from '@/modules/complaints/complaint.types';

export interface AuditBusiness {
  project_id: bigint;
  code: string;
  name: string;
  company: string;
  tin: string;
  sector: Sector;
  province: string | null;
  district: string | null;
}

export interface AuditListItem {
  id: bigint;
  code: string;
  type: AuditType;
  year: number;
  status: AuditStatus;
  tab: AuditTab;
  score: number | null;
  verdict: AuditVerdict | null;
  visit_date: string;
  due_date: string | null;
  lead: ActorRef | null;
  business: AuditBusiness;
}

export type AuditList = Paginated<AuditListItem> & { counts: Record<'all' | AuditTab, number> };

export interface AuditItemView {
  id: bigint;
  criterion_id: bigint;
  code: string;
  category: AuditCategory;
  name: string;
  weight: number;
  is_mandatory: boolean;
  pass_if: string;
  partial_if: string | null;
  evidence_hint: string | null;
  result: AuditMark | null;
  note: string | null;
}

export interface FindingView {
  id: bigint;
  code: string;
  audit_id: bigint;
  item_id: bigint;
  severity: FindingSeverity;
  title: string;
  action: string;
  due_date: string;
  owner: string | null;
  status: FindingStatus;
  resolved_at: string | null;
  resolved_by: ActorRef | null;
}

export interface EvidenceView {
  id: bigint;
  file_id: bigint;
  item_id: bigint | null;
  item_code: string | null;
  name: string | null;
  size: number | null;
  mime: string | null;
  created_by: ActorRef | null;
  created_at: string;
}

export interface AuditEvent {
  id: bigint;
  action: string;
  summary_key: string | null;
  params: Record<string, unknown>;
  actor: string | null;
  at: string;
}

export interface AuditDetail extends AuditListItem {
  note: string | null;
  notify_business: boolean;
  categories: AuditCategory[];
  members: ActorRef[];
  items: AuditItemView[];
  findings: FindingView[];
  evidence: EvidenceView[];
  /** The latest submitted audit of the same business in an earlier year. */
  previous: { year: number; score: number | null; verdict: AuditVerdict | null; marks: Record<string, AuditMark | null> } | null;
  history: AuditEvent[];
  thresholds: Thresholds;
  submitted_at: string | null;
  submitted_by: ActorRef | null;
  /** Open complaints about the business — "ຄຳຮ້ອງທຸກທີ່ກ່ຽວຂ້ອງ". */
  complaints: RelatedComplaint[];
}

export interface OpenFinding extends FindingView {
  audit_code: string;
  company: string;
}

export interface AuditSummary {
  year: number;
  thresholds: Thresholds;
  total: number;
  average: number | null;
  assessed: number;
  counts: Record<AuditTab, number>;
  categories: { category: AuditCategory; pct: number | null }[];
  non_compliant: AuditListItem[];
  upcoming: AuditListItem[];
  findings: OpenFinding[];
  load: { lead: ActorRef; open: number; total: number }[];
}

export interface HistoryRow {
  project_id: bigint;
  name: string;
  company: string;
  province: string | null;
  /** Score per year (oldest first), null when not assessed that year. */
  scores: (number | null)[];
  trend: number | null;
  latest: { audit_id: bigint; tab: AuditTab };
}

export interface AuditHistory {
  years: number[];
  averages: (number | null)[];
  rows: HistoryRow[];
}

export interface CriteriaLibrary {
  items: {
    id: bigint;
    code: string;
    category: AuditCategory;
    name: string;
    weight: number;
    is_mandatory: boolean;
    pass_if: string;
    partial_if: string | null;
    evidence_hint: string | null;
    sectors: Sector[];
    is_active: boolean;
  }[];
  thresholds: Thresholds;
  /** Sum of the active weights (100 = no scaling). */
  weight_total: number;
}

export interface AuditOptions {
  auditors: ActorRef[];
  projects: {
    id: bigint;
    code: string;
    name: string;
    company: string;
    province: string | null;
    last: { year: number; score: number | null; verdict: AuditVerdict | null } | null;
  }[];
}
