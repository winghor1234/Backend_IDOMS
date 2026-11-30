import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, validate } from '@/common/middleware';
import { countriesController } from '@/modules/countries/countries.controller';
import { countriesQuery } from '@/modules/countries/countries.schema';

/**
 * Mounted at /api/v1/countries. Platform reference data — the vocabulary an address field
 * picks from, not tenant data.
 *
 * AUTHENTICATED BUT UNGATED, and deliberately so: there is no permission that means "may see
 * the list of countries", and inventing one would put a nav-style gate on a lookup that every
 * address form in the product needs. `authGuard` alone matches how `/geo` (Lao provinces and
 * districts) is already mounted — same kind of data, same treatment. No new permission code.
 */
export const countriesRoutes = Router();

countriesRoutes.get(
  '/',
  authGuard,
  validate({ query: countriesQuery }),
  asyncHandler(countriesController.list),
);
