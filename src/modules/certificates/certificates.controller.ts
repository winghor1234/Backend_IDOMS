import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { orgOf, userOf, queryOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { sendXlsx } from '@/common/utils/xlsx';
import { certificateExportService } from '@/modules/certificates/certificate-export.service';
import { certificateService } from '@/modules/certificates/certificate.service';
import type {
  ExportCertificatesQuery,
  ListCertificatesQuery,
  ReadyQuery,
} from '@/modules/certificates/certificate.schema';

export const certificatesController = {
  /** GET /certificates — issued and revoked certificates. */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.list(orgOf(req), await dataScopeOf(req), queryOf<ListCertificatesQuery>(req)));
  },

  /** GET /certificates/ready — closed obligations still without a valid certificate. */
  async ready(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.ready(orgOf(req), await dataScopeOf(req), queryOf<ReadyQuery>(req)));
  },

  /** GET /certificates/summary — the tab counts. */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.summary(orgOf(req), await dataScopeOf(req)));
  },

  /** GET /certificates/export.xlsx?tab=ready|issued&q= */
  async exportXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await certificateExportService.exportXlsx(orgOf(req), await dataScopeOf(req), queryOf<ExportCertificatesQuery>(req)));
  },

  /** GET /certificates/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.get(orgOf(req), idOf(req, 'id')));
  },

  /** POST /certificates — "ອອກໃບຢັ້ງຢືນ" { obligation_id }. */
  async issue(req: Request, res: Response): Promise<void> {
    res.status(201).json(await certificateService.issue(orgOf(req), userOf(req), BigInt(req.body.obligation_id)));
  },

  /** POST /certificates/:id/revoke — "ຖອນໃບຢັ້ງຢືນ" { reason }. */
  async revoke(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.revoke(orgOf(req), userOf(req), idOf(req, 'id'), req.body.reason));
  },

  /** GET /public/certificates/:key — no auth; by QR token or printed code. */
  async verify(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.verify(String(req.params.key)));
  },
};
