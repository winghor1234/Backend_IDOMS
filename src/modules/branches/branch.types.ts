import type { BranchType } from '@/generated/prisma/client';
import type { BranchUsage } from '@/modules/branches/branch.rules';

export interface BranchView {
  id: bigint;
  code: string;
  name: string;
  type: BranchType;
  area: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  province_id: bigint | null;
  district_id: bigint | null;
  village_id: bigint | null;
  province: string | null;
  district: string | null;
  village: string | null;
  /** Decimal degrees as text (exact, as stored). */
  latitude: string | null;
  longitude: string | null;
  is_main: boolean;
  is_active: boolean;
  accepts_intake: boolean;
  usage: BranchUsage;
  /** Why it cannot be deleted (`main` / `used`), or null. */
  delete_block: 'main' | 'used' | null;
  updated_at: string;
}

export interface BranchManagerView {
  user_id: bigint;
  name: string | null;
  email: string | null;
}

export interface BranchDetail extends BranchView {
  managers: BranchManagerView[];
  /** Obligations of the branch's companies that are not closed / cancelled yet. */
  open_obligations: number;
  updated_by_name: string | null;
}

export interface BranchList {
  items: BranchView[];
  /** The tab badges: every branch, regardless of the search box. */
  counts: { active: number; inactive: number; all: number };
}

export interface BranchOption {
  id: bigint;
  code: string;
  name: string;
  is_main: boolean;
  accepts_intake: boolean;
}

export interface BranchCheck {
  /** The branch already using the code, if any. */
  taken_by: { id: bigint; name: string } | null;
}
