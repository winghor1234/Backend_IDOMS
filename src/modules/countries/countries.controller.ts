import type { Request, Response } from 'express';
import { countriesService } from '@/modules/countries/countries.service';
import type { CountriesQuery } from '@/modules/countries/countries.schema';

export const countriesController = {
  /** GET /api/v1/countries — every country, grouped by continent and zone. */
  async list(req: Request, res: Response): Promise<void> {
    // Reference data that changes when the world changes. A day of browser caching is
    // generous on a route whose body is identical for every caller in every tenant.
    res.set('Cache-Control', 'public, max-age=86400');
    res.json(countriesService.list(req.query as unknown as CountriesQuery));
  },
};
