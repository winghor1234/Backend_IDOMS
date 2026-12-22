export interface CompanyContactView {
  id: bigint;
  full_name: string;
  position: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  is_primary: boolean;
  receive_reminders: boolean;
}

export interface CompanyProjectSummary {
  id: bigint;
  code: string;
  name: string;
  sector: string;
  status: string;
  province: string | null;
}

export interface CompanyView {
  id: bigint;
  tin: string;
  enterprise_no: string | null;
  name: string;
  name_en: string | null;
  address: string | null;
  province_id: bigint | null;
  district_id: bigint | null;
  village_id: bigint | null;
  province: string | null;
  district: string | null;
  village: string | null;
  phone: string | null;
  email: string | null;
  note: string | null;
  /** ສາຂາຮັບຜິດຊອບ */
  branch: { id: bigint; name: string } | null;
  created_at: string;
  updated_at: string;
  primary_contact: CompanyContactView | null;
  project_count: number;
}

export interface CompanyDetailView extends CompanyView {
  contacts: CompanyContactView[];
  projects: CompanyProjectSummary[];
}

/** One hit of the duplicate check (BU-2). */
export interface DuplicateHit extends CompanyView {
  /** Why it matched: same TIN (blocks creating a new company) or a similar name (warning only). */
  match: 'TIN' | 'NAME';
  projects: CompanyProjectSummary[];
  /** Registered under another branch: shown without details and cannot be linked (data scope). */
  other_branch: boolean;
}
