import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { projectsController } from '@/modules/projects/projects.controller';
import { addDocumentSchema, createProjectSchema, listProjectsQuery, projectDocumentParam, projectIdParam, putLicensesSchema, scheduleSchema, updateProjectSchema, } from '@/modules/projects/project.schema';

/**
 * Mounted at /api/v1/projects — project registration (ຂັ້ນຕອນທີ 1).
 *   read:    projects.read
 *   write:   projects.manage (ຝ່າຍຕິດຕາມພັນທະ) — create, sections, documents, submit (→ ACTIVE)
 */
export const projectsRoutes = Router();
projectsRoutes.use(broadcastWrites('projects'));

const read = [authGuard, requirePermission('projects.read')];
const manage = [authGuard, requirePermission('projects.manage')];

projectsRoutes.get('/', ...read, validate({ query: listProjectsQuery }), asyncHandler(projectsController.list));
projectsRoutes.post('/', ...manage, validate({ body: createProjectSchema }), asyncHandler(projectsController.create));
projectsRoutes.get('/:id', ...read, validate({ params: projectIdParam }), asyncHandler(projectsController.get));
projectsRoutes.patch('/:id', ...manage, validate({ params: projectIdParam, body: updateProjectSchema }), asyncHandler(projectsController.update));
projectsRoutes.delete('/:id', ...manage, validate({ params: projectIdParam }), asyncHandler(projectsController.remove));
projectsRoutes.put('/:id/licenses', ...manage, validate({ params: projectIdParam, body: putLicensesSchema }), asyncHandler(projectsController.putLicenses));
projectsRoutes.put('/:id/schedule', ...manage, validate({ params: projectIdParam, body: scheduleSchema }), asyncHandler(projectsController.putSchedule));
projectsRoutes.post('/:id/documents', ...manage, validate({ params: projectIdParam, body: addDocumentSchema }), asyncHandler(projectsController.addDocument),);
projectsRoutes.delete('/:id/documents/:docId', ...manage, validate({ params: projectDocumentParam }), asyncHandler(projectsController.removeDocument));
projectsRoutes.post('/:id/submit', ...manage, validate({ params: projectIdParam }), asyncHandler(projectsController.submit));
