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

/**
 * Codes follow the national dataset: province LA01, district = its province's digits + 2
 * (LA1803), village LV + digits (LV10101). Letters + the digits; the old hand-made codes
 * (P01 / D0101 / V010101) do not match and are ignored when counting.
 */
const CODE_SHAPE: Record<GeoLevel, (parentDigits: string) => RegExp> = {
  PROVINCE: () => /^LA\d{2}$/,
  DISTRICT: (p) => new RegExp(`^LA${p}\\d{2}$`),
  VILLAGE: () => /^LV\d+$/,
};

/** The prefix every code of a level starts with (to load the codes already taken). */
export const CODE_PREFIX: Record<GeoLevel, string> = { PROVINCE: 'LA', DISTRICT: 'LA', VILLAGE: 'LV' };

const digitsOf = (code: string) => code.replace(/^\D+/, '');
const letterOf = (code: string) => code.slice(0, code.length - digitsOf(code).length);

/** LV10135 → LV10136 (keeps the width: LA0109 → LA0110). */
export function bumpCode(code: string): string {
  const digits = digitsOf(code);
  return letterOf(code) + String(Number(digits) + 1).padStart(digits.length, '0');
}

/** The code of the first child under a parent that has none yet. */
function firstCode(level: GeoLevel, parentCode: string | null): string {
  const p = digitsOf(parentCode ?? '');
  if (level === 'PROVINCE') return 'LA01';
  if (level === 'DISTRICT') return `LA${p}01`;
  return `LV${Number(p)}01`;
}

/**
 * The next free code under a parent: the largest sibling code + 1, or the first one; a code
 * already used anywhere in the organization is skipped (the dataset's village ranges overlap).
 */
export function nextCode(level: GeoLevel, parentCode: string | null, siblings: readonly string[], taken: ReadonlySet<string>): string {
  const shape = CODE_SHAPE[level](digitsOf(parentCode ?? ''));
  const ours = siblings.filter((c) => shape.test(c));
  let code = ours.length
    ? bumpCode(ours.reduce((max, c) => (Number(digitsOf(c)) > Number(digitsOf(max)) ? c : max)))
    : firstCode(level, parentCode);
  while (taken.has(code)) code = bumpCode(code);
  return code;
}
