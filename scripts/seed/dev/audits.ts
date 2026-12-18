import type { AuditMark, PrismaClient } from '@/generated/prisma/client';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { DEFAULT_THRESHOLDS, findingCode, needsFinding, scoreOf, severityOf } from '@/modules/audits/audit.rules';
import { seedAuditCriteria } from '../shared/audit-criteria';

const MARK: Record<string, AuditMark> = { p: 'PASS', x: 'PARTIAL', f: 'FAIL' };
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Demo audits: two years of one business (compare tab), a non-compliant one and two still open. */
const SAMPLES: { project: string; year: number; visit: string; lead: 'reviewer' | 'approver'; marks?: string }[] = [
  { project: 'PRJ-0001', year: 2025, visit: '2025-11-10', lead: 'reviewer', marks: 'pppppxpp' },
  { project: 'PRJ-0001', year: 2026, visit: '2026-11-12', lead: 'reviewer', marks: 'ppxfxxpp' },
  { project: 'PRJ-0002', year: 2026, visit: '2026-11-19', lead: 'approver', marks: 'pxffxxxx' },
  { project: 'PRJ-0006', year: 2026, visit: '2026-12-22', lead: 'approver' },
  { project: 'PRJ-0003', year: 2026, visit: '2026-12-28', lead: 'reviewer' },
];

export async function seedAudits(prisma: PrismaClient, orgId: bigint, actors: { reviewer: bigint; approver: bigint }): Promise<number> {
  await seedAuditCriteria(prisma, orgId);
  if ((await prisma.audit.count({ where: { organization_id: orgId } })) > 0) return 0;
  const criteria = await prisma.auditCriterion.findMany({ where: { organization_id: orgId, is_active: true }, orderBy: { code: 'asc' } });
  let made = 0;
  for (const s of SAMPLES) {
    const project = await prisma.project.findFirst({ where: { organization_id: orgId, code: s.project }, select: { id: true } });
    if (!project) continue;
    const no = await nextDocumentNo(prisma, orgId, 'AUD', String(s.year));
    const code = formatDocumentNo('AUD', no, String(s.year));
    const items = criteria.map((c, i) => ({
      criterion_id: c.id,
      code: c.code,
      category: c.category,
      name: c.name,
      weight: c.weight,
      is_mandatory: c.is_mandatory,
      pass_if: c.pass_if,
      result: s.marks ? (MARK[s.marks[i] ?? 'p'] ?? null) : null,
      note: s.marks && s.marks[i] !== 'p' ? 'ພົບບັນຫາຕອນລົງກວດ' : null,
    }));
    const result = s.marks ? scoreOf(items, DEFAULT_THRESHOLDS) : null;
    const lead = actors[s.lead];
    const audit = await prisma.audit.create({
      data: {
        organization_id: orgId,
        code,
        project_id: project.id,
        type: 'ANNUAL',
        year: s.year,
        visit_date: day(s.visit),
        due_date: day(`${s.year}-12-31`),
        lead_id: lead,
        categories: ['LICENSE', 'PAYMENT', 'ENVIRONMENT', 'REPORTING'],
        status: result ? 'SUBMITTED' : 'OPEN',
        score: result?.score ?? null,
        verdict: result?.verdict ?? null,
        submitted_at: result ? day(s.visit) : null,
        submitted_by: result ? lead : null,
        created_by: lead,
        items: { createMany: { data: items } },
        members: { create: { user_id: s.lead === 'reviewer' ? actors.approver : actors.reviewer } },
      },
      include: { items: true },
    });
    for (const i of audit.items.filter((x) => needsFinding(x.result))) {
      await prisma.auditFinding.create({
        data: {
          organization_id: orgId,
          audit_id: audit.id,
          item_id: i.id,
          code: findingCode(code, i.code),
          severity: severityOf(i.result as AuditMark),
          title: `${i.name}: ${i.note ?? ''}`,
          action: i.pass_if,
          due_date: day(`${s.year}-12-31`),
          status: s.year < 2026 ? 'RESOLVED' : 'OPEN',
          resolved_at: s.year < 2026 ? day(`${s.year}-12-20`) : null,
          resolved_by: s.year < 2026 ? lead : null,
        },
      });
    }
    made++;
  }
  return made;
}
