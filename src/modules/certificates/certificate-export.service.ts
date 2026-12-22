import type { XlsxExport } from '@/common/utils/xlsx';
import type { DataScope } from '@/common/access/data-scope';
import { isoDate } from '@/common/utils/date-only';
import { type CertificateRepository, certificateRepository } from '@/modules/certificates/certificate.repository';
import { CERTIFICATE_STATUS_LO } from '@/modules/certificates/certificate.rules';
import type { ExportCertificatesQuery } from '@/modules/certificates/certificate.schema';
import { certificateService, toReadyItem } from '@/modules/certificates/certificate.service';

const EXPORT_LIMIT = 5000;
const all = { limit: EXPORT_LIMIT, offset: 0 };

/** "ສົ່ງອອກ" of the shown tab: the ready obligations or the issued / revoked certificates. */
export class CertificateExportService {
  constructor(private readonly repo: CertificateRepository = certificateRepository) {}

  exportXlsx(organizationId: bigint, scope: DataScope, query: ExportCertificatesQuery): Promise<XlsxExport> {
    return query.tab === 'ready' ? this.ready(organizationId, scope, query.q) : this.issued(organizationId, scope, query.q);
  }

  private async ready(organizationId: bigint, scope: DataScope, q?: string): Promise<XlsxExport> {
    const [rows] = await this.repo.ready(organizationId, scope, q, all);
    return {
      filename: `certificates-ready-${isoDate(new Date())}.xlsx`,
      sheets: [
        {
          name: 'ພ້ອມອອກໃບຢັ້ງຢືນ',
          headers: ['ຜູ້ຊຳລະ', 'TIN', 'ພັນທະ', 'ປະເພດ', 'ໃບຮັບເງິນ', 'ວັນປິດ', 'ຍອດທີ່ຊຳລະ (₭)'],
          rows: rows.map(toReadyItem).map((o) => [
            o.company.name,
            o.company.tin,
            o.code,
            o.type,
            o.receipts.map((r) => r.no).join(', '),
            o.closed_at?.slice(0, 10) ?? null,
            BigInt(o.amount),
          ]),
          numFmts: { 6: '#,##0' },
        },
      ],
    };
  }

  private async issued(organizationId: bigint, scope: DataScope, q?: string): Promise<XlsxExport> {
    const list = await certificateService.list(organizationId, scope, { q, sort: 'created_at', order: 'desc', ...all });
    return {
      filename: `certificates-${isoDate(new Date())}.xlsx`,
      sheets: [
        {
          name: 'ໃບຢັ້ງຢືນ',
          headers: [
            'ເລກໃບຢັ້ງຢືນ',
            'ຜູ້ຊຳລະ',
            'TIN',
            'ພັນທະ',
            'ວັນທີອອກ',
            'ຍອດທີ່ຊຳລະ (₭)',
            'ເລກໃບຮັບ',
            'ສະຖານະ',
            'ອອກໂດຍ',
            'ເຫດຜົນທີ່ຖອນ',
            'ລະຫັດກວດສອບ',
          ],
          rows: list.items.map((c) => [
            c.code,
            c.company.name,
            c.company.tin,
            c.obligation ? `${c.obligation.code} · ${c.obligation.type}` : null,
            c.issued_at?.slice(0, 10) ?? null,
            BigInt(c.amount),
            c.receipt_no,
            CERTIFICATE_STATUS_LO[c.status as keyof typeof CERTIFICATE_STATUS_LO] ?? c.status,
            c.issued_by?.name ?? null,
            c.revoked_reason,
            c.verify_code,
          ]),
          numFmts: { 5: '#,##0' },
        },
      ],
    };
  }
}

export const certificateExportService = new CertificateExportService();
