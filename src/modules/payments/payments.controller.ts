import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { orgOf, userOf, queryOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { sendXlsx } from '@/common/utils/xlsx';
import { financeReportService } from '@/modules/payments/finance-report.service';
import { paymentService } from '@/modules/payments/payment.service';
import type { ExportPaymentsQuery, ListPaymentsQuery } from '@/modules/payments/payment.schema';

export const paymentsController = {
  /** GET /payments — every payment (filters + tab counts); receipts = `status=VERIFIED`. */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await paymentService.list(orgOf(req), await dataScopeOf(req), queryOf<ListPaymentsQuery>(req)));
  },

  /** GET /payments/summary — the finance overview. */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await financeReportService.summary(orgOf(req), await dataScopeOf(req)));
  },

  /** GET /payments/export.xlsx — the list's filters. */
  async exportXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await financeReportService.exportXlsx(orgOf(req), await dataScopeOf(req), queryOf<ExportPaymentsQuery>(req)));
  },

  /** GET /payments/check-reference?ref=&exclude= — is this bank reference used already? */
  async checkReference(req: Request, res: Response): Promise<void> {
    const q = queryOf<{ ref: string; exclude?: bigint }>(req);
    res.json(await paymentService.checkReference(orgOf(req), q.ref, q.exclude));
  },

  /** GET /payments/payable?q= — obligations a payment can be recorded on. */
  async payable(req: Request, res: Response): Promise<void> {
    res.json(await paymentService.payable(orgOf(req), await dataScopeOf(req), queryOf<{ q?: string }>(req).q));
  },

  /** GET /payments/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await paymentService.get(orgOf(req), idOf(req, 'id')));
  },

  /** POST /payments/:id/verify — "ຢືນຢັນເງິນ ແລະອອກໃບຮັບ". */
  async verify(req: Request, res: Response): Promise<void> {
    res.json(await paymentService.verify(orgOf(req), userOf(req), idOf(req, 'id'), req.body?.note));
  },

  /** POST /payments/:id/need-evidence — "ຂໍຫຼັກຖານເພີ່ມ". */
  async needEvidence(req: Request, res: Response): Promise<void> {
    res.json(await paymentService.needEvidence(orgOf(req), userOf(req), idOf(req, 'id'), req.body.reason));
  },

  /** POST /payments/:id/reject — "ປະຕິເສດການຊຳລະ". */
  async reject(req: Request, res: Response): Promise<void> {
    res.json(await paymentService.reject(orgOf(req), userOf(req), idOf(req, 'id'), req.body.reason));
  },

  /** POST /payments/:id/resubmit — a new slip after "ຂໍຫຼັກຖານເພີ່ມ". */
  async resubmit(req: Request, res: Response): Promise<void> {
    res.json(await paymentService.resubmit(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },
};
