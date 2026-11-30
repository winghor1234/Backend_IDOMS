import { Router } from 'express';
import { authGuard, loadUserOrg, validate } from '@/common/middleware';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { trashController } from './trash.controller';
import { requireTrashPermission } from './trash.middleware';
import { trashListQuery, trashMutationBody } from './trash.schema';

/**
 * Mounted at /api/v1/trash — ONE surface for every soft-deletable resource, which
 * the resource key selects. Four fixed paths rather than a path segment per resource: the
 * portal's `check:api:diff` fingerprints literal URLs, and a `/${resource}` segment would
 * collapse fourteen real endpoints into one unenumerable baseline entry.
 *
 * `/summary` is registered first out of habit rather than necessity — there is no `/:param`
 * route here to shadow it, and there should not be.
 */
export const trashRoutes = Router();

trashRoutes.get(
  '/summary',
  authGuard,
  // The ONLY route here without a `requirePermission`, which is also the only thing that
  // normally resolves the auth context — so it has to be loaded explicitly or `orgOf(req)`
  // reads an undefined context. It is deliberately not resource-gated: the summary reports
  // only on resources the caller can already see, and the service does that filtering.
  loadUserOrg,
  asyncHandler(trashController.summary),
);

trashRoutes.get(
  '/',
  authGuard,
  validate({ query: trashListQuery }),
  requireTrashPermission('view'),
  asyncHandler(trashController.list),
);

/**
 * Restore. The single choke point for every restore surface: the trash table, the bulk bar,
 * and the Undo button in the delete toast all come through here.
 */
trashRoutes.post(
  '/restore',
  authGuard,
  validate({ body: trashMutationBody }),
  requireTrashPermission('restore'),
  asyncHandler(trashController.restore),
);

/**
 * Permanent delete. Gated two ways: the owning module's code and `modules.permanent_delete` —
 * the only irreversible operation in the feature.
 */
trashRoutes.post(
  '/purge',
  authGuard,
  validate({ body: trashMutationBody }),
  requireTrashPermission('permanent'),
  asyncHandler(trashController.purge),
);
