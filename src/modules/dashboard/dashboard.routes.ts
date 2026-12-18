import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, loadUserOrg } from '@/common/middleware';
import { dashboardController } from '@/modules/dashboard/dashboard.controller';

/**
 * Mounted at /api/v1/dashboard — the home page. Any signed-in member: each section and each
 * kind of task is filled only when the member's permissions allow it.
 */
export const dashboardRoutes = Router();

const member = [authGuard, loadUserOrg];

dashboardRoutes.get('/', ...member, asyncHandler(dashboardController.summary));
dashboardRoutes.get('/tasks', ...member, asyncHandler(dashboardController.tasks));
