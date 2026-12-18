import type { ActorLookup } from '@/common/people/actor-name.repository';
import { isoDate } from '@/common/utils/date-only';
import type { ComplaintRow } from '@/modules/complaints/complaint.repository';
import { daysBetween, isLate, isOpen } from '@/modules/complaints/complaint.rules';
import type { ComplaintBusiness, ComplaintListItem } from '@/modules/complaints/complaint.types';

type ListSource = Pick<
  ComplaintRow,
  'id' | 'code' | 'title' | 'category' | 'priority' | 'channel' | 'status' | 'received_date' | 'due_date' | 'officer_id' | 'project'
>;

export function toBusiness(p: NonNullable<ComplaintRow['project']>): ComplaintBusiness {
  return { project_id: p.id, code: p.code, name: p.name, company: p.company.name, tin: p.company.tin, province: p.province };
}

/** One complaint as a list row; `who` names the officer. */
export function toListItem(c: ListSource, who: ActorLookup, today: Date): ComplaintListItem {
  const open = isOpen(c.status);
  return {
    id: c.id,
    code: c.code,
    title: c.title,
    category: c.category,
    priority: c.priority,
    channel: c.channel,
    status: c.status,
    received_date: isoDate(c.received_date),
    due_date: isoDate(c.due_date),
    days_left: open ? daysBetween(today, c.due_date) : null,
    late: isLate(c.status, c.due_date, today),
    open,
    officer: who(c.officer_id),
    business: c.project ? toBusiness(c.project) : null,
  };
}
