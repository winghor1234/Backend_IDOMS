import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requireAnyPermission, requirePermission, validate } from '@/common/middleware';
import { inBranch, scopedById } from '@/modules/branches/branch-scope.middleware';
import { projectsController } from '@/modules/projects/projects.controller';
import { addDocumentSchema, createProjectSchema, decisionSchema, exportProjectsQuery, listProjectsQuery, projectDocumentParam, projectIdParam, putLicensesSchema, reasonSchema, scheduleSchema, suspendSchema, updateProjectSchema,} from '@/modules/projects/project.schema';

/**
 * Mounted at /api/v1/projects — project registration (ຂັ້ນຕອນທີ 1).
 *   read:    projects.read
 *   write:   projects.manage (ຝ່າຍຕິດຕາມພັນທະ) — create, sections, documents, submit for approval,
 *            switch off / on (SUSPENDED ↔ ACTIVE)
 *   decide:  the registration approval — obligations.review / obligations.approve (built-in chain),
 *            or anyone assigned to a workflow stage (approvals.read); the approval service checks
 */
export const projectsRoutes = Router();
projectsRoutes.use(broadcastWrites('projects'));

const read = [authGuard, requirePermission('projects.read')];
const manage = [authGuard, requirePermission('projects.manage')];
const decide = [authGuard, requireAnyPermission('obligations.review', 'obligations.approve', 'approvals.read')];

// Branch data scope: a project of another branch is 404 on every `/:id…` route.
projectsRoutes.use('/:id', ...scopedById('project'));

projectsRoutes.get('/', ...read, validate({ query: listProjectsQuery }), asyncHandler(projectsController.list));
projectsRoutes.get('/summary', ...read, asyncHandler(projectsController.summary));
projectsRoutes.get('/export.xlsx', ...read, validate({ query: exportProjectsQuery }), asyncHandler(projectsController.exportXlsx));
projectsRoutes.post(
  '/',
  ...manage,
  validate({ body: createProjectSchema }),
  inBranch('company', (req) => req.body.company_id),
  asyncHandler(projectsController.create),
);
projectsRoutes.get('/:id', ...read, validate({ params: projectIdParam }), asyncHandler(projectsController.get));
projectsRoutes.patch('/:id', ...manage, validate({ params: projectIdParam, body: updateProjectSchema }), asyncHandler(projectsController.update));
projectsRoutes.delete('/:id', ...manage, validate({ params: projectIdParam }), asyncHandler(projectsController.remove));
projectsRoutes.put('/:id/licenses', ...manage, validate({ params: projectIdParam, body: putLicensesSchema }), asyncHandler(projectsController.putLicenses));
projectsRoutes.put('/:id/schedule', ...manage, validate({ params: projectIdParam, body: scheduleSchema }), asyncHandler(projectsController.putSchedule));
projectsRoutes.post('/:id/documents', ...manage, validate({ params: projectIdParam, body: addDocumentSchema }), asyncHandler(projectsController.addDocument),);
projectsRoutes.delete('/:id/documents/:docId', ...manage, validate({ params: projectDocumentParam }), asyncHandler(projectsController.removeDocument));
projectsRoutes.post('/:id/submit', ...manage, validate({ params: projectIdParam }), asyncHandler(projectsController.submit));
projectsRoutes.post('/:id/approve', ...decide, validate({ params: projectIdParam, body: decisionSchema }), asyncHandler(projectsController.approve));
projectsRoutes.post('/:id/return', ...decide, validate({ params: projectIdParam, body: reasonSchema }), asyncHandler(projectsController.returnForFix));
projectsRoutes.post('/:id/reject', ...decide, validate({ params: projectIdParam, body: reasonSchema }), asyncHandler(projectsController.reject));
projectsRoutes.get('/:id/history', ...read, validate({ params: projectIdParam }), asyncHandler(projectsController.history));
projectsRoutes.post('/:id/suspend', ...manage, validate({ params: projectIdParam, body: suspendSchema }), asyncHandler(projectsController.suspend));
projectsRoutes.post('/:id/reactivate', ...manage, validate({ params: projectIdParam }), asyncHandler(projectsController.reactivate));
