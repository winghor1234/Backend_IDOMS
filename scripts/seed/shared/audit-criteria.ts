import type { AuditCategory, PrismaClient } from '@/generated/prisma/client';

/** The design's starter library (`Aud` criteria C-01…C-08, weights add up to 100). */
export const STARTER_CRITERIA: {
  category: AuditCategory;
  name: string;
  weight: number;
  is_mandatory: boolean;
  pass_if: string;
}[] = [
  { category: 'LICENSE', name: 'ໃບອະນຸຍາດດຳເນີນທຸລະກິດຍັງໃຊ້ໄດ້', weight: 15, is_mandatory: true, pass_if: 'ໃບອະນຸຍາດບໍ່ໝົດອາຍຸ ແລະກົງກັບກິດຈະການຈິງ' },
  { category: 'LICENSE', name: 'ປະຕິບັດຕາມເງື່ອນໄຂໃບຢັ້ງຢືນ ECC', weight: 10, is_mandatory: false, pass_if: 'ເງື່ອນໄຂໃນ ECC ຖືກປະຕິບັດຄົບທຸກຂໍ້' },
  { category: 'PAYMENT', name: 'ຊຳລະພັນທະຕາມກຳນົດ', weight: 20, is_mandatory: true, pass_if: 'ທຸກງວດໃນ 12 ເດືອນ ຊຳລະບໍ່ເກີນວັນຄົບກຳນົດ' },
  { category: 'PAYMENT', name: 'ບໍ່ມີຍອດຄ້າງເກີນ 30 ມື້', weight: 10, is_mandatory: false, pass_if: 'ບໍ່ມີຍອດຄ້າງທີ່ເກີນກຳນົດ 30 ມື້' },
  { category: 'ENVIRONMENT', name: 'ລະບົບບຳບັດນ້ຳເສຍເຮັດວຽກປົກກະຕິ', weight: 15, is_mandatory: true, pass_if: 'ບໍ່ມີການລົ້ນ ຫຼືປ່ອຍນ້ຳໂດຍບໍ່ບຳບັດ' },
  { category: 'ENVIRONMENT', name: 'ຄຸນນະພາບນ້ຳຖິ້ມຢູ່ໃນມາດຕະຖານ', weight: 10, is_mandatory: false, pass_if: 'ຜົນກວດ BOD, COD, pH ຜ່ານທຸກໄຕມາດ' },
  { category: 'ENVIRONMENT', name: 'ການຈັດການສິ່ງເສດເຫຼືອອັນຕະລາຍ', weight: 10, is_mandatory: false, pass_if: 'ມີບ່ອນເກັບມິດຊິດ ແລະບັນທຶກການກຳຈັດ' },
  { category: 'REPORTING', name: 'ສົ່ງບົດລາຍງານປະຈຳໄຕມາດຕົງເວລາ', weight: 10, is_mandatory: false, pass_if: 'ສົ່ງຄົບ 4 ໄຕມາດ ພາຍໃນວັນທີ 15 ຂອງເດືອນຖັດໄປ' },
];

/** Adds the starter criteria to an org that has none (an admin edits them afterwards). */
export async function seedAuditCriteria(prisma: PrismaClient, orgId: bigint): Promise<number> {
  if ((await prisma.auditCriterion.count({ where: { organization_id: orgId } })) > 0) return 0;
  await prisma.auditCriterion.createMany({
    data: STARTER_CRITERIA.map((c, i) => ({ organization_id: orgId, code: `C-${String(i + 1).padStart(2, '0')}`, ...c })),
  });
  return STARTER_CRITERIA.length;
}
