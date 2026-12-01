import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { reportsController } from '@/modules/reports/reports.controller';
import { collectionDetailQuery, collectionQuery } from '@/modules/reports/report.schema';

/**
 * Mounted at /api/v1/reports — ລາຍງານ (read-only; `reports.read`, every role).
 */
export const reportsRoutes = Router();

const read = [authGuard, requirePermission('reports.read')];

reportsRoutes.get('/collection', ...read, validate({ query: collectionQuery }), asyncHandler(reportsController.collection));
reportsRoutes.get(
  '/collection/detail',
  ...read,
  validate({ query: collectionDetailQuery }),
  asyncHandler(reportsController.detail),
);
reportsRoutes.get(
  '/collection.xlsx',
  ...read,
  validate({ query: collectionQuery }),
  asyncHandler(reportsController.collectionXlsx),
);
