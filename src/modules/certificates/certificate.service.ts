import { randomBytes } from 'node:crypto';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { ConflictError, ForbiddenError, NotFoundError } from '@/common/errors';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { withTransaction } from '@/infra/prisma';
import {
  type CertificateRepository,
  type CertificateRow,
  certificateRepository,
} from '@/modules/certificates/certificate.repository';
import type { ListCertificatesQuery } from '@/modules/certificates/certificate.schema';
import type {
  CertificateSummary,
  CertificateView,
  PublicCertificateView,
  ReadyItem,
} from '@/modules/certificates/certificate.types';

const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

/**
 * Certificates (ໃບຢັ້ງຢືນການຊຳລະພັນທະ), prototype `certV`:
 *   CLOSED obligation → tracking prepares it (PENDING_SIGN, CT-YYYY-NNNN + a verify token)
 *   → the head signs it (ISSUED) → print, with a QR code to the public verify page.
 * The head may also revoke one (pending or issued) with a reason; the obligation is then free
 * for a new certificate. Whoever prepared a certificate may not sign it.
 */
export class CertificateService {
  constructor(private readonly repo: CertificateRepository = certificateRepository) {}

  async list(organizationId: bigint, query: ListCertificatesQuery): Promise<Paginated<CertificateView>> {
    const [rows, total] = await this.repo.list(organizationId, query);
    return paginate(await this.toViews(rows), total, query);
  }

  async get(organizationId: bigint, id: bigint): Promise<CertificateView> {
    const c = await this.repo.findInOrg(organizationId, id);
    if (!c) throw new NotFoundError('Certificate not found');
    return (await this.toViews([c]))[0]!;
  }

  async ready(organizationId: bigint): Promise<{ items: ReadyItem[] }> {
    const rows = await this.repo.ready(organizationId, 100);
    return {
      items: rows.map((o) => ({
        id: o.id,
        code: o.code,
        type: o.obligation_type.name,
        amount: o.amount.toString(),
        closed_at: o.closed_at?.toISOString() ?? null,
        company: o.project.company,
        project: { id: o.project.id, code: o.project.code, name: o.project.name },
      })),
    };
  }

  summary(organizationId: bigint): Promise<CertificateSummary> {
    return this.repo.summary(organizationId);
  }

  /** Public, by the QR token: just enough to tell a real certificate from a fake one. */
  async verify(token: string): Promise<PublicCertificateView> {
    const c = await this.repo.findByToken(token);
    if (!c || c.status === 'DRAFT' || c.status === 'PENDING_SIGN') throw new NotFoundError('Certificate not found');
    return {
      code: c.code,
      status: c.status,
      company: c.project.company.name,
      tin: c.project.company.tin,
      project: `${c.project.code} ${c.project.name}`,
      obligation: c.obligation ? `${c.obligation.code} · ${c.obligation.obligation_type.name}` : null,
      amount: c.amount.toString(),
      period_start: isoDate(c.period_start),
      period_end: isoDate(c.period_end),
      signed_at: c.signed_at?.toISOString() ?? null,
    };
  }

  private async toViews(rows: CertificateRow[]): Promise<CertificateView[]> {
    const ids = [...new Set(rows.flatMap((c) => [c.created_by, c.signed_by]).filter((v): v is bigint => v !== null))];
    const users = await this.repo.userNames(ids);
    const nameOf = new Map(users.map((u) => [u.id.toString(), u.name || u.email]));
    const who = (id: bigint | null) => (id ? { id, name: nameOf.get(id.toString()) ?? '—' } : null);
    return rows.map((c) => ({
      id: c.id,
      code: c.code,
      status: c.status,
      verify_token: c.verify_token,
      amount: c.amount.toString(),
      receipt_no: c.receipt_no,
      period_start: isoDate(c.period_start),
      period_end: isoDate(c.period_end),
      prepared_by: who(c.created_by),
      signed_by: who(c.signed_by),
      signed_at: c.signed_at?.toISOString() ?? null,
      revoked_reason: c.revoked_reason,
      created_at: c.created_at.toISOString(),
      company: c.project.company,
      project: { id: c.project.id, code: c.project.code, name: c.project.name },
      obligation: c.obligation
        ? { id: c.obligation.id, code: c.obligation.code, type: c.obligation.obligation_type.name }
        : null,
    }));
  }

  /** "ອອກໃບຢັ້ງຢືນ" — prepare the certificate of a CLOSED obligation; it waits for the head. */
  async issue(organizationId: bigint, userId: bigint, obligationId: bigint): Promise<CertificateView> {
    const o = await this.repo.findObligation(organizationId, obligationId);
    if (!o) throw new NotFoundError('Obligation not found');
    if (o.status !== 'CLOSED') throw new ConflictError('Only a closed obligation can get a certificate');
    const live = await this.repo.findLiveFor(o.id);
    if (live) throw new ConflictError(`This obligation already has certificate ${live.code}`);

    const receipts = o.allocations.map((a) => a.payment.receipt_no).filter((r): r is string => !!r);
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
        receipt_no: receipts.join(', ').slice(0, 200) || null,
        period_start: o.period_start,
        period_end: o.period_end,
        status: 'PENDING_SIGN',
        verify_token: randomBytes(24).toString('base64url'),
        created_by: userId,
      });
      await repo.addHistory({
        obligation_id: o.id,
        from_status: 'CLOSED',
        to_status: 'CLOSED',
        action: 'CERTIFICATE_PREPARED',
        note: code,
        actor_id: userId,
      });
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

  /** "ລົງນາມ" — the head signs: PENDING_SIGN → ISSUED. */
  async sign(organizationId: bigint, userId: bigint, id: bigint): Promise<CertificateView> {
    const c = await this.repo.findInOrg(organizationId, id);
    if (!c) throw new NotFoundError('Certificate not found');
    if (c.status !== 'PENDING_SIGN') throw new ConflictError('This certificate is not waiting for a signature');
    if (c.created_by === userId) throw new ForbiddenError('You cannot sign a certificate you prepared yourself');
    await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      await repo.update(c.id, { status: 'ISSUED', signed_by: userId, signed_at: new Date() });
      if (c.obligation_id) {
        await repo.addHistory({
          obligation_id: c.obligation_id,
          from_status: 'CLOSED',
          to_status: 'CLOSED',
          action: 'CERTIFICATE_ISSUED',
          note: c.code,
          actor_id: userId,
        });
      }
    });
    this.audit(c, 'ISSUED');
    return this.get(organizationId, id);
  }

  /** Cancel a pending certificate or revoke an issued one; the obligation can be certified again. */
  async revoke(organizationId: bigint, userId: bigint, id: bigint, reason: string): Promise<CertificateView> {
    const c = await this.repo.findInOrg(organizationId, id);
    if (!c) throw new NotFoundError('Certificate not found');
    if (c.status === 'REVOKED') throw new ConflictError('This certificate is already revoked');
    await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      await repo.update(c.id, { status: 'REVOKED', revoked_reason: reason });
      if (c.obligation_id) {
        await repo.addHistory({
          obligation_id: c.obligation_id,
          from_status: 'CLOSED',
          to_status: 'CLOSED',
          action: 'CERTIFICATE_REVOKED',
          note: `${c.code} · ${reason}`,
          actor_id: userId,
        });
      }
    });
    this.audit(c, 'REVOKED');
    return this.get(organizationId, id);
  }

  private audit(c: { id: bigint; code: string; status: string }, to: string) {
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.CERTIFICATE,
      entityId: c.id,
      entityLabel: c.code,
      changes: [{ field: 'status', from: c.status, to }],
    });
  }
}

export const certificateService = new CertificateService();
