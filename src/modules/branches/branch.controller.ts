import type { Request, Response } from 'express';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { branchService } from '@/modules/branches/branch.service';
import type { BranchCheckQuery, BranchOptionsQuery, ListBranchesQuery } from '@/modules/branches/branch.schema';

export const branchController = {
  /** GET /branches — one status tab, plus the tab counts. */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await branchService.list(orgOf(req), queryOf<ListBranchesQuery>(req)));
  },

  /** GET /branches/options — active branches for a picker. */
  async options(req: Request, res: Response): Promise<void> {
    const { mine } = queryOf<BranchOptionsQuery>(req);
    res.json({ items: await branchService.options(orgOf(req), userOf(req), mine) });
  },

  /** GET /branches/check — is the code taken, and by which branch? */
  async check(req: Request, res: Response): Promise<void> {
    res.json(await branchService.check(orgOf(req), queryOf<BranchCheckQuery>(req)));
  },

  /** GET /branches/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await branchService.get(orgOf(req), idOf(req, 'id')));
  },

  /** POST /branches */
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json(await branchService.create(orgOf(req), userOf(req), req.body));
  },

  /** PATCH /branches/:id — details, active / intake switches, `is_main: true`. */
  async update(req: Request, res: Response): Promise<void> {
    res.json(await branchService.update(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** DELETE /branches/:id — only when nothing refers to it. */
  async remove(req: Request, res: Response): Promise<void> {
    await branchService.remove(orgOf(req), idOf(req, 'id'));
    res.status(204).end();
  },

  /** POST /branches/:id/managers */
  async addManager(req: Request, res: Response): Promise<void> {
    res.json(await branchService.addManager(orgOf(req), userOf(req), idOf(req, 'id'), req.body.user_id));
  },

  /** DELETE /branches/:id/managers/:userId */
  async removeManager(req: Request, res: Response): Promise<void> {
    res.json(await branchService.removeManager(orgOf(req), idOf(req, 'id'), idOf(req, 'userId')));
  },
};
