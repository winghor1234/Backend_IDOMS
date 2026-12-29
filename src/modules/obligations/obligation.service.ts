import type { CollectionAction, ObligationStatus, Prisma, Sector } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, ConflictError, NotFoundError } from '@/common/errors';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { isoDate, parseDate, todayUtc } from '@/common/utils/date-only';
import { type ActorLookup, actorNames } from '@/common/people/actor-name.repository';
import { fileRefs } from '@/common/files/file-ref.repository';
import { OBLIGATION_STATUS_LO, SECTOR_LO } from '@/common/locale/lao-labels';
import type { XlsxExport } from '@/common/utils/xlsx';
import { withTransaction } from '@/infra/prisma';
import { approvalService, type ApprovalService, type Decision } from '@/modules/approvals/approval.service';
import { type PeriodService, periodService } from '@/modules/periods/period.service';
import {
  type ObligationDetailRow,
  type ObligationListRow,
  type ObligationRepository,
  type ObligationWhere,
  obligationRepository,
} from '@/modules/obligations/obligation.repository';
import {
  anchoredCycle,
  CANCELLABLE,
  type CycleAsk,
  choiceCycle,
  cycleAmount,
  cycleChoiceOf,
  type CycleMode,
  licenceExpiryOf,
  stopDateOf,
  ESCALATABLE,
  OBJECTABLE,
  isEditable,
  isOverdue,
  newDueProblem,
  objectionTakeOff,
  OPEN,
  periodKeyOf,
  STAGE_STATUSES,
  stageOf,
  SUBMITTABLE,
  TRACKED,
} from '@/modules/obligations/obligation.rules';
import type {
  CreateObligationInput,
  ExportObligationsQuery,
  ExtensionInput,
  ObjectionInput,
  ObligationFilters,
  ListObligationsQuery,
  UpdateObligationInput,
  CycleStartInput,
} from '@/modules/obligations/obligation.schema';
import type {
  ObligationDetailView,
  ObligationListItem,
  ObligationStats,
  ObligationSummary,
  ObligationTypeView,
  FollowUpView,
  DefaultTermsView,
} from '@/modules/obligations/obligation.types';

const ENTITY = 'obligation';

const askOf = (c: CycleStartInput | undefined): CycleAsk | undefined =>
  c ? { mode: c.mode, ...(c.date ? { date: parseDate(c.date) } : {}) } : undefined;

/** A chosen start day may not lie before the business licence starts (section 4). */
function assertCycleStart(c: { beforeLicence: boolean }) {
  if (c.beforeLicence) throw new BadRequestError('The cycle start may not be before the business licence starts');
}
/** `obligation_document.kind` of an extension request's letter / evidence. */
const EXTENSION_DOC = 'EXTENSION_REQUEST';
const LETTER_REQUIRED = 'Attach the signed request letter';
const EXPORT_LIMIT = 5000;

/** The list filters as the repository reads them (one status, a stage, or the chase list). */
function whereFrom(f: ObligationFilters, scope: DataScope): ObligationWhere {
  const statuses =
    f.status !== undefined
      ? [f.status]
      : f.stage !== undefined
        ? STAGE_STATUSES[f.stage]
        : f.track
          ? TRACKED
          : undefined;
  return {
    scope,
    q: f.q,
    statuses,
    project_id: f.project_id,
    province: f.province,
    sector: f.sector,
    obligation_type_id: f.obligation_type_id,
    dueFrom: f.due_from ? parseDate(f.due_from) : undefined,
    dueTo: f.due_to ? parseDate(f.due_to) : undefined,
    ...(f.overdue ? { overdueBefore: todayUtc(), openStatuses: OPEN } : {}),
  };
}


/** A ຫຼັກຖານ row: an uploaded file attached to an obligation. */
export function evidence(organizationId: bigint, obligationId: bigint, fileId: bigint, userId: bigint, title?: string) {
  return { organization_id: organizationId, obligation_id: obligationId, kind: 'EVIDENCE', title: title ?? null, file_id: fileId, created_by: userId };
}

export function toFollowUp(f: CollectionAction, who: ActorLookup): FollowUpView {
  return {
    id: f.id,
    type: f.type,
    result: f.result,
    next_follow_up: f.next_follow_up ? isoDate(f.next_follow_up) : null,
    contacted_at: f.contacted_at.toISOString(),
    actor: who(f.created_by),
  };
}

function toListItem(o: ObligationListRow, followUp: ObligationListItem['follow_up']): ObligationListItem {
  const {
    company: { contacts, ...company },
    ...project
  } = o.project;
  const contact = contacts[0];
  return {
    id: o.id,
    code: o.code,
    status: o.status,
    stage: stageOf(o.status),
    period_start: isoDate(o.period_start),
    period_end: isoDate(o.period_end),
    due_date: isoDate(o.due_date),
    overdue: isOverdue(o.status, o.due_date),
    amount: o.amount.toString(),
    balance: o.balance.toString(),
    paid_total: o.paid_total.toString(),
    type: o.obligation_type,
    project,
    company,
    contact: contact ? { name: contact.full_name, phone: contact.phone } : null,
    follow_up: followUp,
    updated_at: o.updated_at.toISOString(),
    auto: o.schedule_id !== null,
  };
}

type Actor = { id: bigint; permissions: readonly string[] };

/**
 * Obligations (ຂັ້ນຕອນທີ 2): ACTIVE project → DRAFT → submit → reviewer → approver → NOTIFIED
 * → (past due) COLLECTING. Payments, escalation and objections arrive with their own modules;
 * every status change goes through `move()` so the history row is never skipped.
 */
export class ObligationService {
  constructor(
    private readonly repo: ObligationRepository = obligationRepository,
    private readonly approvals: ApprovalService = approvalService,
    private readonly periods: Pick<PeriodService, 'dueFor'> = periodService,
  ) {}

  async list(organizationId: bigint, scope: DataScope, query: ListObligationsQuery): Promise<Paginated<ObligationListItem>> {
    const [rows, total] = await this.repo.list(organizationId, {
      ...whereFrom(query, scope),
      sort: query.sort,
      order: query.order,
      limit: query.limit,
      offset: query.offset,
    });
    const followUps = await this.followUpTotals(rows.map((o) => o.id));
    return paginate(
      rows.map((o) => toListItem(o, followUps(o.id))),
      total,
      query,
    );
  }

  /** Count + latest follow-up per obligation, for a page of list rows. */
  private async followUpTotals(ids: bigint[]): Promise<(id: bigint) => ObligationListItem['follow_up']> {
    if (!ids.length) return () => ({ count: 0, last: null });
    const { counts, latest } = await this.repo.followUpTotals(ids);
    const who = await actorNames.lookup(latest.map((f) => f.created_by));
    return (id) => {
      const last = latest.find((f) => f.obligation_id === id);
      return {
        count: counts.find((c) => c.obligation_id === id)?._count._all ?? 0,
        last: last ? toFollowUp(last, who) : null,
      };
    };
  }

  /** The list page's figures: count per stage tab, the found total, what is still owed. */
  async summary(organizationId: bigint, scope: DataScope, f: ObligationFilters): Promise<ObligationSummary> {
    const [{ byStatus, found }, outstanding] = await Promise.all([
      this.repo.summary(organizationId, whereFrom(f, scope), whereFrom({ ...f, stage: undefined }, scope)),
      this.repo.balanceOf(organizationId, scope, OPEN),
    ]);
    const by_stage = STAGE_STATUSES.map(() => 0);
    for (const r of byStatus) {
      const stage = stageOf(r.status);
      if (stage !== null) by_stage[stage]! += r._count._all;
    }
    return {
      by_stage,
      count: found._count._all,
      amount: (found._sum.amount ?? 0n).toString(),
      outstanding: outstanding.toString(),
    };
  }

  /** "ສົ່ງອອກ" — the filtered list (or the ticked rows) as an Excel file with Lao headers. */
  async exportXlsx(organizationId: bigint, scope: DataScope, q: ExportObligationsQuery): Promise<XlsxExport> {
    const [rows] = await this.repo.list(organizationId, {
      ...whereFrom(q, scope),
      ids: q.ids,
      sort: q.sort,
      order: q.order,
      limit: EXPORT_LIMIT,
      offset: 0,
    });
    return {
      filename: `obligations-${isoDate(new Date())}.xlsx`,
      sheets: [
        {
          name: 'ພັນທະ',
          headers: ['ເລກພັນທະ', 'ໜ່ວຍທຸລະກິດ', 'TIN', 'ຂະແໜງການ', 'ແຂວງ', 'ປະເພດ', 'ງວດ', 'ຄົບກຳນົດ', 'ສະຖານະ', 'ຍອດ (₭)', 'ຊຳລະແລ້ວ (₭)', 'ຍັງຄ້າງ (₭)'],
          rows: rows.map((o) => [
            o.code,
            o.project.company.name,
            o.project.company.tin,
            SECTOR_LO[o.project.sector] ?? o.project.sector,
            o.project.province,
            o.obligation_type.name,
            `${isoDate(o.period_start)} – ${isoDate(o.period_end)}`,
            isoDate(o.due_date),
            OBLIGATION_STATUS_LO[o.status] ?? o.status,
            o.amount,
            o.paid_total,
            o.balance,
          ]),
        },
      ],
    };
  }

  /** ຍອດຄ້າງ of each project (keyed by project id): what its open obligations still owe. */
  async owedByProject(organizationId: bigint, projectIds: readonly bigint[]): Promise<Map<string, bigint>> {
    if (!projectIds.length) return new Map();
    const rows = await this.repo.balanceByProject(organizationId, projectIds, OPEN);
    return new Map(rows.map((r) => [r.project_id.toString(), r._sum.balance ?? 0n]));
  }

  /** Dashboard figures: count + balance per status and per stage, open total, overdue slice. */
  async stats(organizationId: bigint, scope: DataScope): Promise<ObligationStats> {
    const { byStatus, overdue } = await this.repo.stats(organizationId, scope, todayUtc(), OPEN);
    const by_status: ObligationStats['by_status'] = {};
    const by_stage = STAGE_STATUSES.map(() => 0);
    let openCount = 0;
    let openAmount = 0n;
    for (const r of byStatus) {
      by_status[r.status] = r._count._all;
      const stage = stageOf(r.status);
      if (stage !== null) by_stage[stage]! += r._count._all;
      if (OPEN.includes(r.status)) {
        openCount += r._count._all;
        openAmount += r._sum.balance ?? 0n;
      }
    }
    return {
      by_status,
      by_stage,
      open: { count: openCount, amount: openAmount.toString() },
      overdue: { count: overdue._count._all, amount: (overdue._sum.balance ?? 0n).toString() },
    };
  }

  async types(organizationId: bigint): Promise<{ items: ObligationTypeView[] }> {
    return { items: await this.repo.listTypes(organizationId) };
  }

  async get(organizationId: bigint, id: bigint): Promise<ObligationDetailView> {
    const o = await this.repo.findInOrg(organizationId, id);
    if (!o) throw new NotFoundError('Obligation not found');
    return this.toDetail(organizationId, o);
  }

  private async toDetail(organizationId: bigint, o: ObligationDetailRow): Promise<ObligationDetailView> {
    const [who, approvals, fileMeta] = await Promise.all([
      actorNames.lookup([...o.history.map((h) => h.actor_id), ...o.collection.map((f) => f.created_by)]),
      this.approvals.historyForEntity(organizationId, ENTITY, o.id),
      fileRefs.metaOf(organizationId, o.documents.map((d) => d.file_id)),
    ]);
    const followUps = o.collection.map((f) => toFollowUp(f, who));
    return {
      ...toListItem(o, { count: followUps.length, last: followUps[0] ?? null }),
      follow_ups: followUps,
      currency_code: o.currency_code,
      waived_total: o.waived_total.toString(),
      note: o.note,
      editable: isEditable(o.status),
      cancelled_reason: o.cancelled_reason,
      approved_at: o.approved_at?.toISOString() ?? null,
      notified_at: o.notified_at?.toISOString() ?? null,
      closed_at: o.closed_at?.toISOString() ?? null,
      created_by: o.created_by,
      created_at: o.created_at.toISOString(),
      history: o.history.map((h) => ({
        id: h.id,
        from_status: h.from_status,
        to_status: h.to_status,
        action: h.action,
        note: h.note,
        actor: who(h.actor_id),
        created_at: h.created_at.toISOString(),
      })),
      payments: o.allocations.map(({ payment: p, amount }) => ({
        id: p.id,
        code: p.code,
        amount: amount.toString(),
        paid_date: isoDate(p.paid_date),
        channel: p.channel,
        bank: p.bank?.code ?? null,
        bank_reference: p.bank_reference,
        status: p.status,
        receipt_no: p.receipt_no,
        reject_reason: p.reject_reason,
        note: p.note,
        created_by: p.created_by,
        created_at: p.created_at.toISOString(),
      })),
      objections: o.objections.map((x) => ({
        id: x.id,
        type: x.type,
        reason: x.reason,
        requested_amount: x.requested_amount?.toString() ?? null,
        approved_amount: x.approved_amount?.toString() ?? null,
        new_due_date: x.new_due_date ? isoDate(x.new_due_date) : null,
        status: x.status,
        decision_note: x.decision_note,
        decided_at: x.decided_at?.toISOString() ?? null,
        created_by: x.created_by,
        created_at: x.created_at.toISOString(),
      })),
      certificate: o.certificates[0] ?? null,
      approval: approvals.find((a) => a.status === 'PENDING') ?? null,
      approval_history: approvals,
      documents: o.documents.map((d) => ({
        id: d.id,
        kind: d.kind,
        title: d.title,
        file_id: d.file_id,
        ...fileMeta(d.file_id),
        created_at: d.created_at.toISOString(),
      })),
    };
  }

  private async load(organizationId: bigint, id: bigint) {
    const o = await this.repo.findInOrg(organizationId, id);
    if (!o) throw new NotFoundError('Obligation not found');
    return o;
  }

  /** "ສ້າງພັນທະ" from a registered (ACTIVE) project. */
  /** `cycleDate` = a day of the cycle to create (default today's); the Excel import names its own. */
  async create(
    organizationId: bigint,
    userId: bigint,
    input: CreateObligationInput,
    cycleDate: Date = new Date(),
  ): Promise<ObligationDetailView> {
    const project = await this.repo.findProject(organizationId, input.project_id);
    if (!project) throw new NotFoundError('Project not found');
    if (project.status !== 'ACTIVE') throw new ConflictError('Obligations can only be created for an approved project');
    const fileIds = input.file_ids ?? [];
    if (!(await fileRefs.allExist(organizationId, fileIds))) throw new BadRequestError('File not found — upload it first');

    const today = new Date();
    const terms = await this.termsFor(organizationId, project, input.obligation_type_id, cycleDate, askOf(input.cycle_start));
    assertCycleStart(terms.choice);
    const { type, period } = terms;
    const due = input.due_date ? parseDate(input.due_date) : period.due;
    const amount = input.amount !== undefined ? BigInt(input.amount) : terms.amount;

    const id = await withTransaction(async (tx) => {
      const key = periodKeyOf(today);
      const code = formatDocumentNo('OB', await nextDocumentNo(tx, organizationId, 'OB', key), key);
      const repo = this.repo.withDb(tx);
      const o = await repo.create({
        organization_id: organizationId,
        code,
        project_id: project.id,
        obligation_type_id: type.id,
        period_start: period.start,
        period_end: period.end,
        due_date: due,
        amount,
        balance: amount,
        status: 'DRAFT',
        note: input.note ?? null,
        created_by: userId,
        updated_by: userId,
      });
      await repo.addHistory({ obligation_id: o.id, from_status: null, to_status: 'DRAFT', action: 'CREATE', actor_id: userId });
      await this.saveCycleStart(repo, terms);
      if (fileIds.length) await repo.addDocuments(fileIds.map((file_id) => evidence(organizationId, o.id, file_id, userId)));
      return o.id;
    });
    const view = await this.get(organizationId, id);
    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.OBLIGATION,
      entityId: id,
      entityLabel: `${view.code} ${project.company.name}`,
      after: { code: view.code, project: project.code, type: type.name, amount: view.amount, due_date: view.due_date },
    });
    return view;
  }

  /** GET /obligations/default-terms — what "ສ້າງພັນທະ" proposes for a project (and which period set the due date). */
  async defaultTerms(organizationId: bigint, projectId: bigint, typeId?: bigint, asked?: CycleAsk): Promise<DefaultTermsView> {
    const project = await this.repo.findProject(organizationId, projectId);
    if (!project) throw new NotFoundError('Project not found');
    const t = await this.termsFor(organizationId, project, typeId, new Date(), asked, 'APPROVAL');
    const c = t.choice;
    return {
      cycle_start:
        c.first && c.mode && c.anchor
          ? { mode: c.mode, date: isoDate(c.anchor), min_date: c.minDate ? isoDate(c.minDate) : null, before_licence: c.beforeLicence }
          : null,
      anchored: !!c.anchor,
      stop_date: t.stop ? isoDate(t.stop) : null,
      obligation_type_id: t.type.id,
      period_start: isoDate(t.period.start),
      period_end: isoDate(t.period.end),
      due_date: isoDate(t.period.due),
      amount: t.amount,
      period: t.setBy,
    };
  }

  /**
   * Defaults from registration sections 5 + 7 — the schedule's type (= its cycle), the monthly
   * amount × the months in that cycle, for the cycle today falls in — with the due date of an
   * active department period when one covers it.
   */
  private async termsFor(
    organizationId: bigint,
    project: { id: bigint; sector: Sector },
    typeId: bigint | undefined,
    day: Date,
    asked?: CycleAsk,
    fallback: CycleMode | null = null,
  ) {
    const schedule = await this.repo.findSchedule(project.id);
    const id = typeId ?? schedule?.obligation_type_id;
    const type = id ? await this.repo.findType(organizationId, id) : (await this.repo.listTypes(organizationId))[0];
    if (!type) throw new BadRequestError('No obligation type is configured for this organization');
    const choice = cycleChoiceOf(schedule, type.frequency, asked, fallback, todayUtc());
    const cycle = choiceCycle(choice, type.frequency, schedule?.due_day ?? type.default_due_day, day);
    // Department periods follow the calendar; anchored cycles are due when the next one starts.
    const set = choice.anchor ? null : await this.periods.dueFor(organizationId, project.sector, type.frequency, cycle.start);
    return {
      type,
      schedule,
      choice,
      period: set ? { ...cycle, due: set.due } : cycle,
      amount: cycleAmount(schedule?.amount ?? 0n, type.frequency),
      setBy: set?.period ?? null,
      stop: schedule ? stopDateOf(schedule.end_date, schedule.project.end_date, licenceExpiryOf(schedule.project.licenses)) : null,
    };
  }

  /** The first obligation saves its ວັນເລີ່ມນັບງວດ on the schedule (fixed for good on approval). */
  private async saveCycleStart(repo: ObligationRepository, t: Awaited<ReturnType<ObligationService['termsFor']>>) {
    if (t.schedule && t.choice.first && t.choice.mode && t.choice.anchor) {
      await repo.setCycleAnchor(t.schedule.id, t.schedule.calc_params, t.choice.mode, t.choice.anchor);
    }
  }

  /**
   * On the last approval of a project's first obligation: the anchor is fixed. "ມື້ອະນຸມັດ" moves the
   * period to start today (history PERIOD_FROM_APPROVAL); returns the period end that starts the cycles.
   */
  private async fixFirstCycle(repo: ObligationRepository, o: ObligationDetailRow, actorId: bigint): Promise<Date> {
    const schedule = await repo.findSchedule(o.project_id);
    const choice = cycleChoiceOf(schedule, o.obligation_type.frequency, undefined, null, todayUtc());
    if (!schedule || !choice.first || !choice.mode || !choice.anchor) return o.period_end;
    if (choice.mode === 'CUSTOM') {
      await repo.setCycleAnchor(schedule.id, schedule.calc_params, choice.mode, o.period_start);
      return o.period_end;
    }
    const c = anchoredCycle(choice.anchor, o.obligation_type.frequency, 0);
    await repo.setCycleAnchor(schedule.id, schedule.calc_params, choice.mode, c.start);
    if (c.start.getTime() !== o.period_start.getTime()) {
      await repo.update(o.id, { period_start: c.start, period_end: c.end, due_date: c.due });
      await this.keepStatus(repo, { id: o.id, status: 'NOTIFIED' }, 'PERIOD_FROM_APPROVAL', actorId, `${isoDate(c.start)} → ${isoDate(c.end)}`);
    }
    return c.end;
  }

  /** Amount, due date, type, period and note — only while DRAFT / RETURNED. */
  async update(organizationId: bigint, userId: bigint, id: bigint, input: UpdateObligationInput): Promise<ObligationDetailView> {
    const o = await this.load(organizationId, id);
    if (!isEditable(o.status)) throw new ConflictError(`An obligation in status ${o.status} cannot be edited`);
    if (input.obligation_type_id && !(await this.repo.findType(organizationId, input.obligation_type_id))) {
      throw new BadRequestError('Unknown obligation type');
    }
    const terms = input.cycle_start ? await this.cycleStartTerms(organizationId, o, input.cycle_start) : null;
    const start = terms ? terms.period.start : input.period_start ? parseDate(input.period_start) : o.period_start;
    const end = terms ? terms.period.end : input.period_end ? parseDate(input.period_end) : o.period_end;
    if (start > end) throw new BadRequestError('The period must end on or after it starts');
    const due = input.due_date ? parseDate(input.due_date) : terms?.period.due;
    if (terms) await this.saveCycleStart(this.repo, terms);

    const amount = input.amount !== undefined ? BigInt(input.amount) : o.amount;
    await this.repo.update(id, {
      ...(input.obligation_type_id ? { obligation_type_id: input.obligation_type_id } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(due ? { due_date: due } : {}),
      period_start: start,
      period_end: end,
      amount,
      balance: amount - o.waived_total - o.paid_total,
      updated_by: userId,
    });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.OBLIGATION,
      entityId: id,
      entityLabel: o.code,
      before: { amount: o.amount.toString(), due_date: isoDate(o.due_date), note: o.note },
      after: input as Record<string, unknown>,
    });
    return this.get(organizationId, id);
  }

  /** A changed ວັນເລີ່ມນັບງວດ on a draft: allowed only while the project's first obligation is not approved. */
  private async cycleStartTerms(organizationId: bigint, o: ObligationDetailRow, cycleStart: CycleStartInput) {
    const terms = await this.termsFor(organizationId, o.project, o.obligation_type_id, o.period_start, askOf(cycleStart));
    if (!terms.choice.first) throw new ConflictError('The cycle start is fixed once the first obligation is approved');
    assertCycleStart(terms.choice);
    return terms;
  }

  /** Change status + write the history row, in the caller's transaction. */
  private async move(
    repo: ObligationRepository,
    o: { id: bigint; status: ObligationStatus },
    to: ObligationStatus,
    action: string,
    actorId: bigint,
    extra: Parameters<ObligationRepository['update']>[1] = {},
    note?: string | null,
  ) {
    await repo.update(o.id, { status: to, updated_by: actorId, ...extra });
    await repo.addHistory({ obligation_id: o.id, from_status: o.status, to_status: to, action, note: note ?? null, actor_id: actorId });
  }

  /** A history row that keeps the status (a review step, a returned escalation). */
  private keepStatus(repo: ObligationRepository, o: { id: bigint; status: ObligationStatus }, action: string, actorId: bigint, note?: string) {
    return repo.addHistory({ obligation_id: o.id, from_status: o.status, to_status: o.status, action, note: note ?? null, actor_id: actorId });
  }

  /** Decide the open approval step; a step that only advances the chain is logged as REVIEW. */
  private async decideStep(
    tx: Parameters<ApprovalService['decideForEntity']>[0],
    organizationId: bigint,
    actor: Actor,
    o: { id: bigint; status: ObligationStatus },
    decision: Decision,
    comment?: string,
  ) {
    const { outcome } = await this.approvals.decideForEntity(tx, ENTITY, o.id, {
      organizationId,
      actorId: actor.id,
      permissions: actor.permissions,
      decision,
      comment,
    });
    if (outcome === 'ADVANCED') await this.keepStatus(this.repo.withDb(tx), o, 'REVIEW', actor.id, comment);
    return outcome;
  }

  private audit(o: { id: bigint; code: string; status: ObligationStatus }, to: ObligationStatus) {
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.OBLIGATION,
      entityId: o.id,
      entityLabel: o.code,
      changes: [{ field: 'status', from: o.status, to }],
    });
  }

  /** "ສົ່ງກວດກາ" — DRAFT/RETURNED → REVIEW + an OBLIGATION_ISSUE approval request. */
  async submit(organizationId: bigint, userId: bigint, id: bigint, note?: string): Promise<ObligationDetailView> {
    const o = await this.load(organizationId, id);
    if (!SUBMITTABLE.includes(o.status)) throw new ConflictError(`An obligation in status ${o.status} cannot be submitted`);
    if (o.amount <= 0n) throw new BadRequestError('Set the amount before submitting');
    if (!o.documents.length) throw new BadRequestError('Attach at least one evidence file before submitting');
    await withTransaction(async (tx) => {
      await this.approvals.start(tx, {
        organizationId,
        type: 'OBLIGATION_ISSUE',
        entityType: ENTITY,
        entityId: id,
        submittedBy: userId,
      });
      await this.move(this.repo.withDb(tx), o, 'REVIEW', 'SUBMIT', userId, {}, note);
    });
    this.audit(o, 'REVIEW');
    return this.get(organizationId, id);
  }

  /** "ດຶງກັບມາແກ້ໄຂ" — take a REVIEW back to DRAFT before anyone decides; the request is cancelled. */
  async withdraw(organizationId: bigint, userId: bigint, id: bigint, note: string): Promise<ObligationDetailView> {
    const o = await this.load(organizationId, id);
    if (o.status !== 'REVIEW') throw new ConflictError('Only an obligation waiting for review can be taken back');
    await withTransaction(async (tx) => {
      await this.approvals.withdraw(tx, organizationId, ENTITY, id);
      await this.move(this.repo.withDb(tx), o, 'DRAFT', 'WITHDRAW', userId, {}, note);
    });
    this.audit(o, 'DRAFT');
    return this.get(organizationId, id);
  }

  /**
   * Reviewer / approver, for whichever request is open on the obligation:
   *  - OBLIGATION_ISSUE (status REVIEW): the last approval issues the notice; a return reopens it;
 *    a rejection cancels it.
   *  - ESCALATION (status COLLECTING): the last approval moves it to ESCALATED; a return leaves
   *    it COLLECTING.
   */
  async decide(organizationId: bigint, actor: Actor, id: bigint, decision: Decision, comment?: string): Promise<ObligationDetailView> {
    const o = await this.load(organizationId, id);
    if (o.status === 'COLLECTING') return this.decideEscalation(organizationId, actor, o, decision, comment);
    if (o.status === 'OBJECTION') return this.decideObjection(organizationId, actor, o, decision, comment);
    if (o.status !== 'REVIEW') throw new ConflictError('This obligation is not waiting for approval');
    const to = await withTransaction(async (tx) => {
      const outcome = await this.decideStep(tx, organizationId, actor, o, decision, comment);
      const repo = this.repo.withDb(tx);
      const now = new Date();
      if (outcome === 'APPROVED') {
        await this.move(repo, o, 'NOTIFIED', 'APPROVE', actor.id, { approved_by: actor.id, approved_at: now, notified_at: now }, comment);
        // The first approved obligation fixes the cycle start and starts the automatic cycles after its own period.
        await repo.startSchedule(o.project_id, await this.fixFirstCycle(repo, o, actor.id));
        return 'NOTIFIED' as const;
      }
      if (outcome === 'RETURNED') {
        await this.move(repo, o, 'RETURNED', 'RETURN', actor.id, {}, comment);
        return 'RETURNED' as const;
      }
      if (outcome === 'REJECTED') {
        await this.move(repo, o, 'CANCELLED', 'REJECT', actor.id, { cancelled_reason: comment ?? null }, comment);
        return 'CANCELLED' as const;
      }
      return null;
    });
    if (to) this.audit(o, to);
    return this.get(organizationId, id);
  }

  /** "ສ້າງວຽກທວງ" — a notified obligation is followed up (NOTIFIED → COLLECTING). */
  async startCollecting(organizationId: bigint, userId: bigint, id: bigint, note?: string): Promise<ObligationDetailView> {
    const o = await this.load(organizationId, id);
    if (o.status !== 'NOTIFIED') throw new ConflictError('Only a notified obligation can be followed up');
    await withTransaction(async (tx) => {
      await this.move(this.repo.withDb(tx), o, 'COLLECTING', 'COLLECT', userId, { overdue_at: isOverdue(o.status, o.due_date) ? new Date() : null }, note);
    });
    this.audit(o, 'COLLECTING');
    return this.get(organizationId, id);
  }

  private async decideEscalation(
    organizationId: bigint,
    actor: Actor,
    o: { id: bigint; code: string; status: ObligationStatus },
    decision: Decision,
    comment?: string,
  ): Promise<ObligationDetailView> {
    const escalated = await withTransaction(async (tx) => {
      const outcome = await this.decideStep(tx, organizationId, actor, o, decision, comment);
      const repo = this.repo.withDb(tx);
      if (outcome === 'APPROVED') {
        await this.move(repo, o, 'ESCALATED', 'ESCALATE', actor.id, {}, comment);
        return true;
      }
      if (outcome === 'RETURNED') await this.keepStatus(repo, o, 'ESCALATION_RETURNED', actor.id, comment);
      if (outcome === 'REJECTED') await this.keepStatus(repo, o, 'ESCALATION_REJECTED', actor.id, comment);
      return false;
    });
    if (escalated) this.audit(o, 'ESCALATED');
    return this.get(organizationId, o.id);
  }

  /**
   * "ບັນທຶກຄຳຄັດຄ້ານ / ຂໍຜ່ອນຜັນ" (OBJ-1): the company's request goes to an OBJECTION approval;
   * the obligation waits in OBJECTION and remembers where it came from.
   */
  async fileObjection(organizationId: bigint, userId: bigint, id: bigint, input: ObjectionInput): Promise<ObligationDetailView> {
    const o = await this.load(organizationId, id);
    await this.assertRequestable(organizationId, o);
    const amount = input.requested_amount !== undefined ? BigInt(input.requested_amount) : null;
    if (amount !== null && amount > o.balance) throw new BadRequestError('The amount is more than the balance');
    const newDue = input.new_due_date ? parseDate(input.new_due_date) : null;
    if (newDue && newDue < todayUtc()) throw new BadRequestError('The new due date cannot be in the past');

    await withTransaction(async (tx) => {
      const row = await this.repo.withDb(tx).createObjection({
        organization_id: organizationId,
        obligation_id: o.id,
        type: input.type,
        reason: input.reason,
        requested_amount: input.type === 'WAIVER' ? o.balance : amount,
        new_due_date: newDue,
        status: 'DRAFT',
        created_by: userId,
      });
      await this.sendForApproval(tx, userId, o, row, 'FILE_OBJECTION');
    });
    this.audit(o, 'OBJECTION');
    return this.get(organizationId, id);
  }

  /**
   * ຄຳຮ້ອງເລື່ອນ / ຜ່ອນຜັນ (design `Per`): records the company's request as a DRAFT (EXT-YYMM-NNNN)
   * with its letter; `submit` sends it for approval straight away. Returns the request id.
   */
  async createExtension(organizationId: bigint, userId: bigint, input: ExtensionInput): Promise<bigint> {
    const o = await this.load(organizationId, input.obligation_id);
    if (!OBJECTABLE.includes(o.status)) throw new ConflictError(`A request cannot be filed in status ${o.status}`);
    const newDue = parseDate(input.new_due_date);
    const bad = newDueProblem(newDue, o.due_date);
    if (bad) throw new BadRequestError(bad);
    if (!(await fileRefs.allExist(organizationId, input.file_ids))) throw new BadRequestError('File not found — upload it first');
    // Checked before the draft exists, so a refused "send" leaves no stray draft behind.
    if (input.submit) {
      await this.assertRequestable(organizationId, o);
      if (!input.file_ids.length) throw new BadRequestError(LETTER_REQUIRED);
    }
    const id = await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      const key = periodKeyOf(todayUtc());
      const row = await repo.createObjection({
        organization_id: organizationId,
        obligation_id: o.id,
        code: formatDocumentNo('EXT', await nextDocumentNo(tx, organizationId, 'EXT', key), key),
        type: input.type,
        reason: input.reason,
        from_due_date: o.due_date,
        new_due_date: newDue,
        installments: input.type === 'INSTALLMENT' ? (input.installments ?? null) : null,
        status: 'DRAFT',
        created_by: userId,
      });
      await repo.addDocuments(
        input.file_ids.map((f) => ({ ...evidence(organizationId, o.id, f, userId), kind: EXTENSION_DOC, objection_id: row.id })),
      );
      if (input.submit) await this.sendForApproval(tx, userId, o, row, 'FILE_EXTENSION');
      return row.id;
    });
    if (input.submit) this.audit(o, 'OBJECTION');
    return id;
  }

  /** "ສົ່ງຄຳຮ້ອງ" of an extension draft: needs its signed letter and no other request waiting. */
  async submitExtension(organizationId: bigint, userId: bigint, objectionId: bigint): Promise<void> {
    const x = await this.repo.findDraftObjection(organizationId, objectionId);
    if (!x) throw new ConflictError('Only a draft request can be sent');
    const o = await this.load(organizationId, x.obligation_id);
    await this.assertRequestable(organizationId, o);
    const bad = x.new_due_date ? newDueProblem(x.new_due_date, o.due_date) : null;
    if (bad) throw new BadRequestError(bad);
    if (!x._count.documents) throw new BadRequestError(LETTER_REQUIRED);
    await withTransaction((tx) => this.sendForApproval(tx, userId, o, x, 'FILE_EXTENSION'));
    this.audit(o, 'OBJECTION');
  }

  /** A request needs a sent notice, money owed, and nothing else waiting for approval. */
  private async assertRequestable(organizationId: bigint, o: { id: bigint; status: ObligationStatus }): Promise<void> {
    if (!OBJECTABLE.includes(o.status)) throw new ConflictError(`A request cannot be filed in status ${o.status}`);
    if (await this.hasPendingRequest(organizationId, o.id)) {
      throw new ConflictError('Another request on this obligation is waiting for approval');
    }
  }

  /** Starts the OBJECTION approval for a request; the obligation waits in OBJECTION and remembers where it was. */
  private async sendForApproval(
    tx: Prisma.TransactionClient,
    userId: bigint,
    o: { id: bigint; organization_id: bigint; status: ObligationStatus; due_date: Date },
    request: { id: bigint; reason: string; new_due_date: Date | null },
    action: 'FILE_OBJECTION' | 'FILE_EXTENSION',
  ): Promise<void> {
    const approval = await this.approvals.start(tx, {
      organizationId: o.organization_id,
      type: 'OBJECTION',
      entityType: ENTITY,
      entityId: o.id,
      submittedBy: userId,
    });
    const repo = this.repo.withDb(tx);
    await repo.updateObjection(request.id, {
      status: 'PENDING',
      approval_id: approval.id,
      submitted_at: new Date(),
      // "ກຳນົດເດີມ" = the due date when it was sent (a draft may wait while the date moves).
      from_due_date: request.new_due_date ? o.due_date : null,
    });
    await this.move(repo, o, 'OBJECTION', action, userId, { previous_status: o.status }, request.reason);
  }

  /**
   * The head's decision on a request (OBJ-2 / OBJ-3).
   *  - approved: take the amount off (waiver = the whole balance), move the due date if asked,
   *    and send a fresh notice (NOTIFIED) — or CLOSE it when nothing is left to pay;
   *  - returned (rejected): back to where it was, and collection carries on.
   */
  private async decideObjection(
    organizationId: bigint,
    actor: Actor,
    o: Awaited<ReturnType<ObligationService['load']>>,
    decision: Decision,
    comment?: string,
  ): Promise<ObligationDetailView> {
    const to = await withTransaction(async (tx) => {
      const outcome = await this.decideStep(tx, organizationId, actor, o, decision, comment);
      if (outcome === 'ADVANCED') return null;
      const repo = this.repo.withDb(tx);
      const req = await repo.findPendingObjection(o.id);
      const now = new Date();
      // An objection cannot be corrected and resubmitted: sending back rejects it too.
      if (outcome === 'RETURNED' || outcome === 'REJECTED') {
        const back = o.previous_status ?? 'COLLECTING';
        if (req) await repo.updateObjection(req.id, { status: 'REJECTED', decided_by: actor.id, decided_at: now, decision_note: comment ?? null });
        await this.move(repo, o, back, 'OBJECTION_REJECTED', actor.id, { previous_status: null }, comment);
        return back;
      }
      const takeOff = req ? objectionTakeOff(req.type, req.requested_amount, o.balance) : 0n;
      const waived = o.waived_total + takeOff;
      const balance = o.amount - waived - o.paid_total;
      const next = balance <= 0n ? ('CLOSED' as const) : ('NOTIFIED' as const);
      if (req) {
        await repo.updateObjection(req.id, {
          status: 'APPROVED',
          approved_amount: takeOff > 0n ? takeOff : null,
          decided_by: actor.id,
          decided_at: now,
          decision_note: comment ?? null,
        });
      }
      await this.move(
        repo,
        o,
        next,
        'OBJECTION_APPROVED',
        actor.id,
        {
          waived_total: waived,
          balance: balance < 0n ? 0n : balance,
          ...(req?.new_due_date ? { due_date: req.new_due_date } : {}),
          previous_status: null,
          overdue_at: null,
          notified_at: now,
          ...(next === 'CLOSED' ? { closed_at: now } : {}),
        },
        comment,
      );
      return next;
    });
    if (to) this.audit(o, to);
    return this.get(organizationId, o.id);
  }

  private async hasPendingRequest(organizationId: bigint, id: bigint): Promise<boolean> {
    const requests = await this.approvals.historyForEntity(organizationId, ENTITY, id);
    return requests.some((a) => a.status === 'PENDING');
  }

  /** "ຂໍທວງຂັ້ນສູງ (ສົ່ງຂໍອະນຸມັດ)" — stays COLLECTING until the ESCALATION request is approved. */
  async requestEscalation(organizationId: bigint, userId: bigint, id: bigint, reason: string): Promise<ObligationDetailView> {
    const o = await this.load(organizationId, id);
    if (!ESCALATABLE.includes(o.status)) throw new ConflictError('Only an obligation being followed up can be escalated');
    if (await this.hasPendingRequest(organizationId, id)) {
      throw new ConflictError('An escalation request is already waiting for approval');
    }
    await withTransaction(async (tx) => {
      await this.approvals.start(tx, {
        organizationId,
        type: 'ESCALATION',
        entityType: ENTITY,
        entityId: id,
        submittedBy: userId,
      });
      await this.repo.withDb(tx).addHistory({
        obligation_id: o.id,
        from_status: o.status,
        to_status: o.status,
        action: 'REQUEST_ESCALATION',
        note: reason,
        actor_id: userId,
      });
    });
    return this.get(organizationId, id);
  }

  /** Abandon a draft / returned obligation (kept for the record, out of every stage). */
  async cancel(organizationId: bigint, userId: bigint, id: bigint, reason: string): Promise<ObligationDetailView> {
    const o = await this.load(organizationId, id);
    if (!CANCELLABLE.includes(o.status)) throw new ConflictError(`An obligation in status ${o.status} cannot be cancelled`);
    await withTransaction(async (tx) => {
      await this.move(this.repo.withDb(tx), o, 'CANCELLED', 'CANCEL', userId, { cancelled_reason: reason }, reason);
    });
    this.audit(o, 'CANCELLED');
    return this.get(organizationId, id);
  }

  /** A new due date from an Excel import ("ປັບປຸງ" on an existing cycle) — any open status, logged. */
  async setDueDate(organizationId: bigint, userId: bigint, id: bigint, due: Date, note?: string): Promise<void> {
    const o = await this.load(organizationId, id);
    if (o.status === 'CLOSED' || o.status === 'CANCELLED') throw new ConflictError(`An obligation in status ${o.status} cannot change its due date`);
    if (o.due_date.getTime() === due.getTime()) return;
    await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      await repo.update(o.id, { due_date: due, updated_by: userId });
      await this.keepStatus(repo, o, 'IMPORT_DUE_DATE', userId, note || `${isoDate(o.due_date)} → ${isoDate(due)}`);
    });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.OBLIGATION,
      entityId: o.id,
      entityLabel: o.code,
      changes: [{ field: 'due_date', from: isoDate(o.due_date), to: isoDate(due) }],
    });
  }
}

export const obligationService = new ObligationService();
