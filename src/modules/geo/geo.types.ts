import type { GeoLevel } from '@/generated/prisma/client';
import type { GeoUsage } from '@/modules/geo/geo.rules';

export interface GeoAreaView {
  id: bigint;
  level: GeoLevel;
  code: string;
  name_lo: string;
  name_en: string | null;
  is_active: boolean;
  parent_id: bigint | null;
  /** Parent's Lao name; null for a province (the UI shows "ສປປ ລາວ"). */
  parent_name: string | null;
  /** "ຫັດສະດີ, ເມືອງ ຈັນທະບູລີ, ນະຄອນຫຼວງວຽງຈັນ" */
  full_name: string;
  usage: GeoUsage;
  in_use: boolean;
  updated_at: string;
}

export interface GeoTrailItem {
  id: bigint;
  level: GeoLevel;
  name_lo: string;
}

export interface GeoAreaDetail extends GeoAreaView {
  /** Who last saved it ("ປັບປຸງຫຼ້າສຸດ … · name"). */
  updated_by_name: string | null;
  /** Ancestors, province first — the breadcrumb. */
  trail: GeoTrailItem[];
  children: GeoAreaView[];
}

export interface GeoCheck {
  code_taken: boolean;
  name_taken: boolean;
}

export interface GeoLevelCount {
  total: number;
  active: number;
}

/** The four tiles on the list: provinces, districts, villages, inactive. */
export interface GeoSummary {
  levels: Record<GeoLevel, GeoLevelCount>;
  inactive: number;
}

export interface GeoOption {
  id: bigint;
  /** Lets a district picker group its options by province. */
  parent_id: bigint | null;
  code: string;
  name_lo: string;
  name_en: string | null;
}
