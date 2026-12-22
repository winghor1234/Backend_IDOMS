import type { Sector } from '@/generated/prisma/client';
import { SECTOR_LO } from '@/common/locale/lao-labels';
import { companyService } from '@/modules/companies/company.service';
import { FIELDS } from '@/modules/imports/import.fields';
import { type CompanyHit, importLookupRepository } from '@/modules/imports/import-lookup.repository';
import {
  basicErrors,
  emailOk,
  type MatchCard,
  matchSector,
  phoneOk,
  placeIndex,
  type RowError,
  TIN_RE,
} from '@/modules/imports/import.rules';
import { bad, type Checked, type CommitContext, type Data, dataOf, type ImportHandler, markRepeats, otherBranch } from '@/modules/imports/handlers/handler';
import { projectService } from '@/modules/projects/project.service';

/** ຂໍ້ມູນທຸລະກິດ: a new company + its DRAFT registration (sections 2–6 are completed in the system). */
interface CompanyValue {
  name: string;
  tin: string;
  sector: Sector;
  province_id: bigint;
  district_id: bigint;
  phone: string;
  email: string;
}

type Key = 'name' | 'tin' | 'sector' | 'province' | 'district' | 'phone' | 'email';
const FIELDS_OF = FIELDS.COMPANY;
const MAX = { name: 200, tin: 32, phone: 32, email: 200 };
/** Registrations still open to edits — the only projects an import may re-sector. */
const EDITABLE = ['DRAFT', 'RETURNED'];

const show = (v: string | null | undefined) => v || '—';

/** The duplicate card: the company in the system next to the file's row. */
function matchOf(c: CompanyHit, v: CompanyValue, district: string): MatchCard {
  const sector = c.projects[0]?.sector;
  return {
    title: c.name,
    key: `TIN ${c.tin}`,
    old: [
      ['phone', show(c.phone)],
      ['email', show(c.email)],
      ['district', show(c.district)],
      ['sector', sector ? (SECTOR_LO[sector] ?? sector) : '—'],
    ],
    new: [
      ['phone', show(v.phone || c.phone)],
      ['email', show(v.email || c.email)],
      ['district', district],
      ['sector', SECTOR_LO[v.sector] ?? v.sector],
    ],
    can_update: true,
    can_create: true,
  };
}

export const companyHandler: ImportHandler<CompanyValue> = {
  async check(organizationId, raw, scope) {
    const rows = raw.map((r) => ({ row_no: r.row_no, data: dataOf<Key>(r.data) }));
    const tins = rows.map((r) => r.data.tin).filter((t) => TIN_RE.test(t));
    const [areas, companies] = await Promise.all([
      importLookupRepository.places(organizationId),
      importLookupRepository.companiesByTin(organizationId, tins),
    ]);
    const places = placeIndex(areas);
    const byTin = new Map(companies.map((c) => [c.tin, c]));
    const checked = rows.map(({ data }): Checked<CompanyValue> => {
      const errors: RowError[] = basicErrors(FIELDS_OF, data, MAX);
      const has = (field: string) => errors.some((e) => e.field === field);
      if (data.tin && !has('tin') && !TIN_RE.test(data.tin)) errors.push({ field: 'tin', code: 'BAD_TIN' });
      const sector = data.sector ? (matchSector(data.sector, SECTOR_LO) as Sector | null) : null;
      if (data.sector && !sector) errors.push({ field: 'sector', code: 'BAD_SECTOR' });
      const province = data.province ? places.province(data.province) : null;
      if (data.province && !province) errors.push({ field: 'province', code: 'NO_PROVINCE' });
      const district = province && data.district ? places.district(province.id, data.district) : null;
      if (province && data.district && !district) errors.push({ field: 'district', code: 'NO_DISTRICT' });
      if (!phoneOk(data.phone)) errors.push({ field: 'phone', code: 'BAD_PHONE' });
      if (!emailOk(data.email)) errors.push({ field: 'email', code: 'BAD_EMAIL' });
      const existing = byTin.get(data.tin);
      const elsewhere = existing ? otherBranch(scope, 'tin', existing) : null;
      if (elsewhere) errors.push(elsewhere);
      if (errors.length || !sector || !province || !district) return bad(errors);

      const value: CompanyValue = { ...pick(data), sector, province_id: province.id, district_id: district.id };
      return {
        errors,
        value,
        duplicate_of: existing?.id ?? null,
        match: existing ? matchOf(existing, value, district.name_lo) : null,
      };
    });
    return markRepeats(
      checked,
      rows.map((r) => r.row_no),
      'tin',
      (c) => (c.value ? c.value.tin : null),
    );
  },

  async commit(ctx, { value, action, duplicate_of }) {
    if (duplicate_of === null) return create(ctx, value, null);
    if (action === 'CREATE') return create(ctx, value, duplicate_of);
    return update(ctx, value, duplicate_of);
  },
};

const pick = (d: Data<Key>) => ({ name: d.name, tin: d.tin, phone: d.phone, email: d.email });
const place = (v: CompanyValue) => ({ province_id: v.province_id, district_id: v.district_id });
const optional = (s: string) => s || undefined;

/** A new company + DRAFT project, or (a different project of a known company) a DRAFT project only. */
async function create(ctx: CommitContext, v: CompanyValue, companyId: bigint | null) {
  const project = await projectService.create(ctx.organizationId, ctx.userId, {
    ...(companyId
      ? { company_id: companyId }
      : { company: { tin: v.tin, name: v.name, phone: optional(v.phone), email: optional(v.email), ...place(v) } }),
    sector: v.sector,
    ...place(v),
  });
  return { outcome: 'CREATED' as const, id: BigInt(project.id) };
}

/** "ປັບປຸງຂໍ້ມູນເກົ່າ": empty cells keep the old value; the sector changes only on editable registrations. */
async function update(ctx: CommitContext, v: CompanyValue, companyId: bigint) {
  const before = await companyService.get(ctx.organizationId, companyId);
  const moved = before.district_id !== v.district_id;
  await companyService.update(ctx.organizationId, ctx.userId, companyId, {
    name: v.name,
    phone: optional(v.phone),
    email: optional(v.email),
    ...(moved ? { ...place(v), village_id: null, village: null } : {}),
  });
  for (const p of before.projects) {
    if (EDITABLE.includes(p.status) && p.sector !== v.sector) {
      await projectService.update(ctx.organizationId, ctx.userId, p.id, { sector: v.sector });
    }
  }
  return { outcome: 'UPDATED' as const, id: companyId };
}
