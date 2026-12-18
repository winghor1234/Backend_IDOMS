import type { ReportExportStatus, ReportFormat, ReportKind, Sector } from '@/generated/prisma/client';
import type { Compliance } from '@/modules/reports/report.rules';

/** One business (project) in the chosen period. Money is a decimal STRING (sums can pass 2^53). */
export interface ReportRow {
  project_id: bigint;
  code: string;
  name: string;
  company: string;
  tin: string;
  sector: Sector;
  province: string | null;
  district: string | null;
  compliance: Compliance;
  score: number | null;
  billed: string;
  paid: string;
  pending: string;
  owed: string;
  chased: number;
  overdue: string;
  overdue_days: number;
  verified: string;
  verifying: string;
  main_bank: string | null;
  sent: number;
  failed: number;
  channels: string[];
}

export interface ReportData {
  as_of: string;
  from: string;
  to: string;
  rows: ReportRow[];
  /** Verified money per month of the period ("ຍອດຮັບຕໍ່ເດືອນ"); month = 1–12. */
  months: { month: number; received: string }[];
}

export interface ExportItem {
  id: bigint;
  kind: ReportKind;
  format: ReportFormat;
  file_name: string;
  filters: unknown;
  filter_label: string;
  rows: number;
  /** READY / FAILED, or EXPIRED once the 30 days are over. */
  status: ReportExportStatus | 'EXPIRED';
  error: string | null;
  created_by: string | null;
  created_at: string;
}
