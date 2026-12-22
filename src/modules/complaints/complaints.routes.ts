import { Router } from 'express';
import { inBranch, scopedById } from '@/modules/branches/branch-scope.middleware';
import { authGuard, requireAnyPermission, requirePermission, validate } from '@/common/middleware';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { reasonSchema } from '@/modules/obligations/obligation.schema';
import {
  assignSchema,
  closeSchema,
  complaintIdParam,
  complaintSchema,
  entrySchema,
  exportComplaintsQuery,
  fileSchema,
  linkSchema,
  listComplaintsQuery,
  optionsQuery,
  reportQuery,
  resolveSchema,
} from '@/modules/complaints/complaint.schema';
import { complaintsController as c } from '@/modules/complaints/complaints.controller';

/**
 * Mounted at /api/v1/complaints — ຄຳຮ້ອງທຸກ. Read = `complaints.read`; record / edit / receive /
 * review / link / close = `complaints.manage`; assign / reject = `complaints.assign`; start /
 * entries / resolve = `complaints.work` (the assigned officer — checked in the service).
 */
export const complaintsRoutes = Router();
complaintsRoutes.use(broadcastWrites('complaints'));
// Branch data scope: a complaint of another branch is 404 on every `/:id…` route.
complaintsRoutes.use('/:id', ...scopedById('complaint'));

const read = [authGuard, requirePermission('complaints.read')];
const manage = [authGuard, requirePermission('complaints.manage')];
const assign = [authGuard, requirePermission('complaints.assign')];
const work = [authGuard, requirePermission('complaints.work')];
const workOrManage = [authGuard, requireAnyPermission('complaints.work', 'complaints.manage')];
const one = validate({ params: complaintIdParam });
const body = (schema: Parameters<typeof validate>[0]['body']) => validate({ params: complaintIdParam, body: schema });
/** A business named in the body must be in the branch scope too. */
const business = inBranch('project', (req) => req.body.project_id);

// Literal paths BEFORE `/:id`.
complaintsRoutes.get('/', ...read, validate({ query: listComplaintsQuery }), asyncHandler(c.list));
complaintsRoutes.get('/export.xlsx', ...read, validate({ query: exportComplaintsQuery }), asyncHandler(c.exportXlsx));
complaintsRoutes.get('/summary', ...read, asyncHandler(c.summary));
complaintsRoutes.get('/report', ...read, validate({ query: reportQuery }), asyncHandler(c.report));
complaintsRoutes.get('/report.xlsx', ...read, validate({ query: reportQuery }), asyncHandler(c.reportXlsx));
complaintsRoutes.get('/options', ...read, validate({ query: optionsQuery }), asyncHandler(c.options));
complaintsRoutes.post('/assign', ...assign, validate({ body: assignSchema }), asyncHandler(c.assign));

complaintsRoutes.post('/', ...manage, validate({ body: complaintSchema }), business, asyncHandler(c.create));
complaintsRoutes.get('/:id', ...read, one, asyncHandler(c.get));
complaintsRoutes.put('/:id', ...manage, body(complaintSchema), business, asyncHandler(c.update));
complaintsRoutes.post('/:id/receive', ...manage, one, asyncHandler(c.receive));
complaintsRoutes.post('/:id/review', ...manage, one, asyncHandler(c.review));
complaintsRoutes.post('/:id/start', ...work, one, asyncHandler(c.start));
complaintsRoutes.post('/:id/entries', ...work, body(entrySchema), asyncHandler(c.addEntry));
complaintsRoutes.post('/:id/resolve', ...work, body(resolveSchema), asyncHandler(c.resolve));
complaintsRoutes.post('/:id/reject', ...assign, body(reasonSchema), asyncHandler(c.reject));
complaintsRoutes.post('/:id/close', ...manage, body(closeSchema), asyncHandler(c.close));
complaintsRoutes.put('/:id/business', ...manage, body(linkSchema), business, asyncHandler(c.link));
complaintsRoutes.post('/:id/files', ...workOrManage, body(fileSchema), asyncHandler(c.addFile));
