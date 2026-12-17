import type { MessageCategory, MessageChannel, PrismaClient } from '@/generated/prisma/client';

/**
 * ການແຈ້ງເຕືອນ: the built-in templates and the design's default reminder rules (same as the
 * `notifications_ntf` migration, for organizations created later). Idempotent: existing
 * templates / rules are left as the administrator edited them.
 */
export const BUILTIN_TEMPLATES: { code: string; name: string; category: MessageCategory; subject: string; body: string }[] = [
  {
    code: 'BEFORE_DUE',
    name: 'ເຕືອນກ່ອນຄົບກຳນົດຊຳລະ',
    category: 'OBLIGATION',
    subject: 'ເຕືອນກຳນົດຊຳລະ {ເລກພັນທະ}',
    body: 'ຮຽນ {ຜູ້ຕິດຕໍ່}, ພັນທະ {ເລກພັນທະ} ຍອດ {ຍອດເງິນ} ຈະຄົບກຳນົດວັນທີ {ວັນຄົບກຳນົດ} (ເຫຼືອ {ເຫຼືອ}).',
  },
  {
    code: 'OVERDUE',
    name: 'ແຈ້ງເກີນກຳນົດ',
    category: 'OBLIGATION',
    subject: 'ພັນທະ {ເລກພັນທະ} ເກີນກຳນົດ',
    body: '{ຊື່ທຸລະກິດ}: ພັນທະ {ເລກພັນທະ} ຍອດ {ຍອດເງິນ} ເກີນກຳນົດ {ວັນຄົບກຳນົດ}. ກະລຸນາຊຳລະໂດຍໄວ.',
  },
  {
    code: 'LICENSE_EXPIRY',
    name: 'ເຕືອນໃບອະນຸຍາດໃກ້ໝົດອາຍຸ',
    category: 'OBLIGATION',
    subject: 'ໃບອະນຸຍາດ {ເລກພັນທະ} ໃກ້ໝົດອາຍຸ',
    body: 'ຮຽນ {ຜູ້ຕິດຕໍ່}, ໃບອະນຸຍາດ {ເລກພັນທະ} ຂອງ {ຊື່ທຸລະກິດ} ຈະໝົດອາຍຸວັນທີ {ວັນຄົບກຳນົດ}. ກະລຸນາຕໍ່ອາຍຸກ່ອນກຳນົດ.',
  },
  {
    code: 'ASSESSMENT_RESULT',
    name: 'ຜົນການປະເມີນ',
    category: 'ASSESSMENT',
    subject: 'ຜົນການປະເມີນຂອງ {ຊື່ທຸລະກິດ}',
    body: 'ຜົນການປະເມີນຂອງ {ຊື່ທຸລະກິດ} ອອກແລ້ວ. ເບິ່ງລາຍລະອຽດກັບເຈົ້າໜ້າທີ່.',
  },
  {
    code: 'REPORT_RECEIVED',
    name: 'ຮັບບົດລາຍງານແລ້ວ',
    category: 'REPORT',
    subject: 'ໄດ້ຮັບບົດລາຍງານແລ້ວ',
    body: 'ກົມໄດ້ຮັບບົດລາຍງານຂອງ {ຊື່ທຸລະກິດ} ແລ້ວ. ຜົນການກວດຈະແຈ້ງພາຍຫຼັງ.',
  },
];

const DEFAULT_RULES: { offset_days: number; channels: MessageChannel[]; template: string }[] = [
  { offset_days: 30, channels: ['EMAIL'], template: 'BEFORE_DUE' },
  { offset_days: 7, channels: ['SMS', 'EMAIL'], template: 'BEFORE_DUE' },
  { offset_days: 1, channels: ['SMS'], template: 'BEFORE_DUE' },
  { offset_days: -3, channels: ['SMS', 'EMAIL'], template: 'OVERDUE' },
  { offset_days: -14, channels: ['SMS', 'EMAIL'], template: 'OVERDUE' },
];

/** Returns how many templates were new. Rules are added only for an org that has none yet. */
export async function seedMessaging(prisma: PrismaClient, orgId: bigint): Promise<number> {
  const ids = new Map<string, bigint>();
  let created = 0;
  for (const t of BUILTIN_TEMPLATES) {
    const found = await prisma.messageTemplate.findFirst({ where: { organization_id: orgId, code: t.code }, select: { id: true } });
    const row = found ?? (await prisma.messageTemplate.create({ data: { organization_id: orgId, ...t }, select: { id: true } }));
    if (!found) created++;
    ids.set(t.code, row.id);
  }
  if ((await prisma.reminderRule.count({ where: { organization_id: orgId } })) === 0) {
    await prisma.reminderRule.createMany({
      data: DEFAULT_RULES.map((r) => ({
        organization_id: orgId,
        event: 'PAYMENT_DUE' as const,
        offset_days: r.offset_days,
        channels: r.channels,
        template_id: ids.get(r.template)!,
      })),
    });
  }
  return created;
}
