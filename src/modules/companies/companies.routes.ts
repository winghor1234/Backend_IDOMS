import { Router, type Request, type Response } from 'express';
import { idOf } from '@/common/http/params';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { companyService } from '@/modules/companies/company.service';
import {
  companyIdParam,
  duplicatesQuery,
  listCompaniesQuery,
  primaryContactSchema,
  updateCompanySchema,
  type DuplicatesQuery,
  type ListCompaniesQuery,
} from '@/modules/companies/company.schema';

const orgOf = (req: Request): bigint => req.authContext!.organization.id;
const userOf = (req: Request): bigint => req.authContext!.user.id;

/** Mounted at /api/v1/companies — ໜ່ວຍທຸລະກິດ. Created through `POST /projects` (registration). */
export const companiesRoutes = Router();

companiesRoutes.get(
  '/',
  authGuard,
  requirePermission('projects.read'),
  validate({ query: listCompaniesQuery }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await companyService.list(orgOf(req), req.query as unknown as ListCompaniesQuery));
  }),
);

// Literal path BEFORE `/:id`.
companiesRoutes.get(
  '/duplicates',
  authGuard,
  requirePermission('projects.read'),
  validate({ query: duplicatesQuery }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ items: await companyService.findDuplicates(orgOf(req), req.query as unknown as DuplicatesQuery) });
  }),
);

companiesRoutes.get(
  '/:id',
  authGuard,
  requirePermission('projects.read'),
  validate({ params: companyIdParam }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await companyService.get(orgOf(req), idOf(req, 'id')));
  }),
);

companiesRoutes.patch(
  '/:id',
  authGuard,
  requirePermission('projects.manage'),
  validate({ params: companyIdParam, body: updateCompanySchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await companyService.update(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  }),
);

companiesRoutes.put(
  '/:id/primary-contact',
  authGuard,
  requirePermission('projects.manage'),
  validate({ params: companyIdParam, body: primaryContactSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await companyService.setPrimaryContact(orgOf(req), idOf(req, 'id'), req.body));
  }),
);
