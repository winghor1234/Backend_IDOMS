import type { GeoLevel } from '@/generated/prisma/client';

/** ແຂວງ → ເມືອງ → ບ້ານ: the only level a parent may have. */
export const PARENT_LEVEL: Record<GeoLevel, GeoLevel | null> = {
  PROVINCE: null,
  DISTRICT: 'PROVINCE',
  VILLAGE: 'DISTRICT',
};

/** Which project / company column links to an area of each level. */
export const PLACE_COLUMN = {
  PROVINCE: 'province_id',
  DISTRICT: 'district_id',
  VILLAGE: 'village_id',
} as const satisfies Record<GeoLevel, string>;

export interface GeoUsage {
  projects: number;
  companies: number;
  /** ສາຂາ located in the area. */
  branches: number;
  children: number;
}

export const isInUse = (u: GeoUsage): boolean => u.projects + u.companies + u.branches + u.children > 0;

/** Address line, smallest first as in the design: "ຫັດສະດີ, ເມືອງ ຈັນທະບູລີ, ນະຄອນຫຼວງວຽງຈັນ". */
export function fullName(path: readonly string[]): string {
  return path
    .map((name, i) => (i === 1 ? `ເມືອງ ${name}` : name))
    .reverse()
    .join(', ');
}

/**
 * A project / company stores its province, district AND village ids. Moving a used district to
 * another province would leave those rows pointing at a district outside their province, so a
 * used area keeps its parent. (Renaming is fine: the ids stay, the labels are refreshed.)
 */
export function movesUsedArea(
  current: { parent_id: bigint | null },
  edit: { parent_id?: bigint },
  usage: GeoUsage,
): boolean {
  if (usage.projects + usage.companies + usage.branches === 0) return false;
  return edit.parent_id !== undefined && edit.parent_id !== current.parent_id;
}

/** The chosen ids of a place, from the province down; each one must sit under the previous. */
export interface PlaceIds {
  province_id: bigint | null;
  district_id: bigint | null;
  village_id: bigint | null;
}

/** First broken link in a place chain, or null when the chain is complete and consistent. */
export function placeChainError(ids: PlaceIds): 'district_without_province' | 'village_without_district' | null {
  if (ids.district_id !== null && ids.province_id === null) return 'district_without_province';
  if (ids.village_id !== null && ids.district_id === null) return 'village_without_district';
  return null;
}
