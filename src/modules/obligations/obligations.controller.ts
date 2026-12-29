import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { orgOf, userOf, queryOf } from '@/common/http/auth-context';
import { parseDate } from '@/common/utils/date-only';
import { permissionCodesOf } from '@/access';
import { idOf } from '@/common/http/params';
import { obligationService } from '@/modules/obligations/obligation.service';
import { sendXlsx } from '@/common/utils/xlsx';
import { obligationDocumentService } from '@/modules/obligations/obligation-document.service';
import { obligationFollowUpService } from '@/modules/obligations/obligation-follow-up.service';
import type {
  ExportObligationsQuery,
  ListObligationsQuery,
  ObligationFilters,
  DefaultTermsQuery,
} from '@/modules/obligations/obligation.schema';
import { paymentService } from '@/modules/payments/payment.service';

const actorOf = async (req: Request) => ({ id: userOf(req), permissions: await permissionCodesOf(req) });

export const obligationsController = {
  /** GET /obligations */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.list(orgOf(req), await dataScopeOf(req), queryOf<ListObligationsQuery>(req)));
  },

  /** GET /obligations/summary — stage-tab counts and the found total for the list's filters. */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.summary(orgOf(req), await dataScopeOf(req), queryOf<ObligationFilters>(req)));
  },

  /** GET /obligations/export.xlsx */
  async exportXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await obligationService.exportXlsx(orgOf(req), await dataScopeOf(req), queryOf<ExportObligationsQuery>(req)));
  },

  /** POST /obligations/:id/withdraw — take a request under review back to draft (reason required). */
  async withdraw(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.withdraw(orgOf(req), userOf(req), idOf(req, 'id'), req.body.reason));
  },

  /** POST /obligations/:id/documents — attach an uploaded evidence file. */
  async addDocument(req: Request, res: Response): Promise<void> {
    res.status(201).json(await obligationDocumentService.add(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** DELETE /obligations/:id/documents/:docId */
  async removeDocument(req: Request, res: Response): Promise<void> {
    res.json(await obligationDocumentService.remove(orgOf(req), idOf(req, 'id'), idOf(req, 'docId')));
  },

  /** GET /obligations/stats — dashboard figures. */
  async stats(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.stats(orgOf(req), await dataScopeOf(req)));
  },

  /** GET /obligations/types — the active obligation-type catalogue. */
  async types(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.types(orgOf(req)));
  },

  /** GET /obligations/default-terms */
  async defaultTerms(req: Request, res: Response): Promise<void> {
    const q = queryOf<DefaultTermsQuery>(req);
    const asked = q.cycle_mode ? { mode: q.cycle_mode, ...(q.cycle_date ? { date: parseDate(q.cycle_date) } : {}) } : undefined;
    res.json(await obligationService.defaultTerms(orgOf(req), q.project_id, q.obligation_type_id, asked));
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

  /** POST /obligations/:id/reject — close the open request (reason required). */
  async reject(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.decide(orgOf(req), await actorOf(req), idOf(req, 'id'), 'REJECT', req.body.comment));
  },

  /** POST /obligations/:id/collect */
  async collect(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.startCollecting(orgOf(req), userOf(req), idOf(req, 'id'), req.body?.note));
  },

  /** POST /obligations/:id/escalate — ask approval for ທວງຂັ້ນສູງ (reason required). */
  async escalate(req: Request, res: Response): Promise<void> {
    res.json(await obligationService.requestEscalation(orgOf(req), userOf(req), idOf(req, 'id'), req.body.reason));
  },

  /** POST /obligations/:id/follow-ups — "ບັນທຶກການຕິດຕາມ". */
  async followUp(req: Request, res: Response): Promise<void> {
    res.status(201).json(await obligationFollowUpService.record(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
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
