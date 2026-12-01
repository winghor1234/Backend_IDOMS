import type { PrismaClient, ProjectStatus, Sector } from '@/generated/prisma/client';

/**
 * Obligation-tracking sample data on the flagship org: the companies of the HTML prototype,
 * each with one project in a different registration status, so every screen has something.
 *
 * Idempotent: companies upsert on (org, tin), projects on (org, code); licenses/contacts are
 * replaced. The PRJ sequence is moved past the seeded codes so new registrations don't clash.
 */
interface SampleProject {
  code: string;
  company: { tin: string; name: string; name_en: string; contact: string; position: string; phone: string };
  name?: string;
  sector: Sector;
  capacity?: [number, string];
  province: string;
  district: string;
  village: string;
  licenseEnd: string;
  status: ProjectStatus;
}

const SAMPLES: SampleProject[] = [
  { code: 'PRJ-0001', company: { tin: '0100-123456', name: 'ບໍລິສັດ ແສງດາວ ຈຳກັດ', name_en: 'Saengdao Co., Ltd.', contact: 'ທ້າວ ບຸນມີ', position: 'ຜູ້ຈັດການ', phone: '020 5551 2345' }, name: 'ເຂື່ອນໄຟຟ້າ ນ້ຳງື່ມ 5', sector: 'ENERGY', capacity: [120, 'MW'], province: 'ນະຄອນຫຼວງວຽງຈັນ', district: 'ໄຊທານີ', village: 'ໂພນສະອາດ', licenseEnd: '2026-11-20', status: 'ACTIVE' },
  { code: 'PRJ-0002', company: { tin: '0100-654321', name: 'ຮ້ານ ວັງວຽງ ການຄ້າ', name_en: 'Vangvieng Trading', contact: 'ນາງ ແກ້ວ', position: 'ເຈົ້າຂອງ', phone: '020 5552 6789' }, sector: 'FACTORY', province: 'ແຂວງວຽງຈັນ', district: 'ວັງວຽງ', village: 'ວັງວຽງ', licenseEnd: '2027-03-05', status: 'ACTIVE' },
  { code: 'PRJ-0003', company: { tin: '0200-778899', name: 'ບໍລິສັດ ນ້ຳຮຸ່ງ ກໍ່ສ້າງ', name_en: 'Namhung Construction', contact: 'ທ້າວ ສຸລິຍາ', position: 'ຮອງຜູ້ອຳນວຍການ', phone: '020 5553 1111' }, sector: 'FACTORY', province: 'ຫຼວງພະບາງ', district: 'ຫຼວງພະບາງ', village: 'ພູສີ', licenseEnd: '2027-01-15', status: 'ACTIVE' },
  { code: 'PRJ-0004', company: { tin: '0300-112233', name: 'ຫ້າງຮ້ານ ໄຊຍະເດດ', name_en: 'Xayadeth', contact: 'ນາງ ມະນີ', position: 'ຜູ້ຈັດການ', phone: '020 5554 2222' }, sector: 'AGRICULTURE', capacity: [350, 'HA'], province: 'ສະຫວັນນະເຂດ', district: 'ໄກສອນ', village: 'ນາແກ', licenseEnd: '2028-06-30', status: 'PENDING_REVIEW' },
  { code: 'PRJ-0005', company: { tin: '0100-445566', name: 'ບໍລິສັດ ຈັນທະວົງ ຂົນສົ່ງ', name_en: 'Chanthavong Transport', contact: 'ທ້າວ ຄຳຫຼ້າ', position: 'ຜູ້ອຳນວຍການ', phone: '020 5555 3333' }, sector: 'OTHER', province: 'ນະຄອນຫຼວງວຽງຈັນ', district: 'ສີສັດຕະນາກ', village: 'ທົ່ງກາງ', licenseEnd: '2027-09-01', status: 'DRAFT' },
  { code: 'PRJ-0006', company: { tin: '0400-998877', name: 'ບໍລິສັດ ດອກຈຳປາ ຈຳກັດ', name_en: 'Dokchampa Co., Ltd.', contact: 'ນາງ ດາລາ', position: 'ຜູ້ຈັດການການເງິນ', phone: '020 5556 4444' }, name: 'ໂຮງໄຟຟ້າແສງຕາເວັນ ປາກເຊ', sector: 'ENERGY', capacity: [45, 'MW'], province: 'ຈຳປາສັກ', district: 'ປາກເຊ', village: 'ບ້ານໂພນສະຫວັນ', licenseEnd: '2026-12-10', status: 'ACTIVE' },
  { code: 'PRJ-0007', company: { tin: '0500-334455', name: 'ຮ້ານ ມະໂນໄຊ', name_en: 'Manoxay Shop', contact: 'ທ້າວ ມະໂນ', position: 'ເຈົ້າຂອງ', phone: '020 5557 5555' }, sector: 'AGRICULTURE', capacity: [80, 'HA'], province: 'ຈຳປາສັກ', district: 'ຈຳປາສັກ', village: 'ວັດພູ', licenseEnd: '2027-04-20', status: 'RETURNED' },
  { code: 'PRJ-0008', company: { tin: '0600-221100', name: 'ບໍລິສັດ ພູຄຳ ອຸດສາຫະກຳ', name_en: 'Phoukham Industry', contact: 'ທ້າວ ພູວົງ', position: 'ຜູ້ອຳນວຍການ', phone: '020 5558 6666' }, name: 'ບໍ່ຄຳ ພູຄຳ', sector: 'MINING', capacity: [250000, 'TON_YEAR'], province: 'ຜົ້ງສາລີ', district: 'ບຸນເໜືອ', village: 'ບຸນເໜືອ', licenseEnd: '2029-02-01', status: 'ACTIVE' },
];

export async function seedInspection(
  prisma: PrismaClient,
  orgId: bigint,
  actors: { tracking: bigint; reviewer: bigint; approver: bigint },
): Promise<void> {
  for (const [i, s] of SAMPLES.entries()) {
    const c = s.company;
    const company = await prisma.company.upsert({
      where: { organization_id_tin: { organization_id: orgId, tin: c.tin } },
      update: { name: c.name, name_en: c.name_en, province: s.province, deleted_at: null },
      create: { organization_id: orgId, tin: c.tin, name: c.name, name_en: c.name_en, province: s.province, district: s.district, village: s.village, phone: c.phone, created_by: actors.tracking },
    });
    await prisma.companyContact.deleteMany({ where: { company_id: company.id } });
    await prisma.companyContact.create({
      data: { organization_id: orgId, company_id: company.id, full_name: c.contact, position: c.position, phone: c.phone, whatsapp: c.phone,
        // Demo address (`.test` never delivers) so the reminder email path has someone to write to.
        email: `${s.code.toLowerCase()}@demo.test`, is_primary: true },
    });

    const approved = s.status === 'ACTIVE';
    const data = {
      company_id: company.id,
      name: s.name ?? c.name,
      sector: s.sector,
      capacity_value: s.capacity?.[0] ?? null,
      capacity_unit: s.capacity?.[1] ?? null,
      province: s.province,
      district: s.district,
      village: s.village,
      status: s.status,
      approved_by: approved ? actors.approver : null,
      approved_at: approved ? new Date('2026-09-01T00:00:00Z') : null,
      deleted_at: null,
    };
    const project = await prisma.project.upsert({
      where: { organization_id_code: { organization_id: orgId, code: s.code } },
      update: data,
      create: { organization_id: orgId, code: s.code, created_by: actors.tracking, ...data },
    });

    await prisma.projectLicense.deleteMany({ where: { project_id: project.id } });
    await prisma.projectLicense.createMany({
      data: [
        { organization_id: orgId, project_id: project.id, type: 'BUSINESS_LICENSE', number: `BL-${2020 + (i % 5)}-${1000 + i}`, issued_date: new Date('2024-01-15'), expiry_date: new Date(s.licenseEnd) },
        { organization_id: orgId, project_id: project.id, type: 'ECC', number: `ECC-${3000 + i}`, issued_date: new Date('2024-02-01') },
      ],
    });

    // Approval trail matching the status.
    await prisma.approvalRequest.deleteMany({ where: { organization_id: orgId, entity_type: 'project', entity_id: project.id } });
    if (s.status !== 'DRAFT') {
      const done = s.status === 'ACTIVE';
      const returned = s.status === 'RETURNED';
      await prisma.approvalRequest.create({
        data: {
          organization_id: orgId,
          type: 'PROJECT_REGISTER',
          entity_type: 'project',
          entity_id: project.id,
          status: done ? 'APPROVED' : returned ? 'RETURNED' : 'PENDING',
          current_step: done || returned ? 3 : 2,
          submitted_by: actors.tracking,
          submitted_at: new Date('2026-08-20T00:00:00Z'),
          completed_at: done || returned ? new Date('2026-09-01T00:00:00Z') : null,
          steps: {
            create: [
              { step_no: 1, role: 'PROPOSER', department: 'TRACKING', decision: 'APPROVED', actor_id: actors.tracking, decided_at: new Date('2026-08-20T00:00:00Z') },
              done || returned
                ? { step_no: 2, role: 'REVIEWER', department: 'INSPECTION', decision: returned ? 'RETURNED' : 'APPROVED', actor_id: actors.reviewer, comment: returned ? 'ເລກ TIN ບໍ່ກົງກັບໃບທະບຽນ ກະລຸນາກວດຄືນ' : null, decided_at: new Date('2026-08-25T00:00:00Z') }
                : { step_no: 2, role: 'REVIEWER', department: 'INSPECTION' },
              done
                ? { step_no: 3, role: 'APPROVER', department: 'INSPECTION', decision: 'APPROVED', actor_id: actors.approver, decided_at: new Date('2026-09-01T00:00:00Z') }
                : { step_no: 3, role: 'APPROVER', department: 'INSPECTION' },
            ],
          },
        },
      });
    }
  }

  // Move the PRJ sequence past EVERY existing code — not just the samples: projects registered
  // since the last seed (PRJ-0009 …) must not be handed out again on the next create.
  const codes = await prisma.project.findMany({ where: { organization_id: orgId }, select: { code: true } });
  const highest = Math.max(SAMPLES.length, ...codes.map((p) => Number(/^PRJ-(\d+)$/.exec(p.code)?.[1] ?? 0)));
  await prisma.documentSequence.upsert({
    where: { organization_id_doc_type_period_key: { organization_id: orgId, doc_type: 'PRJ', period_key: '' } },
    update: { last_no: highest },
    create: { organization_id: orgId, doc_type: 'PRJ', period_key: '', last_no: highest },
  });
  console.log(`  ✓ inspection: ${SAMPLES.length} companies + projects (with licenses, contacts, approval trail)`);
}
