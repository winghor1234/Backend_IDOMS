import type { ObligationStatus, PrismaClient } from '@/generated/prisma/client';

/**
 * Obligation types + one sample obligation per pipeline stage on the approved (ACTIVE) seed
 * projects, mirroring the prototype's list (ບໍລິສັດ ແສງດາວ ລໍຖ້າກວດກາ, ວັງວຽງ ກຳລັງທວງ …).
 *
 * Idempotent: types upsert on (org, code), obligations on (org, code); their history and
 * approval trail are rebuilt each run. The OB sequences are moved past the seeded codes.
 */
const TYPES = [
  { code: 'MONTHLY', name: 'ພັນທະປະຈຳເດືອນ', frequency: 'MONTHLY', sort_order: 1 },
  { code: 'QUARTERLY', name: 'ພັນທະປະຈຳງວດ', frequency: 'QUARTERLY', sort_order: 2 },
  { code: 'YEARLY', name: 'ພັນທະປະຈຳປີ', frequency: 'YEARLY', sort_order: 3 },
] as const;

interface Sample {
  code: string;
  project: string;
  type: (typeof TYPES)[number]['code'];
  amount: number;
  period: [string, string];
  due: string;
  status: ObligationStatus;
}

const SAMPLES: Sample[] = [
  { code: 'OB-2611-0001', project: 'PRJ-0001', type: 'MONTHLY', amount: 48_500_000, period: ['2026-11-01', '2026-11-30'], due: '2026-12-15', status: 'REVIEW' },
  { code: 'OB-2610-0001', project: 'PRJ-0002', type: 'QUARTERLY', amount: 12_300_000, period: ['2026-07-01', '2026-09-30'], due: '2026-11-12', status: 'COLLECTING' },
  { code: 'OB-2609-0001', project: 'PRJ-0003', type: 'MONTHLY', amount: 96_000_000, period: ['2026-09-01', '2026-09-30'], due: '2026-10-30', status: 'ESCALATED' },
  { code: 'OB-2611-0002', project: 'PRJ-0006', type: 'QUARTERLY', amount: 7_800_000, period: ['2026-10-01', '2026-12-31'], due: '2027-01-15', status: 'NOTIFIED' },
  { code: 'OB-2611-0003', project: 'PRJ-0008', type: 'MONTHLY', amount: 31_200_000, period: ['2026-11-01', '2026-11-30'], due: '2026-12-15', status: 'DRAFT' },
  { code: 'OB-2610-0002', project: 'PRJ-0006', type: 'MONTHLY', amount: 22_400_000, period: ['2026-10-01', '2026-10-31'], due: '2026-11-28', status: 'VERIFYING' },
  { code: 'OB-2611-0004', project: 'PRJ-0002', type: 'QUARTERLY', amount: 5_600_000, period: ['2026-10-01', '2026-12-31'], due: '2027-01-15', status: 'RETURNED' },
  { code: 'OB-2609-0002', project: 'PRJ-0008', type: 'MONTHLY', amount: 64_000_000, period: ['2026-09-01', '2026-09-30'], due: '2026-10-20', status: 'CLOSED' },
];

type Actor = 'tracking' | 'reviewer' | 'approver' | 'finance';
type Step = [ObligationStatus | null, ObligationStatus, string, Actor, string | null];
const CREATED: Step[] = [[null, 'DRAFT', 'CREATE', 'tracking', null]];
const SUBMITTED: Step[] = [...CREATED, ['DRAFT', 'REVIEW', 'SUBMIT', 'tracking', null]];
const NOTIFIED: Step[] = [
  ...SUBMITTED,
  ['REVIEW', 'REVIEW', 'REVIEW', 'reviewer', null],
  ['REVIEW', 'NOTIFIED', 'APPROVE', 'approver', null],
];
const COLLECTING: Step[] = [...NOTIFIED, ['NOTIFIED', 'COLLECTING', 'COLLECT', 'tracking', 'ເກີນກຳນົດ ເຕືອນຄັ້ງທີ 1 ແລ້ວ']];
const VERIFYING: Step[] = [...NOTIFIED, ['NOTIFIED', 'VERIFYING', 'RECORD_PAYMENT', 'tracking', 'PM · ໂອນທະນາຄານ BCEL']];

/** The status path a sample walked to reach its status, as history rows. */
const PATH: Partial<Record<ObligationStatus, Step[]>> = {
  DRAFT: CREATED,
  REVIEW: SUBMITTED,
  RETURNED: [...SUBMITTED, ['REVIEW', 'RETURNED', 'RETURN', 'reviewer', 'ຍອດບໍ່ກົງກັບສັນຍາ ກະລຸນາກວດຄືນ']],
  NOTIFIED,
  COLLECTING,
  ESCALATED: [...COLLECTING, ['COLLECTING', 'ESCALATED', 'ESCALATE', 'approver', 'ອະນຸມັດສົ່ງໃບທວງຂັ້ນສູງ']],
  VERIFYING,
  CLOSED: [...VERIFYING, ['VERIFYING', 'CLOSED', 'VERIFY_PAYMENT', 'finance', 'RC']],
};

const APPROVED_STATUSES: ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED', 'VERIFYING', 'CLOSED'];

export async function seedObligations(
  prisma: PrismaClient,
  orgId: bigint,
  actors: Record<Actor, bigint>,
): Promise<void> {
  const bcel = await prisma.bank.upsert({
    where: { organization_id_code: { organization_id: orgId, code: 'BCEL' } },
    update: {},
    create: { organization_id: orgId, code: 'BCEL', name: 'BCEL' },
  });
  const typeId = new Map<string, bigint>();
  for (const t of TYPES) {
    const row = await prisma.obligationType.upsert({
      where: { organization_id_code: { organization_id: orgId, code: t.code } },
      update: { name: t.name, frequency: t.frequency, sort_order: t.sort_order, is_active: true },
      create: { organization_id: orgId, code: t.code, name: t.name, frequency: t.frequency, sort_order: t.sort_order },
    });
    typeId.set(t.code, row.id);
  }

  for (const [i, s] of SAMPLES.entries()) {
    const project = await prisma.project.findFirst({ where: { organization_id: orgId, code: s.project }, select: { id: true } });
    if (!project) continue;
    const amount = BigInt(s.amount);
    const closed = s.status === 'CLOSED';
    const approved = APPROVED_STATUSES.includes(s.status);
    const day = (n: number) => new Date(Date.UTC(2026, 9, 1 + n));
    const data = {
      project_id: project.id,
      obligation_type_id: typeId.get(s.type)!,
      period_start: new Date(s.period[0]),
      period_end: new Date(s.period[1]),
      due_date: new Date(s.due),
      amount,
      paid_total: closed ? amount : 0n,
      balance: closed ? 0n : amount,
      status: s.status,
      // Where "ຂໍຫຼັກຖານເພີ່ມ" sends it back to (the VERIFYING path came from NOTIFIED).
      previous_status: s.status === 'VERIFYING' ? ('NOTIFIED' as const) : null,
      approved_by: approved ? actors.approver : null,
      approved_at: approved ? day(i + 2) : null,
      notified_at: approved ? day(i + 2) : null,
      closed_at: closed ? day(i + 10) : null,
      deleted_at: null,
    };
    const o = await prisma.obligation.upsert({
      where: { organization_id_code: { organization_id: orgId, code: s.code } },
      update: data,
      create: { organization_id: orgId, code: s.code, created_by: actors.tracking, ...data },
    });

    // A payment for the samples that reached finance: waiting (VERIFYING) or verified (CLOSED).
    // Codes are derived from the obligation's (PM-/RC- + the OB period and number).
    const paid = s.status === 'VERIFYING' || closed;
    const pmCode = s.code.replace('OB-', 'PM-');
    const rcCode = s.code.replace('OB-', 'RC-');
    await prisma.paymentAllocation.deleteMany({ where: { obligation_id: o.id } });
    if (paid) {
      const payment = {
        company_id: (await prisma.project.findUniqueOrThrow({ where: { id: project.id }, select: { company_id: true } })).company_id,
        amount,
        paid_date: day(i + 4),
        channel: 'BANK_TRANSFER' as const,
        bank_id: bcel.id,
        bank_reference: `BCEL-${s.code.slice(3)}`,
        status: closed ? ('VERIFIED' as const) : ('PENDING_VERIFY' as const),
        receipt_no: closed ? rcCode : null,
        verified_by: closed ? actors.finance : null,
        verified_at: closed ? day(i + 10) : null,
        reject_reason: null,
        created_by: actors.tracking,
        deleted_at: null,
      };
      const p = await prisma.payment.upsert({
        where: { organization_id_code: { organization_id: orgId, code: pmCode } },
        update: payment,
        create: { organization_id: orgId, code: pmCode, ...payment },
      });
      await prisma.paymentAllocation.create({ data: { payment_id: p.id, obligation_id: o.id, amount, created_by: actors.tracking } });
    }

    await prisma.obligationStatusHistory.deleteMany({ where: { obligation_id: o.id } });
    await prisma.obligationStatusHistory.createMany({
      data: (PATH[s.status] ?? CREATED).map(([from, to, action, who, note], j) => ({
        obligation_id: o.id,
        from_status: from,
        to_status: to,
        action,
        note: note === 'RC' ? rcCode : note?.replace(/^PM/, pmCode) ?? null,
        actor_id: actors[who],
        created_at: day(i + j),
      })),
    });

    // Approval trail of the issue request (pending for REVIEW, decided for the rest).
    await prisma.approvalRequest.deleteMany({ where: { organization_id: orgId, entity_type: 'obligation', entity_id: o.id } });
    if (s.status !== 'DRAFT') {
      const returned = s.status === 'RETURNED';
      const pending = s.status === 'REVIEW';
      await prisma.approvalRequest.create({
        data: {
          organization_id: orgId,
          type: 'OBLIGATION_ISSUE',
          entity_type: 'obligation',
          entity_id: o.id,
          status: pending ? 'PENDING' : returned ? 'RETURNED' : 'APPROVED',
          current_step: pending ? 2 : 3,
          submitted_by: actors.tracking,
          submitted_at: day(i + 1),
          completed_at: pending ? null : day(i + 2),
          steps: {
            create: [
              { step_no: 1, role: 'PROPOSER', department: 'TRACKING', decision: 'APPROVED', actor_id: actors.tracking, decided_at: day(i + 1) },
              pending
                ? { step_no: 2, role: 'REVIEWER', department: 'INSPECTION' }
                : { step_no: 2, role: 'REVIEWER', department: 'INSPECTION', decision: returned ? 'RETURNED' : 'APPROVED', actor_id: actors.reviewer, comment: returned ? 'ຍອດບໍ່ກົງກັບສັນຍາ ກະລຸນາກວດຄືນ' : null, decided_at: day(i + 2) },
              pending || returned
                ? { step_no: 3, role: 'APPROVER', department: 'INSPECTION' }
                : { step_no: 3, role: 'APPROVER', department: 'INSPECTION', decision: 'APPROVED', actor_id: actors.approver, decided_at: day(i + 2) },
            ],
          },
        },
      });
    }
  }

  // Move each OB-YYMM sequence past every existing code of that month.
  const codes = await prisma.obligation.findMany({ where: { organization_id: orgId }, select: { code: true } });
  const highest = new Map<string, number>();
  for (const { code } of codes) {
    const [, key, no] = /^OB-(\d{4})-(\d+)$/.exec(code) ?? [];
    if (key && no) highest.set(key, Math.max(highest.get(key) ?? 0, Number(no)));
  }
  for (const [period_key, last_no] of highest) {
    // PM / RC reuse the OB numbers for the samples, so the same floor keeps them clear.
    for (const doc_type of ['OB', 'PM', 'RC']) {
      const cur = await prisma.documentSequence.findUnique({
        where: { organization_id_doc_type_period_key: { organization_id: orgId, doc_type, period_key } },
        select: { last_no: true },
      });
      const floor = Math.max(cur?.last_no ?? 0, last_no);
      await prisma.documentSequence.upsert({
        where: { organization_id_doc_type_period_key: { organization_id: orgId, doc_type, period_key } },
        update: { last_no: floor },
        create: { organization_id: orgId, doc_type, period_key, last_no: floor },
      });
    }
  }
  console.log(`  ✓ obligations: ${TYPES.length} types + ${SAMPLES.length} sample obligations (history, approval trail)`);
}
