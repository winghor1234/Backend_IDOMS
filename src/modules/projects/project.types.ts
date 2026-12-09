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

/** List row (BU-12): company, sector, province, TIN and the business-license expiry. */
export interface ProjectListItem {
  id: bigint;
  code: string;
  name: string;
  sector: string;
  status: string;
  province: string | null;
  capacity_value: string | null;
  capacity_unit: string | null;
  company: { id: bigint; name: string; tin: string };
  license_expiry_date: string | null;
  updated_at: string;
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
  /** Sections 5 + 7 (the registration obligation schedule); null until either is saved. */
  schedule: ProjectScheduleView | null;
  sections: Sections;
  missing_sections: SectionKey[];
  editable: boolean;
}
