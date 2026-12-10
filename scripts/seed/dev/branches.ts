import type { BranchType, PrismaClient } from '@/generated/prisma/client';

interface BranchSeed {
  code: string;
  name: string;
  type: BranchType;
  province: string;
  district: string;
  area: string;
  phone: string;
}

/** Demo offices; the head office is the main branch. Provinces match the demo companies. */
const BRANCHES: readonly BranchSeed[] = [
  { code: 'HQ-VTE', name: 'ສຳນັກງານໃຫຍ່', type: 'HEAD_OFFICE', province: 'ນະຄອນຫຼວງວຽງຈັນ', district: 'ຈັນທະບູລີ', area: 'ທົ່ວປະເທດ', phone: '021 410 100' },
  { code: 'BR-LPB', name: 'ສາຂາຫຼວງພະບາງ', type: 'PROVINCIAL', province: 'ຫຼວງພະບາງ', district: 'ຫຼວງພະບາງ', area: 'ແຂວງຫຼວງພະບາງ', phone: '071 410 300' },
  { code: 'BR-SVK', name: 'ສາຂາສະຫວັນນະເຂດ', type: 'PROVINCIAL', province: 'ສະຫວັນນະເຂດ', district: 'ໄກສອນ ພົມວິຫານ', area: 'ແຂວງສະຫວັນນະເຂດ', phone: '041 410 400' },
  { code: 'BR-CPS', name: 'ສາຂາຈຳປາສັກ', type: 'PROVINCIAL', province: 'ຈຳປາສັກ', district: 'ປາກເຊ', area: 'ແຂວງຈຳປາສັກ', phone: '031 410 500' },
];

/**
 * ສາຂາ for the demo organization (idempotent, by code). Companies without a branch go to the
 * branch of their province (else the head office); staff without one go to the head office.
 * Needs the geo areas (`seedGeoAreas`) first.
 */
export async function seedBranches(prisma: PrismaClient, orgId: bigint): Promise<{ branches: number; linked: number }> {
  const areas = await prisma.geoArea.findMany({
    where: { organization_id: orgId, level: { in: ['PROVINCE', 'DISTRICT'] } },
    select: { id: true, level: true, parent_id: true, name_lo: true },
  });
  const province = (name: string) => areas.find((a) => a.level === 'PROVINCE' && a.name_lo === name);
  const district = (parentId: bigint, name: string) => areas.find((a) => a.parent_id === parentId && a.name_lo === name);

  const byProvince = new Map<string, bigint>();
  let headOffice: bigint | null = null;
  for (const b of BRANCHES) {
    const p = province(b.province);
    const d = p ? district(p.id, b.district) : undefined;
    const data = {
      name: b.name,
      type: b.type,
      area: b.area,
      phone: b.phone,
      email: `${b.code.toLowerCase()}@demo.test`,
      province_id: p?.id ?? null,
      province: p?.name_lo ?? null,
      district_id: d?.id ?? null,
      district: d?.name_lo ?? null,
      is_main: b.type === 'HEAD_OFFICE',
    };
    const row = await prisma.branch.upsert({
      where: { organization_id_code: { organization_id: orgId, code: b.code } },
      create: { organization_id: orgId, code: b.code, ...data },
      update: {},
    });
    if (row.is_main) headOffice = row.id;
    if (p) byProvince.set(p.id.toString(), row.id);
  }
  if (!headOffice) return { branches: BRANCHES.length, linked: 0 };

  let linked = 0;
  const companies = await prisma.company.findMany({ where: { organization_id: orgId, branch_id: null }, select: { id: true, province_id: true } });
  for (const c of companies) {
    const branchId = (c.province_id && byProvince.get(c.province_id.toString())) || headOffice;
    await prisma.company.update({ where: { id: c.id }, data: { branch_id: branchId } });
    linked++;
  }
  const members = await prisma.organizationMember.updateMany({
    where: { organization_id: orgId, branch_id: null, deleted_at: null },
    data: { branch_id: headOffice },
  });
  return { branches: BRANCHES.length, linked: linked + members.count };
}
