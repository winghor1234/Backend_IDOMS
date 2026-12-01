import type { Request, Response } from 'express';
import { permissionCodesOf } from '@/access';
import { idOf } from '@/common/http/params';
import { obligationService } from '@/modules/obligations/obligation.service';
import type { ListObligationsQuery } from '@/modules/obligations/obligation.schema';
import { paymentService } from '@/modules/payments/payment.service';

const orgOf = (req: Request): bigint => req.authContext!.organization.id;
const userOf = (req: Request): bigint => req.authContext!.user.id;
const actorOf = async (req: Request) => ({ id: userOf(req), permissions: await permissionCodesOf(req) });

export const obligationsController = {
  /** GET /obligations */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.list(orgOf(req), req.query as unknown as ListObligationsQuery));
  },

  /** GET /obligations/stats — dashboard figures. */
  async stats(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.stats(orgOf(req)));
  },

  /** GET /obligations/types — the active obligation-type catalogue. */
  async types(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.types(orgOf(req)));
  },

  /** GET /obligations/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.get(orgOf(req), idOf(req, 'id')));
  },

  /** POST /obligations — "ສ້າງພັນທະ" for an approved project. */
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json(await obligationService.create(orgOf(req), userOf(req), req.body));
  },

  /** PATCH /obligations/:id */
  async update(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.update(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** POST /obligations/:id/submit */
  async submit(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.submit(orgOf(req), userOf(req), idOf(req, 'id'), req.body?.note));
  },

  /** POST /obligations/:id/approve */
  async approve(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.decide(orgOf(req), await actorOf(req), idOf(req, 'id'), 'APPROVE', req.body.comment));
  },

  /** POST /obligations/:id/return */
  async returnForFix(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.decide(orgOf(req), await actorOf(req), idOf(req, 'id'), 'RETURN', req.body.comment));
  },

  /** POST /obligations/:id/collect */
  async collect(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.startCollecting(orgOf(req), userOf(req), idOf(req, 'id'), req.body?.note));
  },

  /** POST /obligations/:id/escalate — ask approval for ທວງຂັ້ນສູງ. */
  async escalate(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.requestEscalation(orgOf(req), userOf(req), idOf(req, 'id'), req.body?.note));
  },

  /** POST /obligations/:id/payment — "ບັນທຶກການຊຳລະ" (→ VERIFYING); answers with the obligation. */
  async recordPayment(req: Request, res: Response): Promise<void> {
    const id = idOf(req, 'id');
    await paymentService.record(orgOf(req), userOf(req), id, req.body);
    res.json(await obligationService.get(orgOf(req), id));
  },

  /** POST /obligations/:id/objections — "ບັນທຶກຄຳຄັດຄ້ານ / ຂໍຜ່ອນຜັນ". */
  async fileObjection(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.fileObjection(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** POST /obligations/:id/cancel */
  async cancel(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.cancel(orgOf(req), userOf(req), idOf(req, 'id'), req.body.reason));
  },
};
