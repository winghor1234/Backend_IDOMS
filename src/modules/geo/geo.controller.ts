import type { Request, Response } from 'express';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { geoService } from '@/modules/geo/geo.service';
import type { GeoCheckQuery, GeoNextCodeQuery, GeoOptionsQuery, ListGeoQuery } from '@/modules/geo/geo.schema';

export const geoController = {
  /** GET /geo/areas */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await geoService.list(orgOf(req), queryOf<ListGeoQuery>(req)));
  },

  /** GET /geo/areas/summary — the level tiles. */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await geoService.summary(orgOf(req)));
  },

  /** GET /geo/options — active areas for a picker. */
  async options(req: Request, res: Response): Promise<void> {
    res.json({ items: await geoService.options(orgOf(req), queryOf<GeoOptionsQuery>(req)) });
  },

  /** GET /geo/areas/check — code / name already taken? */
  async check(req: Request, res: Response): Promise<void> {
    res.json(await geoService.check(orgOf(req), queryOf<GeoCheckQuery>(req)));
  },

  /** GET /geo/areas/next-code — the code a new area would get. */
  async nextCode(req: Request, res: Response): Promise<void> {
    const q = queryOf<GeoNextCodeQuery>(req);
    res.json({ code: await geoService.nextCode(orgOf(req), q.level, q.parent_id ?? null) });
  },

  /** GET /geo/areas/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await geoService.get(orgOf(req), idOf(req, 'id')));
  },

  /** POST /geo/areas */
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json(await geoService.create(orgOf(req), userOf(req), req.body));
  },

  /** PATCH /geo/areas/:id — code, names, parent, active flag. */
  async update(req: Request, res: Response): Promise<void> {
    res.json(await geoService.update(orgOf(req), userOf(req), idOf(req, 'id'), req.body));
  },

  /** DELETE /geo/areas/:id — only when nothing refers to it. */
  async remove(req: Request, res: Response): Promise<void> {
    await geoService.remove(orgOf(req), idOf(req, 'id'));
    res.status(204).end();
  },
};
