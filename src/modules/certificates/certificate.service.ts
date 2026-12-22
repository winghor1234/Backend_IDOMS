import { randomBytes } from 'node:crypto';
import type { DataScope } from '@/common/access/data-scope';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { ConflictError, NotFoundError } from '@/common/errors';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { isoDate } from '@/common/utils/date-only';
import { actorNames } from '@/common/people/actor-name.repository';
import { withTransaction } from '@/infra/prisma';
import {
  type CertificateRepository,
  type CertificateRow,
  certificateRepository,
  type ReadyRow,
} from '@/modules/certificates/certificate.repository';
import { newVerifyCode, normalizeKey } from '@/modules/certificates/certificate.rules';
import type { ListCertificatesQuery, ReadyQuery } from '@/modules/certificates/certificate.schema';
import type {
  CertificateSummary,
  CertificateView,
  PublicCertificateView,
  ReadyItem,
} from '@/modules/certificates/certificate.types';

const receiptsOf = (o: Pick<ReadyRow, 'allocations'>) =>
  o.allocations.flatMap(({ payment: p }) => (p.receipt_no ? [{ payment_id: p.id, no: p.receipt_no }] : []));

export const toReadyItem = (o: ReadyRow): ReadyItem => ({
  id: o.id,
  code: o.code,
  type: o.obligation_type.name,
  amount: o.paid_total.toString(),
  closed_at: o.closed_at?.toISOString() ?? null,
  company: o.project.company,
  project: { id: o.project.id, code: o.project.code, name: o.project.name },
  receipts: receiptsOf(o),
});

/**
 * Certificates (ໃບຢັ້ງຢືນການຊຳລະພັນທະ), design `Cert` — ONE step:
 *   CLOSED obligation → the head / finance issues it (ISSUED, CT-YYYY-NNNN, a QR token and a
 *   printed OTS code) → print. Issued means valid; it can't be edited, only revoked with a
 *   reason (the number is never reused and the obligation is ready for a new certificate).
 */
export class CertificateService {
  constructor(private readonly repo: CertificateRepository = certificateRepository) {}

  async list(organizationId: bigint, scope: DataScope, query: ListCertificatesQuery): Promise<Paginated<CertificateView>> {
    const [rows, total] = await this.repo.list(organizationId, scope, query);
    return paginate(await this.toViews(rows), total, query);
  }

  async get(organizationId: bigint, id: bigint): Promise<CertificateView> {
    const c = await this.repo.findInOrg(organizationId, id);
    if (!c) throw new NotFoundError('Certificate not found');
    return (await this.toViews([c]))[0]!;
  }

  async ready(organizationId: bigint, scope: DataScope, query: ReadyQuery): Promise<Paginated<ReadyItem>> {
    const [rows, total] = await this.repo.ready(organizationId, scope, query.q, query);
    return paginate(rows.map(toReadyItem), total, query);
  }

  summary(organizationId: bigint, scope: DataScope): Promise<CertificateSummary> {
    return this.repo.summary(organizationId, scope);
  }

  /** Public, by the QR token or the printed code: enough to tell a real certificate from a fake. */
  async verify(key: string): Promise<PublicCertificateView> {
    const c = await this.repo.findByKey(normalizeKey(key));
    if (!c) throw new NotFoundError('Certificate not found');
    return {
      code: c.code,
      verify_code: c.verify_code,
      status: c.status,
      company: c.project.company.name,
      tin: c.project.company.tin,
      project: `${c.project.code} ${c.project.name}`,
      obligation: c.obligation ? `${c.obligation.code} · ${c.obligation.obligation_type.name}` : null,
      amount: c.amount.toString(),
      period_start: isoDate(c.period_start),
      period_end: isoDate(c.period_end),
      issued_at: c.signed_at?.toISOString() ?? null,
      revoked_at: c.revoked_at?.toISOString() ?? null,
    };
  }

  /** "ອອກໃບຢັ້ງຢືນ" — valid at once. */
  async issue(organizationId: bigint, userId: bigint, obligationId: bigint): Promise<CertificateView> {
    const o = await this.repo.findObligation(organizationId, obligationId);
    if (!o) throw new NotFoundError('Obligation not found');
    if (o.status !== 'CLOSED') throw new ConflictError('Only a closed obligation can get a certificate');
    const live = await this.repo.findIssuedFor(o.id);
    if (live) throw new ConflictError(`This obligation already has certificate ${live.code}`);

    const c = await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      const year = String(new Date().getUTCFullYear());
      const code = formatDocumentNo('CT', await nextDocumentNo(tx, organizationId, 'CT', year), year);
      const row = await repo.create({
        organization_id: organizationId,
        code,
        project_id: o.project_id,
        obligation_id: o.id,
        amount: o.paid_total,
        receipt_no: receiptsOf(o).map((r) => r.no).join(', ').slice(0, 200) || null,
        period_start: o.period_start,
        period_end: o.period_end,
        status: 'ISSUED',
        verify_token: randomBytes(24).toString('base64url'),
        verify_code: newVerifyCode(),
        signed_by: userId,
        signed_at: new Date(),
        created_by: userId,
      });
      await this.history(repo, o.id, userId, 'CERTIFICATE_ISSUED', code);
      return row;
    });
    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.CERTIFICATE,
      entityId: c.id,
      entityLabel: `${c.code} ${o.code}`,
      after: { code: c.code, obligation: o.code, amount: c.amount.toString(), status: c.status },
    });
    return this.get(organizationId, c.id);
  }

  /** "ຖອນໃບຢັ້ງຢືນ" — with a reason; the obligation can then be certified again. */
  async revoke(organizationId: bigint, userId: bigint, id: bigint, reason: string): Promise<CertificateView> {
    const c = await this.repo.findInOrg(organizationId, id);
    if (!c) throw new NotFoundError('Certificate not found');
    if (c.status === 'REVOKED') throw new ConflictError('This certificate is already revoked');
    await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      await repo.update(c.id, { status: 'REVOKED', revoked_reason: reason, revoked_by: userId, revoked_at: new Date() });
      if (c.obligation_id) await this.history(repo, c.obligation_id, userId, 'CERTIFICATE_REVOKED', `${c.code} · ${reason}`);
    });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.CERTIFICATE,
      entityId: c.id,
      entityLabel: c.code,
      changes: [
        { field: 'status', from: c.status, to: 'REVOKED' },
        { field: 'revoked_reason', from: null, to: reason },
      ],
    });
    return this.get(organizationId, id);
  }

  /** A certificate event on the obligation's timeline (the status stays CLOSED). */
  private history(repo: CertificateRepository, obligationId: bigint, actorId: bigint, action: string, note: string) {
    return repo.addHistory({
      obligation_id: obligationId,
      from_status: 'CLOSED',
      to_status: 'CLOSED',
      action,
      note,
      actor_id: actorId,
    });
  }

  private async toViews(rows: CertificateRow[]): Promise<CertificateView[]> {
    const who = await actorNames.lookup(rows.flatMap((c) => [c.signed_by, c.revoked_by]));
    return rows.map((c) => ({
      id: c.id,
      code: c.code,
      status: c.status,
      verify_token: c.verify_token,
      verify_code: c.verify_code,
      amount: c.amount.toString(),
      receipt_no: c.receipt_no,
      period_start: isoDate(c.period_start),
      period_end: isoDate(c.period_end),
      issued_by: who(c.signed_by),
      issued_at: c.signed_at?.toISOString() ?? null,
      revoked_by: who(c.revoked_by),
      revoked_at: c.revoked_at?.toISOString() ?? null,
      revoked_reason: c.revoked_reason,
      created_at: c.created_at.toISOString(),
      company: c.project.company,
      project: { id: c.project.id, code: c.project.code, name: c.project.name },
      obligation: c.obligation
        ? { id: c.obligation.id, code: c.obligation.code, type: c.obligation.obligation_type.name }
        : null,
    }));
  }
}

export const certificateService = new CertificateService();
