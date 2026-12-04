import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { companiesController } from '@/modules/companies/companies.controller';
import { companyIdParam, duplicatesQuery, listCompaniesQuery, primaryContactSchema, updateCompanySchema, } from '@/modules/companies/company.schema';

/** Mounted at /api/v1/companies — ໜ່ວຍທຸລະກິດ. Created through `POST /projects` (registration). */
export const companiesRoutes = Router();
companiesRoutes.use(broadcastWrites('companies'));

const read = [authGuard, requirePermission('projects.read')];
const manage = [authGuard, requirePermission('projects.manage')];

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
