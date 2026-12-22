import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { periodService } from '@/modules/periods/period.service';
import type { CalendarQuery, ListPeriodsQuery } from '@/modules/periods/period.schema';

export const periodsController = {
  /** GET /periods */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await periodService.list(orgOf(req), await dataScopeOf(req), queryOf<ListPeriodsQuery>(req)));
  },

  /** GET /periods/calendar — the annual and monthly calendars. */
  async calendar(req: Request, res: Response): Promise<void> {
    res.json(await periodService.calendar(orgOf(req), await dataScopeOf(req), queryOf<CalendarQuery>(req)));
  },

  /** GET /periods/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await periodService.get(orgOf(req), await dataScopeOf(req), idOf(req, 'id')));
  },

  /** POST /periods/:id/close — "ປິດງວດ". */
  async close(req: Request, res: Response): Promise<void> {
    res.json(await periodService.close(orgOf(req), userOf(req), await dataScopeOf(req), idOf(req, 'id')));
  },

  /** POST /periods/plans */
  async createPlan(req: Request, res: Response): Promise<void> {
    res.status(201).json(await periodService.createPlan(orgOf(req), userOf(req), req.body));
  },

  /** PATCH /periods/plans/:id */
  async updatePlan(req: Request, res: Response): Promise<void> {
    res.json(await periodService.updatePlan(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },
};
