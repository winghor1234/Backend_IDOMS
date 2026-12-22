import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { scopedById } from '@/modules/branches/branch-scope.middleware';
import { companiesController } from '@/modules/companies/companies.controller';
import { companyIdParam, duplicatesQuery, listCompaniesQuery, primaryContactSchema, updateCompanySchema, } from '@/modules/companies/company.schema';

/** Mounted at /api/v1/companies — ໜ່ວຍທຸລະກິດ. Created through `POST /projects` (registration). */
export const companiesRoutes = Router();
companiesRoutes.use(broadcastWrites('companies'));

const read = [authGuard, requirePermission('projects.read')];
const manage = [authGuard, requirePermission('projects.manage')];

// Branch data scope: a business of another branch is 404 on every `/:id…` route.
companiesRoutes.use('/:id', ...scopedById('company'));

companiesRoutes.get('/', ...read, validate({ query: listCompaniesQuery }), asyncHandler(companiesController.list));
// Literal path BEFORE `/:id`.
companiesRoutes.get(
  '/duplicates',
  ...read,
  validate({ query: duplicatesQuery }),
  asyncHandler(companiesController.duplicates),
);
companiesRoutes.get('/:id', ...read, validate({ params: companyIdParam }), asyncHandler(companiesController.get));
companiesRoutes.patch(
  '/:id',
  ...manage,
  validate({ params: companyIdParam, body: updateCompanySchema }),
  asyncHandler(companiesController.update),
);
companiesRoutes.put(
  '/:id/primary-contact',
  ...manage,
  validate({ params: companyIdParam, body: primaryContactSchema }),
  asyncHandler(companiesController.setPrimaryContact),
);
