import { ConflictError } from '@/common/errors';
import type { DataScope } from '@/common/access/data-scope';
import { type BranchScopeService, branchScopeService } from '@/modules/branches/branch-scope.service';
import { actorNames } from '@/common/people/actor-name.repository';
import { isoDate } from '@/common/utils/date-only';
import { paginate, type Paginated } from '@/common/utils/pagination';
import type { XlsxExport } from '@/common/utils/xlsx';
import { notifyUsers } from '@/modules/notifications/notification.service';
import { type ApprovalRepository, approvalRepository } from '@/modules/approvals/approval.repository';
import { STEP_PERMISSIONS } from '@/modules/approvals/approval.rules';
import { type ApprovalService, approvalService } from '@/modules/approvals/approval.service';
import type { ApprovalRequestView } from '@/modules/approvals/approval.types';
import { type DeskRepository, deskRepository, type HistoryFilter } from '@/modules/approvals/desk.repository';
import { decidedLate, monthRange, remindTargets } from '@/modules/approvals/desk.rules';
import type { HistoryQuery } from '@/modules/approvals/desk.schema';
import type { ApprovalCommentView, ApprovalDetail, ApprovalPreview, DecisionRow } from '@/modules/approvals/desk.types';
import type { ApprovalType, StepRole } from '@/generated/prisma/client';

const EXPORT_LIMIT = 5000;

/** Lao labels for the Excel export (the screen translates on the client). */
const TYPE_LO: Record<string, string> = {
  PROJECT_REGISTER: 'ການຂຶ້ນທະບຽນ',
  OBLIGATION_ISSUE: 'ອະນຸມັດພັນທະ',
  ESCALATION: 'ໃບທວງຂັ້ນສູງ',
  OBJECTION: 'ຂໍຜ່ອນຜັນ',
  PAYMENT_VERIFY: 'ຢືນຢັນເງິນ',
  CERTIFICATE: 'ໃບຢັ້ງຢືນ',
};
const RESULT_LO: Record<string, string> = { APPROVED: 'ອະນຸມັດ', RETURNED: 'ສົ່ງກັບແກ້ໄຂ', REJECTED: 'ປະຕິເສດ' };

/**
 * ຄິວອະນຸມັດ / ລາຍລະອຽດ / ປະຫວັດການຕັດສິນ (design `Apv`). Decisions themselves stay on the
 * owning record (`POST /obligations/:id/approve|return|reject`), which moves its own status.
 */
export class DeskService {
  constructor(
    private readonly repo: DeskRepository = deskRepository,
    private readonly requests: ApprovalRepository = approvalRepository,
    private readonly approvals: ApprovalService = approvalService,
    private readonly scopes: BranchScopeService = branchScopeService,
  ) {}

  async queue(organizationId: bigint, scope: DataScope): Promise<ApprovalRequestView[]> {
    return this.approvals.pending(organizationId, await this.scopes.approvalWhere(organizationId, scope));
  }

  async detail(organizationId: bigint, id: bigint): Promise<ApprovalDetail> {
    const request = await this.approvals.get(organizationId, id);
    const submitted = new Date(request.submitted_at);
    const isObligation = request.entity_type === 'obligation';
    const [o, p, objection, note, comments] = await Promise.all([
      isObligation ? this.repo.obligation(organizationId, request.entity_id) : null,
      request.entity_type === 'project' ? this.repo.project(organizationId, request.entity_id) : null,
      isObligation && request.type === 'OBJECTION' ? this.repo.objection(request.entity_id, submitted) : null,
      isObligation ? this.repo.submitNote(request.entity_id, submitted) : null,
      this.comments(id),
    ]);
    return {
      request,
      obligation: o && {
        id: o.id,
        code: o.code,
        status: o.status,
        type_name: o.obligation_type.name,
        company: o.project.company.name,
        tin: o.project.company.tin,
        project: { id: o.project.id, code: o.project.code, name: o.project.name },
        amount: o.amount,
        balance: o.balance,
        paid_total: o.paid_total,
        due_date: isoDate(o.due_date),
        period_start: isoDate(o.period_start),
        period_end: isoDate(o.period_end),
      },
      project: p && {
        id: p.id,
        code: p.code,
        name: p.name,
        status: p.status,
        sector: p.sector,
        company: p.company.name,
        tin: p.company.tin,
        place: [p.village, p.district, p.province].filter(Boolean).join(', '),
        license_expiry: p.licenses[0]?.expiry_date ? isoDate(p.licenses[0].expiry_date) : null,
        frequency: p.schedules[0]?.frequency ?? null,
        amount: p.schedules[0]?.amount ?? null,
      },
      objection: objection && {
        ...objection,
        new_due_date: objection.new_due_date ? isoDate(objection.new_due_date) : null,
      },
      note,
      comments,
    };
  }

  async preview(organizationId: bigint, type: ApprovalType): Promise<ApprovalPreview> {
    const step = await this.approvals.firstStep(organizationId, type);
    const ids = step.assignee_ids.length ? step.assignee_ids : await this.deciders(organizationId, type, step.role);
    const who = await actorNames.lookup(ids);
    return {
      type,
      step_name: step.name,
      role: step.role,
      department: step.department,
      sla_days: step.sla_days,
      approvers: ids.map((id) => who(id)?.name).filter((n): n is string => !!n),
    };
  }

  /** Built-in chain: everyone whose role grants the step's permission. */
  private deciders(organizationId: bigint, type: ApprovalType, role: StepRole): Promise<bigint[]> {
    const code = STEP_PERMISSIONS[type]?.[role];
    return code ? this.requests.holdersOf(organizationId, code) : Promise.resolve([]);
  }

  private async comments(requestId: bigint): Promise<ApprovalCommentView[]> {
    const rows = await this.repo.comments(requestId);
    const who = await actorNames.lookup(rows.map((c) => c.author_id));
    return rows.map((c) => ({ id: c.id, author: who(c.author_id), body: c.body, created_at: c.created_at.toISOString() }));
  }

  /** "ສົ່ງຄຳເຫັນ" — internal, visible to staff only; allowed while and after a request runs. */
  async addComment(organizationId: bigint, userId: bigint, id: bigint, body: string): Promise<ApprovalCommentView[]> {
    await this.approvals.load(organizationId, id);
    await this.repo.addComment(organizationId, id, userId, body);
    return this.comments(id);
  }

  /** "ເຕືອນຜູ້ອະນຸມັດ" — an in-app note to whoever can decide the open step. */
  async remind(organizationId: bigint, id: bigint): Promise<{ notified: number }> {
    const r = await this.approvals.get(organizationId, id);
    const step = r.steps.find((s) => s.step_no === r.current_step);
    if (r.status !== 'PENDING' || !step) throw new ConflictError('This request is not waiting for a decision');
    const deciders = step.assignee_ids.length ? step.assignee_ids : await this.deciders(organizationId, r.type, step.role);
    const targets = await this.scopes.whoSees(organizationId, 'approval', r.id, remindTargets(deciders, r.submitted_by));
    notifyUsers(
      targets.map((userId) => ({
        organizationId,
        userId,
        type: 'approval.reminder',
        title: `ຄຳຮ້ອງ ${r.code ?? r.id} ລໍຖ້າການຕັດສິນຂອງທ່ານ`,
        body: [r.company, step.name].filter(Boolean).join(' · ') || null,
        link: `/approvals/${r.id}`,
      })),
    );
    return { notified: targets.length };
  }

  private async filter(organizationId: bigint, scope: DataScope, q: HistoryQuery, limit: number, offset: number): Promise<HistoryFilter> {
    return {
      scope: await this.scopes.approvalWhere(organizationId, scope),
      type: q.type,
      result: q.result,
      ...(q.month ? monthRange(q.month) : {}),
      obligationIds: q.q ? await this.repo.obligationIdsMatching(organizationId, q.q) : undefined,
      limit,
      offset,
    };
  }

  private async rows(organizationId: bigint, f: HistoryFilter): Promise<[DecisionRow[], number]> {
    const [steps, total] = await this.repo.history(organizationId, f);
    const [labels, who] = await Promise.all([
      this.requests.labelsFor(organizationId, steps.map((s) => s.request)),
      actorNames.lookup(steps.map((s) => s.actor_id)),
    ]);
    const rows = steps.map((s): DecisionRow => {
      const label = labels.get(`${s.request.entity_type}:${s.request.entity_id}`);
      return {
        request_id: s.request.id,
        type: s.request.type,
        entity_id: s.request.entity_id,
        code: label?.code ?? null,
        company: label?.company ?? null,
        subject: label?.subject ?? null,
        step_no: s.step_no,
        step_name: s.name,
        role: s.role,
        kind: s.kind,
        decision: s.decision ?? 'PENDING',
        actor: who(s.actor_id),
        comment: s.comment,
        decided_at: (s.decided_at ?? new Date(0)).toISOString(),
        due_at: s.due_at?.toISOString() ?? null,
        late: decidedLate(s),
      };
    });
    return [rows, total];
  }

  async history(organizationId: bigint, scope: DataScope, q: HistoryQuery): Promise<Paginated<DecisionRow>> {
    const [rows, total] = await this.rows(organizationId, await this.filter(organizationId, scope, q, q.limit, q.offset));
    return paginate(rows, total, q);
  }

  /** "ສົ່ງອອກ Excel" — the same filters, every row (capped). */
  async historyXlsx(organizationId: bigint, scope: DataScope, q: HistoryQuery): Promise<XlsxExport> {
    const [rows] = await this.rows(organizationId, await this.filter(organizationId, scope, q, EXPORT_LIMIT, 0));
    return {
      filename: `approval-history${q.month ? `-${q.month}` : ''}.xlsx`,
      sheets: [
        {
          name: 'ປະຫວັດການຕັດສິນ',
          headers: ['ວັນທີ', 'ເລກທີ', 'ໜ່ວຍທຸລະກິດ', 'ປະເພດ', 'ຂັ້ນ', 'ຜົນ', 'ຜູ້ຕັດສິນ', 'ເຫດຜົນ / ຄຳເຫັນ', 'SLA'],
          rows: rows.map((r) => [
            r.decided_at.slice(0, 10),
            r.code,
            r.company,
            TYPE_LO[r.type] ?? r.type,
            r.step_name ?? String(r.step_no),
            RESULT_LO[r.decision] ?? r.decision,
            r.actor?.name ?? null,
            r.comment,
            r.due_at ? (r.late ? 'ຊ້າ' : 'ທັນເວລາ') : null,
          ]),
        },
      ],
    };
  }
}

export const deskService = new DeskService();
