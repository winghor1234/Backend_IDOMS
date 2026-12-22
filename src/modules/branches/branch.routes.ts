import { Router } from 'express';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, loadUserOrg, requirePermission, validate } from '@/common/middleware';
import { branchController } from '@/modules/branches/branch.controller';
import {
  addManagerSchema,
  branchCheckQuery,
  branchOptionsQuery,
  branchIdParam,
  branchManagerParam,
  createBranchSchema,
  listBranchesQuery,
  updateBranchSchema,
} from '@/modules/branches/branch.schema';

/**
 * Mounted at /api/v1/branches — ສາຂາ. Every signed-in member reads the picker; the list, the
 * detail and every change need `branches.manage` (the administrator).
 */
export const branchRoutes = Router();
branchRoutes.use(broadcastWrites('branches'));

const read = [authGuard, loadUserOrg];
const manage = [authGuard, requirePermission('branches.manage')];

// Literal paths BEFORE `/:id`.
branchRoutes.get('/options', ...read, validate({ query: branchOptionsQuery }), asyncHandler(branchController.options));
branchRoutes.get('/check', ...manage, validate({ query: branchCheckQuery }), asyncHandler(branchController.check));
branchRoutes.get('/', ...manage, validate({ query: listBranchesQuery }), asyncHandler(branchController.list));
branchRoutes.post('/', ...manage, validate({ body: createBranchSchema }), asyncHandler(branchController.create));
branchRoutes.get('/:id', ...manage, validate({ params: branchIdParam }), asyncHandler(branchController.get));
branchRoutes.patch('/:id', ...manage, validate({ params: branchIdParam, body: updateBranchSchema }), asyncHandler(branchController.update));
branchRoutes.delete('/:id', ...manage, validate({ params: branchIdParam }), asyncHandler(branchController.remove));
branchRoutes.post('/:id/managers', ...manage, validate({ params: branchIdParam, body: addManagerSchema }), asyncHandler(branchController.addManager));
branchRoutes.delete('/:id/managers/:userId', ...manage, validate({ params: branchManagerParam }), asyncHandler(branchController.removeManager));
