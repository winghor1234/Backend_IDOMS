import type { CompanyView } from '@/modules/companies/company.types';
import type { SectionKey, Sections } from '@/modules/projects/project.rules';

export interface ProjectLicenseView {
  id: bigint;
  type: string;
  number: string;
  issued_by: string | null;
  issued_date: string | null;
  expiry_date: string | null;
}

export interface ProjectDocumentView {
  id: bigint;
  doc_type: string;
  title: string | null;
  file_id: bigint;
  filename: string | null;
  content_type: string | null;
  size_bytes: number | null;
  created_at: string;
}

/** List row (design `Biz`): company + TIN, sector, place, license expiry, outstanding balance, pin. */
export interface ProjectListItem {
  id: bigint;
  code: string;
  name: string;
  sector: string;
  status: string;
  province: string | null;
  district: string | null;
  latitude: string | null;
  longitude: string | null;
  capacity_value: string | null;
  capacity_unit: string | null;
  company: { id: bigint; name: string; tin: string };
  license_expiry_date: string | null;
  /** ຍອດຄ້າງ: what the project's open obligations still owe. */
  owed: string;
  /** This year's latest audit verdict (null = not assessed) and its score. */
  compliance: { verdict: string | null; score: number | null };
  updated_at: string;
}

/** Tab counts of the list (`GET /projects/summary`). */
export interface ProjectSummary {
  all: number;
  active: number;
  expiring: number;
  suspended: number;
  /** Waiting for the registration approval. */
  pending: number;
  /** Being filled in: drafts and registrations sent back for correction. */
  draft: number;
  /** This year's latest audit says NON. */
  non: number;
}

/** One line of the "ປະຫວັດ" tab: an audited change of the project or its company. */
export interface ProjectHistoryItem {
  id: bigint;
  entity: 'project' | 'company';
  action: string;
  summary_key: string | null;
  /** Changed fields, for UPDATE rows. */
  fields: string[];
  reason: string | null;
  actor_name: string | null;
  at: string;
}

export interface ProjectScheduleView {
  id: bigint;
  frequency: string;
  calc_method: string | null;
  amount: string;
  pay_channel: string | null;
  notify_days: number | null;
  notify_channels: string[];
  plan_months: number | null;
  pay_method: string | null;
  bank: string | null;
  /** Automatic cycles on (not paused). */
  auto_generate: boolean;
  /** The next automatic cycle's first day; null until the first obligation is approved. */
  next_cycle_start: string | null;
  /** ວັນເລີ່ມນັບງວດ, fixed by the first approved obligation (null = calendar cycles / not started). */
  cycle_start: { mode: 'APPROVAL' | 'CUSTOM'; date: string } | null;
  /** Automatic cycles stop before this day: the business licence expiry or the project end. */
  stop: { date: string; reason: 'LICENSE' | 'PROJECT_END' } | null;
  /** The next cycle would start on / after the stop: nothing more is created until it moves. */
  stopped: boolean;
}

export interface ProjectDetailView {
  id: bigint;
  code: string;
  name: string;
  sector: string;
  status: string;
  capacity_value: string | null;
  capacity_unit: string | null;
  province_id: bigint | null;
  district_id: bigint | null;
  village_id: bigint | null;
  province: string | null;
  district: string | null;
  village: string | null;
  address: string | null;
  latitude: string | null;
  longitude: string | null;
  start_date: string | null;
  end_date: string | null;
  description: string | null;
  special_conditions: string | null;
  approved_by: bigint | null;
  approved_at: string | null;
  created_by: bigint | null;
  created_at: string;
  updated_at: string;
  company: CompanyView;
  licenses: ProjectLicenseView[];
  documents: ProjectDocumentView[];
  /** Sections 5 + 6 (the registration obligation schedule); null until either is saved. */
  schedule: ProjectScheduleView | null;
  owed: string;
  compliance: { verdict: string | null; score: number | null };
  /** Open complaints about this business. */
  open_complaints: number;
  /** The latest registration approval request (open, returned, rejected or approved). */
  approval: {
    request_id: bigint;
    status: string;
    /** Why it was sent back / rejected. */
    comment: string | null;
  } | null;
  suspended_reason: string | null;
  suspended_at: string | null;
  sections: Sections;
  missing_sections: SectionKey[];
  editable: boolean;
}
