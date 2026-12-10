import { Router } from 'express';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { workflowController } from '@/modules/approval-workflows/workflow.controller';
import { saveDraftSchema, workflowTypeParam } from '@/modules/approval-workflows/workflow.schema';

/**
 * Mounted at /api/v1/approval-workflows — ຂັ້ນຕອນອະນຸມັດ. Everyone with the approval queue
 * reads the workflows; editing and publishing need `approvals.workflow.manage` (administrator).
 */
export const workflowRoutes = Router();
workflowRoutes.use(broadcastWrites('approval-workflows'));

const read = [authGuard, requirePermission('approvals.read')];
const manage = [authGuard, requirePermission('approvals.workflow.manage')];
const byType = validate({ params: workflowTypeParam });

// Literal path BEFORE `/:type`.
workflowRoutes.get('/options', ...manage, asyncHandler(workflowController.options));
workflowRoutes.get('/:type', ...read, byType, asyncHandler(workflowController.overview));
workflowRoutes.put( '/:type/draft',  ...manage,  validate({ params: workflowTypeParam, body: saveDraftSchema }),  asyncHandler(workflowController.saveDraft),);
workflowRoutes.delete('/:type/draft', ...manage, byType, asyncHandler(workflowController.discardDraft));
workflowRoutes.post('/:type/publish', ...manage, byType, asyncHandler(workflowController.publish));
