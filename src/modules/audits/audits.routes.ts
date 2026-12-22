import { Router } from 'express';
import { inBranch, scopedById } from '@/modules/branches/branch-scope.middleware';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { reasonSchema } from '@/modules/obligations/obligation.schema';
import {
  activeSchema,
  auditIdParam,
  auditSchema,
  criterionParam,
  criterionSchema,
  evidenceSchema,
  exportAuditsQuery,
  findingParam,
  historyQuery,
  listAuditsQuery,
  marksSchema,
  optionsQuery,
  settingsSchema,
  yearQuery,
} from '@/modules/audits/audit.schema';
import { auditsController as c } from '@/modules/audits/audits.controller';

/**
 * Mounted at /api/v1/audits — ກວດສອບ ແລະການປະຕິບັດຕາມ. Read = `audits.read` (every staff role);
 * open / assess / evidence / findings = `audits.manage` (inspection, head, admin); the criteria
 * library and thresholds = `audits.criteria` (admin).
 */
export const auditsRoutes = Router();
auditsRoutes.use(broadcastWrites('audits'));
// Branch data scope: an audit of another branch is 404 on every `/:id…` route (`/criteria/:id` passes).
auditsRoutes.use('/:id', ...scopedById('audit'));

const read = [authGuard, requirePermission('audits.read')];
const manage = [authGuard, requirePermission('audits.manage')];
const criteria = [authGuard, requirePermission('audits.criteria')];
const one = validate({ params: auditIdParam });

// Literal paths BEFORE `/:id`.
auditsRoutes.get('/', ...read, validate({ query: listAuditsQuery }), asyncHandler(c.list));
auditsRoutes.get('/export.xlsx', ...read, validate({ query: exportAuditsQuery }), asyncHandler(c.exportXlsx));
auditsRoutes.get('/summary', ...read, validate({ query: yearQuery }), asyncHandler(c.summary));
auditsRoutes.get('/history', ...read, validate({ query: historyQuery }), asyncHandler(c.history));
auditsRoutes.get('/history.xlsx', ...read, validate({ query: historyQuery }), asyncHandler(c.historyXlsx));
auditsRoutes.get('/options', ...read, validate({ query: optionsQuery }), asyncHandler(c.options));
auditsRoutes.get('/criteria', ...read, asyncHandler(c.criteria));
auditsRoutes.post('/criteria', ...criteria, validate({ body: criterionSchema }), asyncHandler(c.createCriterion));
auditsRoutes.put('/criteria/:id', ...criteria, validate({ params: criterionParam, body: criterionSchema }), asyncHandler(c.updateCriterion));
auditsRoutes.post('/criteria/:id/active', ...criteria, validate({ params: criterionParam, body: activeSchema }), asyncHandler(c.setCriterionActive));
auditsRoutes.put('/settings', ...criteria, validate({ body: settingsSchema }), asyncHandler(c.saveSettings));

auditsRoutes.post(
  '/',
  ...manage,
  validate({ body: auditSchema }),
  inBranch('project', (req) => req.body.project_id),
  asyncHandler(c.create),
);
auditsRoutes.get('/:id', ...read, one, asyncHandler(c.get));
auditsRoutes.put('/:id', ...manage, validate({ params: auditIdParam, body: auditSchema }), asyncHandler(c.update));
auditsRoutes.put('/:id/marks', ...manage, validate({ params: auditIdParam, body: marksSchema }), asyncHandler(c.saveMarks));
auditsRoutes.post('/:id/submit', ...manage, validate({ params: auditIdParam, body: marksSchema }), asyncHandler(c.submit));
auditsRoutes.post('/:id/reopen', ...manage, validate({ params: auditIdParam, body: reasonSchema }), asyncHandler(c.reopen));
auditsRoutes.post('/:id/evidence', ...manage, validate({ params: auditIdParam, body: evidenceSchema }), asyncHandler(c.addEvidence));
auditsRoutes.post('/:id/findings/:findingId/resolve', ...manage, validate({ params: findingParam }), asyncHandler(c.resolveFinding));
