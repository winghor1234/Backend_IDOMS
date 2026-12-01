import type { Request, Response } from 'express';
import { idOf } from '@/common/http/params';
import { paymentService } from '@/modules/payments/payment.service';
import type { ListPaymentsQuery } from '@/modules/payments/payment.schema';

const orgOf = (req: Request): bigint => req.authContext!.organization.id;
const userOf = (req: Request): bigint => req.authContext!.user.id;

export const paymentsController = {
  /** GET /payments — the verify queue (`status=PENDING_VERIFY`) and the receipts (`VERIFIED`). */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await paymentService.list(orgOf(req), req.query as unknown as ListPaymentsQuery));
  },

  /** GET /payments/summary — the finance KPIs. */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await paymentService.summary(orgOf(req)));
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
};
