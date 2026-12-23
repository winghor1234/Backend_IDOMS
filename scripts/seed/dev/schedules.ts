import type { Frequency, ObligationStatus, PrismaClient } from '@/generated/prisma/client';
import type { ObligationTypeCode } from '../shared/obligation-types';

/**
 * Registration sections 5 (ພັນທະ ແລະການຊຳລະ) + 6 (ການແຈ້ງເຕືອນ) of the demo projects — the
 * project's first `ObligationSchedule`, as `PUT /projects/:id/schedule` writes it.
 *
 * Amounts are per MONTH and match the sample obligations (a quarter = × 3). A project whose
 * first obligation is already approved gets its watermark (`last_generated_to`) = the latest
 * sample period end, so the generator carries on from there and prepayment can be tried on the
 * latest cycle. The watermark never moves back: cycles the generator already made stay unique.
 */
interface Section5 {
  frequency: Frequency;
  perMonth: number;
  channel: 'BANK_TRANSFER' | 'TAXRIS' | 'CASH';
  plan: 1 | 6 | 12;
  dueDay: number;
}

const BANK_PLAN = { channel: 'BANK_TRANSFER', dueDay: 15 } as const;

const SECTION5: Record<string, Section5> = {
  'PRJ-0001': { ...BANK_PLAN, frequency: 'MONTHLY', perMonth: 48_500_000, plan: 1 },
  'PRJ-0002': { ...BANK_PLAN, frequency: 'QUARTERLY', perMonth: 4_100_000, plan: 1 },
  'PRJ-0003': { ...BANK_PLAN, frequency: 'MONTHLY', perMonth: 96_000_000, plan: 6 },
  'PRJ-0004': { frequency: 'MONTHLY', perMonth: 5_000_000, channel: 'CASH', plan: 1, dueDay: 20 },
  'PRJ-0005': { frequency: 'MONTHLY', perMonth: 3_500_000, channel: 'TAXRIS', plan: 1, dueDay: 15 },
  'PRJ-0006': { ...BANK_PLAN, frequency: 'QUARTERLY', perMonth: 2_600_000, plan: 12 },
  'PRJ-0007': { frequency: 'YEARLY', perMonth: 1_000_000, channel: 'CASH', plan: 1, dueDay: 15 },
  'PRJ-0008': { ...BANK_PLAN, frequency: 'MONTHLY', perMonth: 31_200_000, plan: 6 },
};

const TYPE_OF: Record<Frequency, ObligationTypeCode> = {
  MONTHLY: 'MONTHLY',
  QUARTERLY: 'QUARTERLY',
  YEARLY: 'YEARLY',
  ONE_TIME: 'MONTHLY',
};

const APPROVED: ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED', 'VERIFYING', 'CLOSED'];

const later = (a: Date | null, b: Date | null) => (!a ? b : !b || a > b ? a : b);

/** The latest period end of a project's obligations, once one of them has been approved. */
async function watermarkOf(prisma: PrismaClient, projectId: bigint): Promise<Date | null> {
  const rows = await prisma.obligation.findMany({
    where: { project_id: projectId, deleted_at: null, status: { not: 'CANCELLED' } },
    select: { status: true, period_end: true },
  });
  if (!rows.some((r) => APPROVED.includes(r.status))) return null;
  return rows.reduce<Date | null>((max, r) => later(max, r.period_end), null);
}

export async function seedSchedules(
  prisma: PrismaClient,
  orgId: bigint,
  typeId: Map<ObligationTypeCode, bigint>,
  actor: bigint,
): Promise<number> {
  let count = 0;
  for (const [code, s] of Object.entries(SECTION5)) {
    const project = await prisma.project.findFirst({ where: { organization_id: orgId, code }, select: { id: true } });
    if (!project) continue;
    const current = await prisma.obligationSchedule.findFirst({
      where: { project_id: project.id, deleted_at: null },
      orderBy: { id: 'asc' },
      select: { id: true, last_generated_to: true },
    });
    const data = {
      obligation_type_id: typeId.get(TYPE_OF[s.frequency])!,
      frequency: s.frequency,
      amount: BigInt(s.perMonth),
      due_day: s.dueDay,
      is_active: true,
      last_generated_to: later(current?.last_generated_to ?? null, await watermarkOf(prisma, project.id)),
      calc_params: {
        pay_channel: s.channel,
        pay_method: s.channel === 'CASH' ? 'CASH' : 'ONLINE',
        bank: s.channel === 'BANK_TRANSFER' ? 'BCEL' : null,
        plan_months: s.plan,
        notify_days: 7,
        notify_channels: ['SMS', 'EMAIL'],
      },
      updated_by: actor,
    };
    if (current) {
      await prisma.obligationSchedule.update({ where: { id: current.id }, data });
    } else {
      await prisma.obligationSchedule.create({
        data: { organization_id: orgId, project_id: project.id, start_date: new Date('2026-01-01'), created_by: actor, ...data },
      });
    }
    count += 1;
  }
  return count;
}
