import type { ObligationStatus } from '@/generated/prisma/client';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/common/errors';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { withTransaction } from '@/infra/prisma';
import { approvalService, type ApprovalService } from '@/modules/approvals/approval.service';
import { type ObligationRepository, obligationRepository } from '@/modules/obligations/obligation.repository';
import { PAYABLE, periodKeyOf } from '@/modules/obligations/obligation.rules';
import { type PaymentRepository, type PaymentRow, paymentRepository } from '@/modules/payments/payment.repository';
import type { ListPaymentsQuery, RecordPaymentInput } from '@/modules/payments/payment.schema';
import type { FinanceSummary, PaymentView } from '@/modules/payments/payment.types';

const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
const today = (): Date => new Date(`${isoDate(new Date())}T00:00:00.000Z`);
const joinNote = (...parts: (string | null | undefined)[]): string | null => parts.filter(Boolean).join(' · ') || null;

/**
 * Payments (ຂັ້ນຕອນ ກວດການຊຳລະ → ປິດພັນທະ):
 *   tracking records a payment on a NOTIFIED / COLLECTING / ESCALATED obligation → VERIFYING;
 *   finance verifies it → receipt RC-YYMM-NNNN, paid_total grows, and the obligation CLOSES when
 *   nothing is left (a partial payment returns it to where it was);
 *   or finance asks for more evidence → the obligation goes back to where it was.
 * Whoever recorded a payment may not verify it (segregation of duties, as for approvals).
 */
export class PaymentService {
  constructor(
    private readonly repo: PaymentRepository = paymentRepository,
    private readonly obligations: ObligationRepository = obligationRepository,
    private readonly approvals: ApprovalService = approvalService,
  ) {}

  async list(organizationId: bigint, query: ListPaymentsQuery): Promise<Paginated<PaymentView>> {
    const [rows, total] = await this.repo.list(organizationId, query);
    return paginate(await this.toViews(rows), total, query);
  }

  async get(organizationId: bigint, id: bigint): Promise<PaymentView> {
    const p = await this.repo.findInOrg(organizationId, id);
    if (!p) throw new NotFoundError('Payment not found');
    return (await this.toViews([p]))[0]!;
  }

  async summary(organizationId: bigint): Promise<FinanceSummary> {
    const s = await this.repo.summary(organizationId);
    const money = (v: { amount: bigint; count: number }) => ({ amount: v.amount.toString(), count: v.count });
    return { waiting: money(s.waiting), received: money(s.received), outstanding: money(s.outstanding) };
  }

  private async toViews(rows: PaymentRow[]): Promise<PaymentView[]> {
    const ids = [...new Set(rows.flatMap((p) => [p.created_by, p.verified_by]).filter((v): v is bigint => v !== null))];
    const users = await this.repo.userNames(ids);
    const nameOf = new Map(users.map((u) => [u.id.toString(), u.name || u.email]));
    const who = (id: bigint | null) => (id ? { id, name: nameOf.get(id.toString()) ?? '—' } : null);
    return rows.map((p) => ({
      id: p.id,
      code: p.code,
      amount: p.amount.toString(),
      paid_date: isoDate(p.paid_date),
      channel: p.channel,
      bank: p.bank?.code ?? null,
      bank_reference: p.bank_reference,
      status: p.status,
      receipt_no: p.receipt_no,
      reject_reason: p.reject_reason,
      note: p.note,
      recorded_by: who(p.created_by),
      verified_by: who(p.verified_by),
      verified_at: p.verified_at?.toISOString() ?? null,
      created_at: p.created_at.toISOString(),
      company: p.company,
      obligations: p.allocations.map((a) => ({
        id: a.obligation.id,
        code: a.obligation.code,
        status: a.obligation.status,
        type: a.obligation.obligation_type.name,
        project: a.obligation.project,
        amount: a.amount.toString(),
      })),
    }));
  }

  /** "ບັນທຶກການຊຳລະ" — tracking records what the company paid; finance verifies it next. */
  async record(organizationId: bigint, userId: bigint, obligationId: bigint, input: RecordPaymentInput): Promise<PaymentView> {
    const o = await this.obligations.findInOrg(organizationId, obligationId);
    if (!o) throw new NotFoundError('Obligation not found');
    if (!PAYABLE.includes(o.status)) throw new ConflictError(`A payment cannot be recorded in status ${o.status}`);
    const requests = await this.approvals.historyForEntity(organizationId, 'obligation', o.id);
    if (requests.some((a) => a.status === 'PENDING')) {
      throw new ConflictError('Decide the pending escalation request before recording a payment');
    }
    if (await this.repo.findPendingFor(o.id)) throw new ConflictError('A payment is already waiting for finance');

    const amount = input.amount !== undefined ? BigInt(input.amount) : o.balance;
    if (amount <= 0n) throw new BadRequestError('Nothing is left to pay on this obligation');
    if (amount > o.balance) throw new BadRequestError('The amount is more than the balance');
    const paidDate = input.paid_date ? new Date(`${input.paid_date}T00:00:00.000Z`) : today();
    if (paidDate > today()) throw new BadRequestError('The payment date cannot be in the future');

    const payment = await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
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
          bank_reference: input.bank_reference ?? null,
          status: 'PENDING_VERIFY',
          note: input.note ?? null,
          created_by: userId,
          updated_by: userId,
        },
        o.id,
        userId,
      );
      const obs = this.obligations.withDb(tx);
      await obs.update(o.id, { status: 'VERIFYING', previous_status: o.status, updated_by: userId });
      await obs.addHistory({
        obligation_id: o.id,
        from_status: o.status,
        to_status: 'VERIFYING',
        action: 'RECORD_PAYMENT',
        note: joinNote(code, input.note),
        actor_id: userId,
      });
      return p;
    });
    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.PAYMENT,
      entityId: payment.id,
      entityLabel: `${payment.code} ${o.code}`,
      after: { code: payment.code, obligation: o.code, amount: amount.toString(), channel: input.channel, bank: input.bank ?? null },
    });
    return this.get(organizationId, payment.id);
  }

  private async loadPending(organizationId: bigint, actorId: bigint, id: bigint) {
    const p = await this.repo.findInOrg(organizationId, id);
    if (!p) throw new NotFoundError('Payment not found');
    if (p.status !== 'PENDING_VERIFY') throw new ConflictError('This payment is not waiting for verification');
    if (p.created_by === actorId) throw new ForbiddenError('You cannot verify a payment you recorded yourself');
    return p;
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

  /** "ຂໍຫຼັກຖານເພີ່ມ" — finance cannot match the money: the obligation goes back to tracking. */
  async needEvidence(organizationId: bigint, actorId: bigint, id: bigint, reason: string): Promise<PaymentView> {
    const p = await this.loadPending(organizationId, actorId, id);
    await withTransaction(async (tx) => {
      await this.repo.withDb(tx).update(p.id, { status: 'NEED_EVIDENCE', reject_reason: reason, updated_by: actorId });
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
          action: 'NEED_EVIDENCE',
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
      changes: [{ field: 'status', from: p.status, to: 'NEED_EVIDENCE' }],
    });
    return this.get(organizationId, p.id);
  }
}

export const paymentService = new PaymentService();
