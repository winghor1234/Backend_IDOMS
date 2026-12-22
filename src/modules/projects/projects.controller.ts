import type { Request, Response } from 'express';
import { permissionCodesOf } from '@/access';
import { orgOf, userOf, queryOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { sendXlsx } from '@/common/utils/xlsx';
import type { Decision } from '@/modules/approvals/approval.service';
import { projectService } from '@/modules/projects/project.service';
import type { ExportProjectsQuery, ListProjectsQuery } from '@/modules/projects/project.schema';

const actorOf = async (req: Request) => ({ id: userOf(req), permissions: await permissionCodesOf(req) });

function decideAs(decision: Decision) {
  return async (req: Request, res: Response): Promise<void> => {
    res.json(await projectService.decide(orgOf(req), await actorOf(req), idOf(req, 'id'), decision, req.body.comment));
  };
}

export const projectsController = {
  /** GET /projects */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await projectService.list(orgOf(req), userOf(req), queryOf<ListProjectsQuery>(req)));
  },

  /** GET /projects/summary — the list's tab counts. */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await projectService.summary(orgOf(req), userOf(req)));
  },

  /** GET /projects/export.xlsx — the filtered list (or `ids`) as Excel. */
  async exportXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await projectService.exportXlsx(orgOf(req), userOf(req), queryOf<ExportProjectsQuery>(req)));
  },

  /** GET /projects/:id/history */
  async history(req: Request, res: Response): Promise<void> {
    res.json(await projectService.history(orgOf(req), idOf(req, 'id')));
  },

  /** POST /projects/:id/suspend — "ປິດໃຊ້ງານ" with a reason. */
  async suspend(req: Request, res: Response): Promise<void> {
    res.json(await projectService.suspend(orgOf(req), userOf(req), idOf(req, 'id'), req.body.reason));
  },

  /** POST /projects/:id/reactivate */
  async reactivate(req: Request, res: Response): Promise<void> {
    res.json(await projectService.reactivate(orgOf(req), userOf(req), idOf(req, 'id')));
  },

  /** POST /projects — register a project (with an existing or a new company). */
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json(await projectService.create(orgOf(req), userOf(req), req.body));
  },

  /** GET /projects/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await projectService.get(orgOf(req), idOf(req, 'id')));
  },

  /** PATCH /projects/:id */
  async update(req: Request, res: Response): Promise<void> {
    res.json(await projectService.update(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** DELETE /projects/:id — drafts only. */
  async remove(req: Request, res: Response): Promise<void> {
    await projectService.remove(orgOf(req), userOf(req), idOf(req, 'id'));
    res.status(204).send();
  },

  /** PUT /projects/:id/licenses */
  async putLicenses(req: Request, res: Response): Promise<void> {
    res.json(await projectService.putLicenses(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** PUT /projects/:id/schedule — sections 5 + 7. */
  async putSchedule(req: Request, res: Response): Promise<void> {
    res.json(await projectService.putSchedule(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** POST /projects/:id/documents */
  async addDocument(req: Request, res: Response): Promise<void> {
    res.status(201).json(await projectService.addDocument(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** DELETE /projects/:id/documents/:docId */
  async removeDocument(req: Request, res: Response): Promise<void> {
    res.json(await projectService.removeDocument(orgOf(req), idOf(req, 'id'), idOf(req, 'docId')));
  },

  /** POST /projects/:id/submit — "ສົ່ງຂໍອະນຸມັດ" */
  async submit(req: Request, res: Response): Promise<void> {
    res.json(await projectService.submit(orgOf(req), userOf(req), idOf(req, 'id')));
  },

  /** POST /projects/:id/approve | return | reject — the open registration step (return / reject need a reason). */
  approve: decideAs('APPROVE'),
  returnForFix: decideAs('RETURN'),
  reject: decideAs('REJECT'),
};
