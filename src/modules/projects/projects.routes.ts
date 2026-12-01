import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requireAnyPermission, requirePermission, validate } from '@/common/middleware';
import { projectsController } from '@/modules/projects/projects.controller';
import {
  addDocumentSchema,
  createProjectSchema,
  decisionSchema,
  listProjectsQuery,
  projectDocumentParam,
  projectIdParam,
  putLicensesSchema,
  returnSchema,
  scheduleSchema,
  updateProjectSchema,
} from '@/modules/projects/project.schema';

/**
 * Mounted at /api/v1/projects — project registration (ຂັ້ນຕອນທີ 1).
 *   read:    projects.read
 *   write:   projects.manage (ຝ່າຍຕິດຕາມພັນທະ) — create, sections, documents, submit
 *   decide:  projects.review / projects.approve (ຝ່າຍກວດກາ) — the service checks the step
 */
export const projectsRoutes = Router();

const read = [authGuard, requirePermission('projects.read')];
const manage = [authGuard, requirePermission('projects.manage')];
const decide = [authGuard, requireAnyPermission('projects.review', 'projects.approve')];

projectsRoutes.get('/', ...read, validate({ query: listProjectsQuery }), asyncHandler(projectsController.list));
projectsRoutes.post('/', ...manage, validate({ body: createProjectSchema }), asyncHandler(projectsController.create));
projectsRoutes.get('/:id', ...read, validate({ params: projectIdParam }), asyncHandler(projectsController.get));
projectsRoutes.patch(
  '/:id',
  ...manage,
  validate({ params: projectIdParam, body: updateProjectSchema }),
  asyncHandler(projectsController.update),
);
projectsRoutes.delete('/:id', ...manage, validate({ params: projectIdParam }), asyncHandler(projectsController.remove));

projectsRoutes.put(
  '/:id/licenses',
  ...manage,
  validate({ params: projectIdParam, body: putLicensesSchema }),
  asyncHandler(projectsController.putLicenses),
);
projectsRoutes.put(
  '/:id/schedule',
  ...manage,
  validate({ params: projectIdParam, body: scheduleSchema }),
  asyncHandler(projectsController.putSchedule),
);
projectsRoutes.post(
  '/:id/documents',
  ...manage,
  validate({ params: projectIdParam, body: addDocumentSchema }),
  asyncHandler(projectsController.addDocument),
);
projectsRoutes.delete(
  '/:id/documents/:docId',
  ...manage,
  validate({ params: projectDocumentParam }),
  asyncHandler(projectsController.removeDocument),
);

projectsRoutes.post('/:id/submit', ...manage, validate({ params: projectIdParam }), asyncHandler(projectsController.submit));
projectsRoutes.post(
  '/:id/approve',
  ...decide,
  validate({ params: projectIdParam, body: decisionSchema }),
  asyncHandler(projectsController.approve),
);
projectsRoutes.post(
  '/:id/return',
  ...decide,
  validate({ params: projectIdParam, body: returnSchema }),
  asyncHandler(projectsController.returnForFix),
);
