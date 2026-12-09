import type { GeoLevel, PrismaClient } from '@/generated/prisma/client';

/**
 * ແຂວງ / ເມືອງ / ບ້ານ of Lao PDR — the same list the registration form used until now
 * (`frontend/src/modules/common/model/locations.ts`). Province codes are the official
 * province numbers (P01 Vientiane Capital … P18 Xaisomboun). District codes are the
 * province number plus the district's place in the list (D0101 …), village codes extend
 * the district's (V010101 …). Districts and villages have no English name yet — the
 * administrator adds them in ພູມສາດ.
 */
interface ProvinceSeed {
  no: string;
  lo: string;
  en: string;
  districts: Record<string, readonly string[]>;
}

const PROVINCES: readonly ProvinceSeed[] = [
  {
    no: '01',
    lo: 'ນະຄອນຫຼວງວຽງຈັນ',
    en: 'Vientiane Capital',
    districts: {
      ຈັນທະບູລີ: ['ຫັດສະດີ', 'ມີໄຊ', 'ອານຸ', 'ຫາຍໂສກ', 'ສີສະເກດ', 'ວັດຈັນ'],
      ສີໂຄດຕະບອງ: ['ດົງນາໂຊກ', 'ໜອງດ້ວງ', 'ສີໄຄ', 'ດອນກອຍ'],
      ໄຊເສດຖາ: ['ໂພນໄຊ', 'ໂພນທັນ', 'ໜອງບອນ', 'ທາດຫຼວງ'],
      ສີສັດຕະນາກ: ['ທາດຂາວ', 'ສີສັດຕະນາກ', 'ດົງປາລານ'],
      ນາຊາຍທອງ: [],
      ໄຊທານີ: ['ດົງໂດກ', 'ໂພນສະຫວ່າງ'],
      ຫາດຊາຍຟອງ: [],
      ສັງທອງ: [],
      ປາກງື່ມ: [],
    },
  },
  {
    no: '02',
    lo: 'ຜົ້ງສາລີ',
    en: 'Phongsaly',
    districts: { ຜົ້ງສາລີ: [], ໃໝ່: [], ຂວາ: [], ສຳພັນ: [], ບຸນເໜືອ: [], ຍອດອູ: [], ບຸນໃຕ້: [] },
  },
  { no: '03', lo: 'ຫຼວງນ້ຳທາ', en: 'Luang Namtha', districts: { ຫຼວງນ້ຳທາ: [], ສິງ: [], ລອງ: [], ວຽງພູຄາ: [], ນາແລ: [] } },
  {
    no: '04',
    lo: 'ອຸດົມໄຊ',
    en: 'Oudomxay',
    districts: { ໄຊ: [], ຫຼາ: [], ນາໝໍ້: [], ງາ: [], ແບ່ງ: [], ຮຸນ: [], ປາກແບ່ງ: [] },
  },
  { no: '05', lo: 'ບໍ່ແກ້ວ', en: 'Bokeo', districts: { ຫ້ວຍຊາຍ: [], ຕົ້ນເຜິ້ງ: [], ເມິງ: [], ຜາອຸດົມ: [], ປາກທາ: [] } },
  {
    no: '06',
    lo: 'ຫຼວງພະບາງ',
    en: 'Luang Prabang',
    districts: {
      ຫຼວງພະບາງ: [],
      ຊຽງເງິນ: [],
      ນານ: [],
      ປາກອູ: [],
      ນ້ຳບາກ: [],
      ງອຍ: [],
      ປາກແຊງ: [],
      ໂພນໄຊ: [],
      ຈອມເພັດ: [],
      ວຽງຄຳ: [],
      ພູຄູນ: [],
      ໂພນທອງ: [],
    },
  },
  {
    no: '07',
    lo: 'ຫົວພັນ',
    en: 'Houaphanh',
    districts: {
      ຊຳເໜືອ: [],
      ຊຽງຄໍ້: [],
      ວຽງທອງ: [],
      ວຽງໄຊ: [],
      ຫົວເມືອງ: [],
      ຊຳໃຕ້: [],
      ສົບເບົາ: [],
      ແອດ: [],
      ກວັນ: [],
      ຊ່ອນ: [],
    },
  },
  {
    no: '08',
    lo: 'ໄຊຍະບູລີ',
    en: 'Xayaboury',
    districts: {
      ໄຊຍະບູລີ: [],
      ຄອບ: [],
      ຫົງສາ: [],
      ເງິນ: [],
      ຊຽງຮ່ອນ: [],
      ພຽງ: [],
      ປາກລາຍ: [],
      ແກ່ນທ້າວ: [],
      ບໍ່ແຕນ: [],
      ທົ່ງມີໄຊ: [],
      ໄຊຊະຖານ: [],
    },
  },
  {
    no: '09',
    lo: 'ຊຽງຂວາງ',
    en: 'Xiengkhouang',
    districts: { ແປກ: [], ຄຳ: [], ໜອງແຮດ: [], ຄູນ: [], ໝອກໃໝ່: [], ພູກູດ: [], ຜາໄຊ: [] },
  },
  {
    no: '10',
    lo: 'ແຂວງວຽງຈັນ',
    en: 'Vientiane Province',
    districts: {
      ໂພນໂຮງ: [],
      ທຸລະຄົມ: [],
      ແກ້ວອຸດົມ: [],
      ກາສີ: [],
      ວັງວຽງ: [],
      ເຟືອງ: [],
      ຊະນະຄາມ: [],
      ແມດ: [],
      ຫີນເຫີບ: [],
      ວຽງຄຳ: [],
      ໝື່ນ: [],
    },
  },
  {
    no: '11',
    lo: 'ບໍລິຄຳໄຊ',
    en: 'Bolikhamxay',
    districts: { ປາກຊັນ: [], ທ່າພະບາດ: [], ປາກກະດິງ: [], ບໍລິຄັນ: [], ຄຳເກີດ: [], ວຽງທອງ: [], ໄຊຈຳພອນ: [] },
  },
  {
    no: '12',
    lo: 'ຄຳມ່ວນ',
    en: 'Khammouane',
    districts: {
      ທ່າແຂກ: [],
      ມະຫາໄຊ: [],
      ໜອງບົກ: [],
      ຫີນບູນ: [],
      ຍົມມະລາດ: [],
      ບົວລະພາ: [],
      ນາກາຍ: [],
      ເຊບັ້ງໄຟ: [],
      ໄຊບົວທອງ: [],
      ຄູນຄຳ: [],
    },
  },
  {
    no: '13',
    lo: 'ສະຫວັນນະເຂດ',
    en: 'Savannakhet',
    districts: {
      'ໄກສອນ ພົມວິຫານ': [],
      ອຸທຸມພອນ: [],
      ອາດສະພັງທອງ: [],
      ພີນ: [],
      ເຊໂປນ: [],
      ນອງ: [],
      ທ່າປາງທອງ: [],
      ສອງຄອນ: [],
      ຈຳພອນ: [],
      ຊົນນະບູລີ: [],
      ໄຊບູລີ: [],
      ວິລະບູລີ: [],
      ອາດສະພອນ: [],
      ໄຊພູທອງ: [],
      ພະລານໄຊ: [],
    },
  },
  {
    no: '14',
    lo: 'ສາລະວັນ',
    en: 'Salavan',
    districts: { ສາລະວັນ: [], ຕະໂອ້ຍ: [], ຕຸ້ມລານ: [], ລະຄອນເພັງ: [], ວາປີ: [], ຄົງເຊໂດນ: [], ເລົ່າງາມ: [], ສະມ້ວຍ: [] },
  },
  { no: '15', lo: 'ເຊກອງ', en: 'Sekong', districts: { ລະມາມ: [], ກະລຶມ: [], ດາກຈຶງ: [], ທ່າແຕງ: [] } },
  {
    no: '16',
    lo: 'ຈຳປາສັກ',
    en: 'Champasak',
    districts: {
      ປາກເຊ: [],
      ຊະນະສົມບູນ: [],
      ບາຈຽງຈະເລີນສຸກ: [],
      ປາກຊ່ອງ: [],
      ປະທຸມພອນ: [],
      ໂພນທອງ: [],
      ຈຳປາສັກ: [],
      ສຸຂຸມາ: [],
      ມູນລະປາໂມກ: [],
      ໂຂງ: [],
    },
  },
  { no: '17', lo: 'ອັດຕະປື', en: 'Attapeu', districts: { ໄຊເສດຖາ: [], ສາມັກຄີໄຊ: [], ສະໜາມໄຊ: [], ສານໄຊ: [], ພູວົງ: [] } },
  { no: '18', lo: 'ໄຊສົມບູນ', en: 'Xaisomboun', districts: { ອະນຸວົງ: [], ລ້ອງແຈ້ງ: [], ລ້ອງຊານ: [], ຮົ່ມ: [], ທ່າໂທມ: [] } },
];

const two = (i: number) => String(i + 1).padStart(2, '0');

/**
 * Creates the areas that are missing (matched on org + code). Never overwrites an existing
 * row, so names or flags the administrator changed survive a re-run. Returns how many were added.
 */
export async function seedGeoAreas(prisma: PrismaClient, orgId: bigint): Promise<number> {
  let added = 0;
  const ensure = async (level: GeoLevel, code: string, nameLo: string, nameEn: string | null, parentId: bigint | null) => {
    const found = await prisma.geoArea.findUnique({
      where: { organization_id_code: { organization_id: orgId, code } },
      select: { id: true },
    });
    if (found) return found.id;
    const row = await prisma.geoArea.create({
      data: { organization_id: orgId, level, code, name_lo: nameLo, name_en: nameEn, parent_id: parentId },
      select: { id: true },
    });
    added += 1;
    return row.id;
  };

  for (const p of PROVINCES) {
    const provinceId = await ensure('PROVINCE', `P${p.no}`, p.lo, p.en, null);
    const districts = Object.entries(p.districts);
    for (const [di, [district, villages]] of districts.entries()) {
      const dCode = `${p.no}${two(di)}`;
      const districtId = await ensure('DISTRICT', `D${dCode}`, district, null, provinceId);
      for (const [vi, village] of villages.entries()) {
        await ensure('VILLAGE', `V${dCode}${two(vi)}`, village, null, districtId);
      }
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
