import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GeoLevel, PrismaClient } from '@/generated/prisma/client';
import { parseCsv } from '@/modules/imports/import.rules';

/**
 * ແຂວງ / ເມືອງ / ບ້ານ of Lao PDR from the national dataset in `<repo>/data/geo/*.csv`
 * (provinces LA01…LA18, districts LA0101…, villages LV…). Village rows the dataset flags
 * inactive (duplicates, broken names) are left out.
 */
const DATA_DIR = process.env.GEO_DATA_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../../../data/geo');

interface AreaSeed {
  level: GeoLevel;
  code: string;
  parentCode: string | null;
  name_lo: string;
  name_en: string | null;
}

/** Old two-letter spellings → the single Lao letters the rest of the system uses (ຫລ → ຫຼ, ຫນ → ໜ, ຫມ → ໝ). */
export const laoSpelling = (s: string) => s.replace(/ຫລ/g, 'ຫຼ').replace(/ຫນ/g, 'ໜ').replace(/ຫມ/g, 'ໝ').trim();

/** The CSV as objects keyed by its header row. */
type CsvRow = Record<string, string | undefined>;

function readCsv(file: string): CsvRow[] {
  const [header = [], ...rows] = parseCsv(readFileSync(resolve(DATA_DIR, file), 'utf8'));
  return rows.map((cells) => Object.fromEntries(header.map((h, i) => [h.trim(), (cells[i] ?? '').trim()])));
}

const col = (r: CsvRow, name: string) => r[name] ?? '';

const seedOf = (level: GeoLevel, r: CsvRow, parentCode: string | null): AreaSeed => ({
  level,
  code: col(r, 'code'),
  parentCode,
  name_lo: laoSpelling(col(r, 'name_lo')),
  name_en: col(r, 'name_en') || null,
});

/** Provinces, then districts, then villages — parents always come before their children. */
export function readGeoDataset(): AreaSeed[] {
  return [
    ...readCsv('dataset-provinces.csv').map((r) => seedOf('PROVINCE', r, null)),
    ...readCsv('dataset-districts.csv').map((r) => seedOf('DISTRICT', r, col(r, 'province_code'))),
    ...readCsv('dataset-villages.csv')
      .filter((r) => col(r, 'is_active') === 'true')
      .map((r) => seedOf('VILLAGE', r, col(r, 'district_code'))),
  ];
}

interface Existing {
  id: bigint;
  level: GeoLevel;
  code: string;
  parent_id: bigint | null;
  name_lo: string;
}

const nameKey = (level: GeoLevel, parentId: bigint | null, name: string) => `${level}:${parentId ?? ''}:${laoSpelling(name)}`;

/** The earlier hand-made list numbered provinces P01…P18 — the same official order as LA01…LA18. */
const legacyCode = (a: AreaSeed) => (a.level === 'PROVINCE' ? a.code.replace(/^LA/, 'P') : null);

const CHUNK = 1000;

/**
 * Adds the dataset's missing areas (matched on org + code). Never overwrites a row, so names or
 * flags the administrator changed survive a re-run. A row of the earlier hand-made list (same
 * place: same parent + same name, or the province number) takes the dataset code instead of
 * getting a twin, so projects already linked to it stay linked. Returns how many were added.
 */
export async function seedGeoAreas(prisma: PrismaClient, orgId: bigint): Promise<number> {
  const rows: Existing[] = await prisma.geoArea.findMany({
    where: { organization_id: orgId },
    select: { id: true, level: true, code: true, parent_id: true, name_lo: true },
  });
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const byName = new Map(rows.map((r) => [nameKey(r.level, r.parent_id, r.name_lo), r]));
  const dataset = readGeoDataset();
  const datasetCodes = new Set(dataset.map((d) => d.code));
  let added = 0;

  for (const level of ['PROVINCE', 'DISTRICT', 'VILLAGE'] as const) {
    const fresh = [];
    for (const a of dataset.filter((d) => d.level === level)) {
      if (byCode.has(a.code)) continue;
      const parentId = a.parentCode ? (byCode.get(a.parentCode)?.id ?? null) : null;
      if (a.parentCode && parentId === null) continue;
      const legacy = legacyCode(a);
      const old = byName.get(nameKey(level, parentId, a.name_lo)) ?? (legacy ? byCode.get(legacy) : undefined);
      if (old && !datasetCodes.has(old.code)) {
        await prisma.geoArea.update({ where: { id: old.id }, data: { code: a.code } });
        byCode.set(a.code, { ...old, code: a.code });
        continue;
      }
      fresh.push({ organization_id: orgId, level, code: a.code, parent_id: parentId, name_lo: a.name_lo, name_en: a.name_en });
    }
    for (let i = 0; i < fresh.length; i += CHUNK) {
      const part = fresh.slice(i, i + CHUNK);
      added += (await prisma.geoArea.createMany({ data: part, skipDuplicates: true })).count;
      const made = await prisma.geoArea.findMany({
        where: { organization_id: orgId, code: { in: part.map((p) => p.code) } },
        select: { id: true, level: true, code: true, parent_id: true, name_lo: true },
      });
      for (const m of made) byCode.set(m.code, m);
    }
  }
  return added;
}

/**
 * Links projects / companies whose place is still only text (rows created before the areas,
 * like the dev sample data) to the matching areas — the same matching as migration
 * `geo_place_links`. Rows already linked are left alone. Returns how many rows were linked.
 */
export async function linkPlaceIds(prisma: PrismaClient, orgId: bigint): Promise<number> {
  let linked = 0;
  for (const table of ['project', 'company']) {
    linked += await prisma.$executeRawUnsafe(
      `UPDATE "${table}" t SET "province_id" = g."id" FROM "geo_area" g
        WHERE t."organization_id" = $1 AND t."province_id" IS NULL
          AND g."organization_id" = t."organization_id" AND g."level" = 'PROVINCE' AND g."name_lo" = t."province"`,
      orgId,
    );
    await prisma.$executeRawUnsafe(
      `UPDATE "${table}" t SET "district_id" = g."id" FROM "geo_area" g
        WHERE t."organization_id" = $1 AND t."district_id" IS NULL
          AND g."parent_id" = t."province_id" AND g."level" = 'DISTRICT' AND g."name_lo" = t."district"`,
      orgId,
    );
    await prisma.$executeRawUnsafe(
      `UPDATE "${table}" t SET "village_id" = g."id" FROM "geo_area" g
        WHERE t."organization_id" = $1 AND t."village_id" IS NULL
          AND g."parent_id" = t."district_id" AND g."level" = 'VILLAGE' AND g."name_lo" = t."village"`,
      orgId,
    );
  }
  return linked;
}
