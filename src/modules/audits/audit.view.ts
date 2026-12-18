import type { AuditFinding } from '@/generated/prisma/client';
import type { ActorLookup } from '@/common/people/actor-name.repository';
import { isoDate } from '@/common/utils/date-only';
import type { AuditRow } from '@/modules/audits/audit.repository';
import { tabOf } from '@/modules/audits/audit.rules';
import type { AuditListItem, FindingView } from '@/modules/audits/audit.types';

type ListSource = Pick<AuditRow, 'id' | 'code' | 'type' | 'year' | 'status' | 'score' | 'verdict' | 'visit_date' | 'due_date' | 'lead_id' | 'project'>;

/** One audit as a list row; `who` names the lead. */
export function toListItem(a: ListSource, who: ActorLookup): AuditListItem {
  const p = a.project;
  return {
    id: a.id,
    code: a.code,
    type: a.type,
    year: a.year,
    status: a.status,
    tab: tabOf(a.status === 'SUBMITTED' ? a.verdict : null),
    score: a.status === 'SUBMITTED' ? a.score : null,
    verdict: a.status === 'SUBMITTED' ? a.verdict : null,
    visit_date: isoDate(a.visit_date),
    due_date: a.due_date ? isoDate(a.due_date) : null,
    lead: who(a.lead_id),
    business: {
      project_id: p.id,
      code: p.code,
      name: p.name,
      company: p.company.name,
      tin: p.company.tin,
      sector: p.sector,
      province: p.province,
      district: p.district,
    },
  };
}

export function toFinding(f: AuditFinding, who: ActorLookup): FindingView {
  return {
    id: f.id,
    code: f.code,
    audit_id: f.audit_id,
    item_id: f.item_id,
    severity: f.severity,
    title: f.title,
    action: f.action,
    due_date: isoDate(f.due_date),
    owner: f.owner,
    status: f.status,
    resolved_at: f.resolved_at?.toISOString() ?? null,
    resolved_by: who(f.resolved_by),
  };
}
