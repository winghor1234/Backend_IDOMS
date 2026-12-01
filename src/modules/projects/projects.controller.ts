import type { Request, Response } from 'express';
import { permissionCodesOf } from '@/access';
import { idOf } from '@/common/http/params';
import { projectService } from '@/modules/projects/project.service';
import type { ListProjectsQuery } from '@/modules/projects/project.schema';

const orgOf = (req: Request): bigint => req.authContext!.organization.id;
const userOf = (req: Request): bigint => req.authContext!.user.id;
const actorOf = async (req: Request) => ({ id: userOf(req), permissions: await permissionCodesOf(req) });

export const projectsController = {
  /** GET /projects */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await projectService.list(orgOf(req), userOf(req), req.query as unknown as ListProjectsQuery));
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

  /** POST /projects/:id/submit */
  async submit(req: Request, res: Response): Promise<void> {
    res.json(await projectService.submit(orgOf(req), userOf(req), idOf(req, 'id')));
  },

  /** POST /projects/:id/approve — the service checks which step the caller may decide. */
  async approve(req: Request, res: Response): Promise<void> {
    res.json(await projectService.decide(orgOf(req), await actorOf(req), idOf(req, 'id'), 'APPROVE', req.body.comment));
  },

  /** POST /projects/:id/return */
  async returnForFix(req: Request, res: Response): Promise<void> {
    res.json(await projectService.decide(orgOf(req), await actorOf(req), idOf(req, 'id'), 'RETURN', req.body.comment));
  },
};
