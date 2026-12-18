import type { ComplaintCategory, ComplaintChannel, ComplaintOutcome, ComplaintPriority, ComplaintStatus, PrismaClient } from '@/generated/prisma/client';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { isoDate, todayUtc } from '@/common/utils/date-only';
import { addDays, dueDateOf } from '@/modules/complaints/complaint.rules';

interface Sample {
  project: string | null;
  ago: number; // days before today it was received
  title: string;
  category: ComplaintCategory;
  priority: ComplaintPriority;
  status: ComplaintStatus;
  channel: ComplaintChannel;
  anonymous?: boolean;
  name: string;
  phone: string;
  place: string;
  description: string;
  request: string;
  outcome?: ComplaintOutcome;
  summary?: string;
  actions?: string;
}

/** Demo complaints in every status (the design's samples, dated relative to today). */
const SAMPLES: Sample[] = [
  { project: 'PRJ-0002', ago: 2, title: 'ຝຸ່ນຈາກລົດຂົນແຮ່ຜ່ານໝູ່ບ້ານ', category: 'AIR', priority: 'HIGH', status: 'NEW', channel: 'PHONE', anonymous: true, name: 'ທ້າວ ສີທອນ ແກ້ວບຸນ', phone: '020 5561 1201', place: 'ບ້ານ ຜາຄຳ, ເມືອງ ວິລະບູລີ', description: 'ລົດຂົນແຮ່ແລ່ນຜ່ານໝູ່ບ້ານຕະຫຼອດມື້ ຝຸ່ນເຂົ້າເຮືອນ ແລະໂຮງຮຽນປະຖົມ', request: 'ໃຫ້ຫົດນ້ຳທາງ ແລະຈຳກັດຄວາມໄວ' },
  { project: 'PRJ-0003', ago: 4, title: 'ສຽງເຄື່ອງຈັກດັງຍາມກາງຄືນ', category: 'NOISE', priority: 'MEDIUM', status: 'RECEIVED', channel: 'ONLINE', name: 'ນາງ ບົວຄຳ ສີລາວົງ', phone: '020 5562 3302', place: 'ບ້ານ ໜອງແຕ່ງ, ເມືອງ ສີໂຄດຕະບອງ', description: 'ໂຮງງານເປີດເຄື່ອງຈັກຫຼັງ 22:00 ຄົນເຖົ້ານອນບໍ່ໄດ້', request: 'ຢຸດເຄື່ອງຈັກສຽງດັງຫຼັງ 22:00' },
  { project: 'PRJ-0001', ago: 8, title: 'ນ້ຳເສຍໄຫຼລົງຫ້ວຍຂ້າງໝູ່ບ້ານ', category: 'WATER', priority: 'CRITICAL', status: 'INVESTIGATING', channel: 'WALK_IN', name: 'ທ້າວ ຄຳດີ ພົມພະກອນ', phone: '020 5563 4403', place: 'ບ້ານ ໂພນສະອາດ, ເມືອງ ຈັນທະບູລີ', description: 'ຫຼັງຝົນຕົກ ມີນ້ຳສີດຳ ແລະມີກິ່ນເໝັນໄຫຼຈາກເຂດໂຄງການລົງຫ້ວຍ ປາຕາຍຫຼາຍໂຕ', request: 'ໃຫ້ຢຸດການປ່ອຍນ້ຳເສຍ ແລະກວດຄຸນນະພາບນ້ຳ' },
  { project: 'PRJ-0004', ago: 9, title: 'ຖິ້ມຂີ້ເຫຍື້ອແຄມແມ່ນ້ຳຊອງ', category: 'WASTE', priority: 'MEDIUM', status: 'ASSIGNED', channel: 'PHONE', name: 'ນາງ ຈັນເພັງ ວົງສະຫວັນ', phone: '020 5564 5504', place: 'ບ້ານ ສະຫວ່າງ, ເມືອງ ວັງວຽງ', description: 'ມີການຖິ້ມຖົງຢາງ ແລະກ່ອງໂຟມແຄມນ້ຳເປັນປະຈຳ', request: 'ໃຫ້ເກັບກວາດ ແລະມີບ່ອນຖິ້ມ' },
  { project: 'PRJ-0005', ago: 9, title: 'ກໍ່ສ້າງຖົມດິນກີດຂວາງທາງນ້ຳ', category: 'LAND', priority: 'HIGH', status: 'REVIEWING', channel: 'LETTER', name: 'ນາຍບ້ານ ໂພນສະຫວັນ', phone: '020 5565 6605', place: 'ບ້ານ ໂພນສະຫວັນ, ເມືອງ ປາກເຊ', description: 'ການຖົມດິນເຮັດໃຫ້ນ້ຳລະບາຍບໍ່ໄດ້ ທົ່ງນາຖືກນ້ຳຖ້ວມ', request: 'ໃຫ້ເປີດທາງລະບາຍນ້ຳຄືນ' },
  { project: 'PRJ-0003', ago: 28, title: 'ຄວັນຈາກປ່ອງໂຮງງານ', category: 'AIR', priority: 'HIGH', status: 'INVESTIGATING', channel: 'PHONE', anonymous: true, name: 'ທ້າວ ແສງອາລຸນ ດາລາ', phone: '020 5566 7706', place: 'ບ້ານ ໜອງແຕ່ງ, ເມືອງ ສີໂຄດຕະບອງ', description: 'ຄວັນດຳອອກຈາກປ່ອງທຸກຕອນເຊົ້າ', request: 'ໃຫ້ກວດລະບົບກອງຄວັນ' },
  { project: 'PRJ-0006', ago: 30, title: 'ກິ່ນເໝັນຈາກບ່ອນໝັກປຸ໋ຍ', category: 'OTHER', priority: 'MEDIUM', status: 'RESOLVED', channel: 'ONLINE', name: 'ນາງ ພອນສະຫວັນ ອິນທະລາດ', phone: '020 5567 8807', place: 'ບ້ານ ຫຼັກ 35, ເມືອງ ປາກຊ່ອງ', description: 'ກິ່ນເໝັນແຮງໃນຍາມແລງ', request: 'ໃຫ້ປົກຄຸມກອງໝັກ', outcome: 'SUBSTANTIATED', summary: 'ກອງໝັກບໍ່ໄດ້ປົກຄຸມຕາມເງື່ອນໄຂ ECC', actions: 'ປົກຄຸມກອງໝັກ ແລະກັບກອງທຸກ 7 ມື້' },
  { project: 'PRJ-0001', ago: 38, title: 'ລະດັບນ້ຳທ້າຍເຂື່ອນຫຼຸດໄວ', category: 'OTHER', priority: 'HIGH', status: 'CLOSED', channel: 'LETTER', name: 'ນາຍບ້ານ ທ່າຊ້າງ', phone: '020 5568 9908', place: 'ບ້ານ ທ່າຊ້າງ, ເມືອງ ຊຽງເງິນ', description: 'ລະດັບນ້ຳຫຼຸດກະທັນຫັນ ເຮືອຫາປາຄ້າງ', request: 'ໃຫ້ແຈ້ງເຕືອນກ່ອນປິດປະຕູນ້ຳ', outcome: 'PARTIAL', summary: 'ການແຈ້ງເຕືອນກ່ອນປິດປະຕູນ້ຳບໍ່ທົ່ວເຖິງ', actions: 'ຕິດຕັ້ງໂທລະໂຄ່ງ ແລະສົ່ງ SMS ຫານາຍບ້ານ' },
  { project: null, ago: 44, title: 'ສຽງລົດຂົນສົ່ງຍາມເຊົ້າ', category: 'NOISE', priority: 'LOW', status: 'REJECTED', channel: 'PHONE', anonymous: true, name: 'ທ້າວ ອຸ່ນເຮືອນ ສຸກດີ', phone: '020 5569 1009', place: 'ບ້ານ ດົງໂດກ, ເມືອງ ໄຊທານີ', description: 'ລົດຂົນສົ່ງອອກແຕ່ 05:00', request: 'ໃຫ້ປ່ຽນເວລາຂົນສົ່ງ', outcome: 'REJECTED', summary: 'ຢູ່ໃນເວລາຂົນສົ່ງທີ່ກົດໝາຍອະນຸຍາດ' },
];

const ASSIGNED: ComplaintStatus[] = ['ASSIGNED', 'INVESTIGATING', 'RESOLVED', 'CLOSED', 'REJECTED'];

/** Adds the demo complaints once (skipped when the org already has some). */
export async function seedComplaints(prisma: PrismaClient, orgId: bigint, actors: { officer: bigint; desk: bigint }): Promise<number> {
  if ((await prisma.complaint.count({ where: { organization_id: orgId } })) > 0) return 0;
  const today = todayUtc();
  let made = 0;
  for (const s of SAMPLES) {
    const project = s.project ? await prisma.project.findFirst({ where: { organization_id: orgId, code: s.project }, select: { id: true } }) : null;
    const received = addDays(today, -s.ago);
    const key = isoDate(received).slice(2, 7).replace('-', '');
    const code = formatDocumentNo('CMP', await nextDocumentNo(prisma, orgId, 'CMP', key), key);
    const decided = s.outcome ? addDays(received, Math.min(s.ago - 1, 12)) : null;
    await prisma.complaint.create({
      data: {
        organization_id: orgId,
        code,
        title: s.title,
        category: s.category,
        priority: s.priority,
        channel: s.channel,
        description: s.description,
        request: s.request,
        place: s.place,
        incident_date: received,
        received_date: received,
        due_date: dueDateOf(received, s.priority),
        project_id: project?.id ?? null,
        is_anonymous: s.anonymous ?? false,
        complainant_name: s.name,
        complainant_phone: s.phone,
        status: s.status,
        officer_id: ASSIGNED.includes(s.status) ? actors.officer : null,
        outcome: s.outcome ?? null,
        summary: s.summary ?? null,
        actions: s.actions ?? null,
        action_due: s.actions && decided ? addDays(decided, 14) : null,
        decided_at: decided,
        decided_by: decided ? (s.outcome === 'REJECTED' ? actors.desk : actors.officer) : null,
        closed_at: s.status === 'CLOSED' && decided ? addDays(decided, 2) : null,
        created_by: actors.desk,
        updated_by: actors.desk,
        entries:
          s.status === 'INVESTIGATING' || s.outcome === 'SUBSTANTIATED' || s.outcome === 'PARTIAL'
            ? { create: { activity: 'SITE_VISIT', date: addDays(received, 1), note: 'ກວດສະຖານທີ່ຮ່ວມກັບຕົວແທນທຸລະກິດ ແລະຜູ້ຮ້ອງ', created_by: actors.officer } }
            : undefined,
      },
    });
    made += 1;
  }
  return made;
}
