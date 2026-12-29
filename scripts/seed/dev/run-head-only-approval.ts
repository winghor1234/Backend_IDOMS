import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from '../shared/access';

/**
 * Bring an existing database to "ຫົວໜ້າ decides alone" (user 2026-12-28) without a reset:
 *  - syncs the system roles (ຝ່າຍກວດກາ → ຜູ້ກວດສອບ, which loses `obligations.review`);
 *  - a PENDING built-in request still waiting at its REVIEWER step: that step becomes the head's
 *    APPROVER step and the old approver step is dropped (no decision was made on either);
 *  - a PUBLISHED workflow with a REVIEW stage is archived, so its type falls back to the built-in
 *    chain (requests already on it keep their version).
 * Run: `npx tsx scripts/seed/dev/run-head-only-approval.ts`
 */
async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await seedPermissions(prisma);
    await seedRoles(prisma);
    const waiting = await prisma.approvalRequest.findMany({
      where: { status: 'PENDING', workflow_id: null, steps: { some: { role: 'REVIEWER', decision: null } } },
      select: { id: true, current_step: true, steps: { select: { id: true, step_no: true, role: true, decision: true } } },
    });
    for (const r of waiting) {
      const review = r.steps.find((s) => s.step_no === r.current_step && s.role === 'REVIEWER');
      const later = r.steps.filter((s) => s.step_no > r.current_step);
      if (!review || later.some((s) => s.decision)) continue;
      await prisma.$transaction([
        prisma.approvalStep.deleteMany({ where: { id: { in: later.map((s) => s.id) } } }),
        prisma.approvalStep.update({ where: { id: review.id }, data: { role: 'APPROVER' } }),
      ]);
      console.log(`  ✓ request ${r.id}: review step → head's approval`);
    }
    const archived = await prisma.approvalWorkflow.updateMany({
      where: { status: 'PUBLISHED', stages: { some: { kind: 'REVIEW' } } },
      data: { status: 'ARCHIVED' },
    });
    console.log(`  ✓ ${archived.count} published workflow(s) with a review stage archived`);
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
