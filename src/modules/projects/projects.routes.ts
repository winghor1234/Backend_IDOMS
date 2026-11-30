import { Router, type Request, type Response } from 'express';
import { permissionCodesOf } from '@/access';
import { idOf } from '@/common/http/params';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requireAnyPermission, requirePermission, validate } from '@/common/middleware';
import { projectService } from '@/modules/projects/project.service';
import {
  addDocumentSchema,
  createProjectSchema,
  decisionSchema,
  listProjectsQuery,
  projectDocumentParam,
  projectIdParam,
  putLicensesSchema,
  returnSchema,
  updateProjectSchema,
  type ListProjectsQuery,
} from '@/modules/projects/project.schema';

const orgOf = (req: Request): bigint => req.authContext!.organization.id;
const userOf = (req: Request): bigint => req.authContext!.user.id;
const actorOf = async (req: Request) => ({ id: userOf(req), permissions: await permissionCodesOf(req) });

/**
 * Mounted at /api/v1/projects — project registration (ຂັ້ນຕອນທີ 1).
 *   read:    projects.read
 *   write:   projects.manage (ຝ່າຍຕິດຕາມພັນທະ) — create, sections, documents, submit
 *   decide:  projects.review / projects.approve (ຝ່າຍກວດກາ) — the service checks the step
 */
export const projectsRoutes = Router();

const read = [authGuard, requirePermission('projects.read')];
const manage = [authGuard, requirePermission('projects.manage')];

projectsRoutes.get(
  '/',
  ...read,
  validate({ query: listProjectsQuery }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await projectService.list(orgOf(req), userOf(req), req.query as unknown as ListProjectsQuery));
  }),
);

projectsRoutes.post(
  '/',
  ...manage,
  validate({ body: createProjectSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json(await projectService.create(orgOf(req), userOf(req), req.body));
  }),
);

projectsRoutes.get(
  '/:id',
  ...read,
  validate({ params: projectIdParam }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await projectService.get(orgOf(req), idOf(req, 'id')));
  }),
);

projectsRoutes.patch(
  '/:id',
  ...manage,
  validate({ params: projectIdParam, body: updateProjectSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await projectService.update(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  }),
);

projectsRoutes.delete(
  '/:id',
  ...manage,
  validate({ params: projectIdParam }),
  asyncHandler(async (req: Request, res: Response) => {
    await projectService.remove(orgOf(req), userOf(req), idOf(req, 'id'));
    res.status(204).send();
  }),
);

projectsRoutes.put(
  '/:id/licenses',
  ...manage,
  validate({ params: projectIdParam, body: putLicensesSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await projectService.putLicenses(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  }),
);

projectsRoutes.post(
  '/:id/documents',
  ...manage,
  validate({ params: projectIdParam, body: addDocumentSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json(await projectService.addDocument(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  }),
);

projectsRoutes.delete(
  '/:id/documents/:docId',
  ...manage,
  validate({ params: projectDocumentParam }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await projectService.removeDocument(orgOf(req), idOf(req, 'id'), idOf(req, 'docId')));
  }),
);

projectsRoutes.post(
  '/:id/submit',
  ...manage,
  validate({ params: projectIdParam }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await projectService.submit(orgOf(req), userOf(req), idOf(req, 'id')));
  }),
);

projectsRoutes.post(
  '/:id/approve',
  authGuard,
  requireAnyPermission('projects.review', 'projects.approve'),
  validate({ params: projectIdParam, body: decisionSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await projectService.decide(orgOf(req), await actorOf(req), idOf(req, 'id'), 'APPROVE', req.body.comment));
  }),
);

projectsRoutes.post(
  '/:id/return',
  authGuard,
  requireAnyPermission('projects.review', 'projects.approve'),
  validate({ params: projectIdParam, body: returnSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await projectService.decide(orgOf(req), await actorOf(req), idOf(req, 'id'), 'RETURN', req.body.comment));
  }),
);
