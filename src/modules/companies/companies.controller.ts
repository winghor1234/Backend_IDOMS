import type { Request, Response } from 'express';
import { idOf } from '@/common/http/params';
import { companyService } from '@/modules/companies/company.service';
import type { DuplicatesQuery, ListCompaniesQuery } from '@/modules/companies/company.schema';

const orgOf = (req: Request): bigint => req.authContext!.organization.id;
const userOf = (req: Request): bigint => req.authContext!.user.id;

export const companiesController = {
  /** GET /companies */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await companyService.list(orgOf(req), req.query as unknown as ListCompaniesQuery));
  },

  /** GET /companies/duplicates — TIN / name look-alikes, for the registration form. */
  async duplicates(req: Request, res: Response): Promise<void> {
    res.json({ items: await companyService.findDuplicates(orgOf(req), req.query as unknown as DuplicatesQuery) });
  },

  /** GET /companies/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await companyService.get(orgOf(req), idOf(req, 'id')));
  },

  /** PATCH /companies/:id */
  async update(req: Request, res: Response): Promise<void> {
    res.json(await companyService.update(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** PUT /companies/:id/primary-contact */
  async setPrimaryContact(req: Request, res: Response): Promise<void> {
    res.json(await companyService.setPrimaryContact(orgOf(req), idOf(req, 'id'), req.body));
  },
};
