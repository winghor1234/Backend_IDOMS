import type { ObligationStatus, PaymentStatus, Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/common/errors';
import { fileRefs } from '@/common/files/file-ref.repository';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { paginate } from '@/common/utils/pagination';
import { isoDate, parseDate, todayUtc } from '@/common/utils/date-only';
import { withTransaction } from '@/infra/prisma';
import { approvalService, type ApprovalService } from '@/modules/approvals/approval.service';
import { type CycleSchedule, type ObligationRepository, obligationRepository } from '@/modules/obligations/obligation.repository';
import { type ObligationCycleService, obligationCycleService } from '@/modules/obligations/obligation-cycle.service';
import { CYCLE_MONTHS, cycleAmount, PAYABLE, periodKeyOf } from '@/modules/obligations/obligation.rules';
import { type PaymentRepository, type PaymentRow, paymentRepository } from '@/modules/payments/payment.repository';
import { eventOf, extraCycles, prepayOptions, reasonOf } from '@/modules/payments/payment.rules';
import type { ListPaymentsQuery, RecordPaymentInput, ResubmitInput } from '@/modules/payments/payment.schema';
import type {
  PayableOption,
  PaymentDetail,
  PaymentList,
  PaymentLogItem,
  PaymentView,
  PrepayView,
  ReferenceMatch,
} from '@/modules/payments/payment.types';
import { toPaymentViews } from '@/modules/payments/payment.view';

type PayableRow = {
  id: bigint;
  status: ObligationStatus;
  code: string;
  balance: bigint;
  period_start: Date;
  period_end: Date;
  project_id: bigint;
};

/** Registration section 5 "ຮອບຊຳລະ" (1 / 6 / 12), kept in the schedule's `calc_params`. */
const planMonthsOf = (raw: unknown): number | null => {
  const v = raw && typeof raw === 'object' ? (raw as { plan_months?: unknown }).plan_months : null;
  return typeof v === 'number' ? v : null;
};

const joinNote = (...parts: (string | null | undefined)[]): string | null => parts.filter(Boolean).join(' · ') || null;

/** Finance sends a payment back: ask for more proof (tracking may resend) or reject it (closed). */
type SendBack = { status: Extract<PaymentStatus, 'NEED_EVIDENCE' | 'REJECTED'>; action: string };
const NEED_EVIDENCE: SendBack = { status: 'NEED_EVIDENCE', action: 'NEED_EVIDENCE' };
const REJECT: SendBack = { status: 'REJECTED', action: 'REJECT_PAYMENT' };

/**
 * Payments (ຂັ້ນຕອນ ກວດການຊຳລະ → ປິດພັນທະ):
 *   tracking records a payment with its slip on a NOTIFIED / COLLECTING / ESCALATED obligation → VERIFYING;
 *   finance verifies it → receipt RC-YYMM-NNNN, paid_total grows, and the obligation CLOSES when
 *   nothing is left (a partial payment returns it to where it was);
 *   or finance asks for more evidence (tracking resends it with a new slip) or rejects it — either
 *   way the obligation goes back to where it was.
 * Whoever recorded a payment may not verify it (segregation of duties, as for approvals).
 */
export class PaymentService {
  constructor(
    private readonly repo: PaymentRepository = paymentRepository,
    private readonly obligations: ObligationRepository = obligationRepository,
    private readonly approvals: ApprovalService = approvalService,
    private readonly cycles: Pick<ObligationCycleService, 'after' | 'create'> = obligationCycleService,
  ) {}

  async list(organizationId: bigint, scope: DataScope, query: ListPaymentsQuery): Promise<PaymentList> {
    const { sort, order, limit, offset, ...filters } = query;
    const r = await this.repo.list(organizationId, scope, filters, { sort, order, limit, offset });
    const counts: PaymentList['counts'] = { all: r.counts.reduce((n, c) => n + c.count, 0) };
    for (const c of r.counts) counts[c.status] = c.count;
    return {
      ...paginate(await toPaymentViews(organizationId, r.rows), r.total, query),
      amount: r.amount.toString(),
      counts,
    };
  }

  async get(organizationId: bigint, id: bigint): Promise<PaymentDetail> {
    const p = await this.load(organizationId, id);
    const [[view], audit] = await Promise.all([toPaymentViews(organizationId, [p]), this.repo.auditOf(organizationId, id)]);
    const log = audit.flatMap((a): PaymentLogItem[] => {
      const event = eventOf(a.action, a.changes);
      return event ? [{ event, at: a.created_at.toISOString(), actor: a.actor_name, reason: reasonOf(a.changes) }] : [];
    });
    return { ...view!, log };
  }

  /** "ລະບົບກວດວ່າເລກນີ້ເຄີຍໃຊ້ແລ້ວ ຫຼືບໍ່" — another live payment with the same bank reference. */
  async checkReference(organizationId: bigint, reference: string, exclude?: bigint): Promise<ReferenceMatch> {
    const m = await this.repo.findByReference(organizationId, reference, exclude);
    return { match: m ? { id: m.id, code: m.code, company: m.company.name } : null };
  }

  /** Obligations a payment can be recorded on right now. */
  async payable(organizationId: bigint, scope: DataScope, q?: string): Promise<{ items: PayableOption[] }> {
    const rows = await this.repo.payable(organizationId, scope, q || undefined);
    const schedules = await this.firstSchedules(rows.map((o) => o.project_id));
    return {
      items: rows.map((o) => ({
        id: o.id,
        code: o.code,
        company: o.project.company.name,
        type: o.obligation_type.name,
        amount: o.amount.toString(),
        paid_total: o.paid_total.toString(),
        balance: o.balance.toString(),
        due_date: isoDate(o.due_date),
        period_start: isoDate(o.period_start),
        period_end: isoDate(o.period_end),
        prepay: prepayViewOf({ start: o.period_start, end: o.period_end }, schedules.get(o.project_id) ?? null),
      })),
    };
  }

  /**
   * "ບັນທຶກການຊຳລະ" — tracking records what the company paid, with the slip; finance verifies it next.
   * With `months` 6 / 12 (ຈ່າຍລ່ວງໜ້າ) the next cycles are created now and the payment covers them all,
   * in full — the money splits over this obligation's balance and each new cycle's amount.
   */
  async record(organizationId: bigint, userId: bigint, obligationId: bigint, input: RecordPaymentInput): Promise<PaymentView> {
    const o = await this.loadPayable(organizationId, obligationId);
    const ahead = input.months && input.months > 1 ? await this.prepayPlan(o, input.months) : null;
    const total = ahead ? o.balance + BigInt(ahead.extra) * cycleAmount(ahead.schedule.amount, ahead.schedule.frequency) : o.balance;
    const amount = input.amount !== undefined ? BigInt(input.amount) : total;
    if (amount <= 0n) throw new BadRequestError('Nothing is left to pay on this obligation');
    if (amount > total) throw new BadRequestError('The amount is more than the balance');
    if (ahead && amount !== total) throw new BadRequestError('A payment ahead must pay every cycle in full');
    const paidDate = input.paid_date ? parseDate(input.paid_date) : todayUtc();
    if (paidDate > todayUtc()) throw new BadRequestError('The payment date cannot be in the future');
    await this.assertFile(organizationId, input.evidence_file_id);

    const { payment, covered } = await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      const next = ahead ? await this.createCycles(tx, ahead.schedule, o.period_end, ahead.extra, userId) : [];
      const covered = [o, ...next];
      const key = periodKeyOf(new Date());
      const code = formatDocumentNo('PM', await nextDocumentNo(tx, organizationId, 'PM', key), key);
      const bankId = input.bank ? await repo.bankId(organizationId, input.bank) : null;
      const p = await repo.create(
        {
          organization_id: organizationId,
          code,
          company_id: o.project.company.id,
          amount,
          paid_date: paidDate,
          channel: input.channel,
          bank_id: bankId,
          bank_reference: input.bank_reference || null,
          evidence_file_id: input.evidence_file_id,
          status: 'PENDING_VERIFY',
          note: input.note ?? null,
          created_by: userId,
          updated_by: userId,
        },
        covered.map((c, i) => ({ obligationId: c.id, amount: i === 0 ? (ahead ? o.balance : amount) : c.balance })),
        userId,
      );
      for (const c of covered) await this.toVerifying(tx, c, userId, 'RECORD_PAYMENT', joinNote(code, input.note));
      return { payment: p, covered };
    });
    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.PAYMENT,
      entityId: payment.id,
      entityLabel: `${payment.code} ${o.code}`,
      after: {
        code: payment.code,
        obligation: covered.map((c) => c.code).join(', '),
        amount: amount.toString(),
        channel: input.channel,
        bank: input.bank ?? null,
        ...(ahead ? { months: input.months } : {}),
      },
    });
    return this.get(organizationId, payment.id);
  }

  /** The prepayment asked for is allowed on this obligation (see `prepayOptions`). */
  private async prepayPlan(o: PayableRow, months: number): Promise<{ schedule: CycleSchedule; extra: number }> {
    const schedule = await this.obligations.findCycleSchedule(o.project_id);
    const extra = schedule ? extraCycles(months, schedule.frequency) : null;
    if (!schedule || !extra || !prepayOptions({ start: o.period_start, end: o.period_end }, schedule).includes(months as 6 | 12)) {
      throw new BadRequestError(`This obligation cannot be paid ${months} months ahead`);
    }
    return { schedule, extra };
  }

  /** Inside `tx`: the `count` cycles after `last`, each NOTIFIED (history PREPAY_CREATE). */
  private async createCycles(tx: Prisma.TransactionClient, s: CycleSchedule, last: Date, count: number, userId: bigint) {
    const made: PayableRow[] = [];
    const now = new Date();
    for (let i = 0; i < count; i++) {
      const cycle = await this.cycles.after(s, last);
      const o = await this.cycles.create(tx, s, last, cycle, { action: 'PREPAY_CREATE', actorId: userId }, now);
      if (!o) throw new ConflictError('The next cycle was just created — reload and try again');
      made.push(o);
      last = cycle.end;
    }
    return made;
  }

  /** The registration schedule (first one) of each project. */
  private async firstSchedules(projectIds: bigint[]): Promise<Map<bigint, CycleSchedule>> {
    const out = new Map<bigint, CycleSchedule>();
    if (!projectIds.length) return out;
    for (const s of await this.obligations.findCycleSchedules([...new Set(projectIds)])) {
      if (!out.has(s.project_id)) out.set(s.project_id, s);
    }
    return out;
  }

  /** "ສົ່ງຢືນຢັນອີກຄັ້ງ" — tracking answers "ຂໍຫຼັກຖານເພີ່ມ" with a new slip. */
  async resubmit(organizationId: bigint, userId: bigint, id: bigint, input: ResubmitInput): Promise<PaymentView> {
    const p = await this.load(organizationId, id);
    if (p.status !== 'NEED_EVIDENCE') throw new ConflictError('Only a payment sent back for evidence can be resent');
    if (!p.allocations.length) throw new ConflictError('This payment pays no obligation');
    const covered: PayableRow[] = [];
    for (const a of p.allocations) {
      const o = await this.loadPayable(organizationId, a.obligation.id);
      if (a.amount > o.balance) throw new ConflictError('The amount is now more than the balance — record a new payment');
      covered.push(o);
    }
    await this.assertFile(organizationId, input.evidence_file_id);

    await withTransaction(async (tx) => {
      await this.repo.withDb(tx).update(p.id, {
        status: 'PENDING_VERIFY',
        evidence_file_id: input.evidence_file_id,
        bank_reference: input.bank_reference ?? p.bank_reference,
        note: input.note ?? p.note,
        reject_reason: null,
        updated_by: userId,
      });
      for (const o of covered) await this.toVerifying(tx, o, userId, 'RESUBMIT_PAYMENT', joinNote(p.code, input.note));
    });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.PAYMENT,
      entityId: p.id,
      entityLabel: p.code,
      changes: [{ field: 'status', from: p.status, to: 'PENDING_VERIFY' }],
    });
    return this.get(organizationId, p.id);
  }

  /**
   * "ຢືນຢັນເງິນ ແລະອອກໃບຮັບ" — issue the receipt and apply the money. Each obligation the payment
   * covers CLOSES once its balance reaches 0; otherwise it returns to the status it came from.
   */
  async verify(organizationId: bigint, actorId: bigint, id: bigint, note?: string): Promise<PaymentView> {
    const p = await this.loadPending(organizationId, actorId, id);
    const receipt = await withTransaction(async (tx) => {
      const key = periodKeyOf(new Date());
      const receiptNo = formatDocumentNo('RC', await nextDocumentNo(tx, organizationId, 'RC', key), key);
      const now = new Date();
      await this.repo.withDb(tx).update(p.id, {
        status: 'VERIFIED',
        receipt_no: receiptNo,
        verified_by: actorId,
        verified_at: now,
        updated_by: actorId,
      });
      const obs = this.obligations.withDb(tx);
      for (const a of p.allocations) {
        const o = await obs.findInOrg(organizationId, a.obligation.id);
        if (!o) continue;
        const paid = o.paid_total + a.amount;
        const balance = o.amount - o.waived_total - paid;
        const to: ObligationStatus = balance <= 0n ? 'CLOSED' : (o.previous_status ?? 'COLLECTING');
        await obs.update(o.id, {
          status: to,
          paid_total: paid,
          balance: balance < 0n ? 0n : balance,
          previous_status: null,
          ...(to === 'CLOSED' ? { closed_at: now } : {}),
          updated_by: actorId,
        });
        await obs.addHistory({
          obligation_id: o.id,
          from_status: o.status,
          to_status: to,
          action: 'VERIFY_PAYMENT',
          note: joinNote(receiptNo, note),
          actor_id: actorId,
        });
      }
      return receiptNo;
    });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.PAYMENT,
      entityId: p.id,
      entityLabel: p.code,
      changes: [
        { field: 'status', from: p.status, to: 'VERIFIED' },
        { field: 'receipt_no', from: null, to: receipt },
      ],
    });
    return this.get(organizationId, p.id);
  }

  /** "ຂໍຫຼັກຖານເພີ່ມ" — finance cannot match the money yet; tracking may resend it with a new slip. */
  needEvidence(organizationId: bigint, actorId: bigint, id: bigint, reason: string): Promise<PaymentView> {
    return this.sendBack(organizationId, actorId, id, reason, NEED_EVIDENCE);
  }

  /** "ປະຕິເສດການຊຳລະ" — the money never arrived (or is not this obligation's); the payment is closed. */
  reject(organizationId: bigint, actorId: bigint, id: bigint, reason: string): Promise<PaymentView> {
    return this.sendBack(organizationId, actorId, id, reason, REJECT);
  }

  /** The payment leaves finance; every obligation it covered returns to the status it came from. */
  private async sendBack(organizationId: bigint, actorId: bigint, id: bigint, reason: string, kind: SendBack): Promise<PaymentView> {
    const p = await this.loadPending(organizationId, actorId, id);
    await withTransaction(async (tx) => {
      await this.repo.withDb(tx).update(p.id, { status: kind.status, reject_reason: reason, updated_by: actorId });
      const obs = this.obligations.withDb(tx);
      for (const a of p.allocations) {
        const o = await obs.findInOrg(organizationId, a.obligation.id);
        if (!o || o.status !== 'VERIFYING') continue;
        const to = o.previous_status ?? 'COLLECTING';
        await obs.update(o.id, { status: to, previous_status: null, updated_by: actorId });
        await obs.addHistory({
          obligation_id: o.id,
          from_status: o.status,
          to_status: to,
          action: kind.action,
          note: joinNote(p.code, reason),
          actor_id: actorId,
        });
      }
    });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.PAYMENT,
      entityId: p.id,
      entityLabel: p.code,
      changes: [
        { field: 'status', from: p.status, to: kind.status },
        { field: 'reject_reason', from: null, to: reason },
      ],
    });
    return this.get(organizationId, p.id);
  }

  private async load(organizationId: bigint, id: bigint): Promise<PaymentRow> {
    const p = await this.repo.findInOrg(organizationId, id);
    if (!p) throw new NotFoundError('Payment not found');
    return p;
  }

  private async loadPending(organizationId: bigint, actorId: bigint, id: bigint): Promise<PaymentRow> {
    const p = await this.load(organizationId, id);
    if (p.status !== 'PENDING_VERIFY') throw new ConflictError('This payment is not waiting for verification');
    if (p.created_by === actorId) throw new ForbiddenError('You cannot verify a payment you recorded yourself');
    return p;
  }

  /** The obligation can take a payment: payable status, no open request, none waiting for finance. */
  private async loadPayable(organizationId: bigint, obligationId: bigint) {
    const o = await this.obligations.findInOrg(organizationId, obligationId);
    if (!o) throw new NotFoundError('Obligation not found');
    if (!PAYABLE.includes(o.status)) throw new ConflictError(`A payment cannot be recorded in status ${o.status}`);
    const requests = await this.approvals.historyForEntity(organizationId, 'obligation', o.id);
    if (requests.some((a) => a.status === 'PENDING')) {
      throw new ConflictError('Decide the pending request on this obligation before recording a payment');
    }
    if (await this.repo.findPendingFor(o.id)) throw new ConflictError('A payment is already waiting for finance');
    return o;
  }

  private async assertFile(organizationId: bigint, fileId: bigint): Promise<void> {
    if (!(await fileRefs.allExist(organizationId, [fileId]))) throw new BadRequestError('The evidence file was not found');
  }

  private async toVerifying(
    tx: Prisma.TransactionClient,
    o: { id: bigint; status: ObligationStatus },
    userId: bigint,
    action: string,
    note: string | null,
  ): Promise<void> {
    const obs = this.obligations.withDb(tx);
    await obs.update(o.id, { status: 'VERIFYING', previous_status: o.status, updated_by: userId });
    await obs.addHistory({ obligation_id: o.id, from_status: o.status, to_status: 'VERIFYING', action, note, actor_id: userId });
  }
}

/** What the record form needs to offer "6 / 12 ເດືອນ" on an obligation. */
function prepayViewOf(period: { start: Date; end: Date }, s: CycleSchedule | null): PrepayView | null {
  const months = prepayOptions(period, s);
  if (!s || !months.length) return null;
  return {
    months,
    cycle_amount: cycleAmount(s.amount, s.frequency).toString(),
    cycle_months: CYCLE_MONTHS[s.frequency],
    plan_months: planMonthsOf(s.calc_params),
  };
}

export const paymentService = new PaymentService();
