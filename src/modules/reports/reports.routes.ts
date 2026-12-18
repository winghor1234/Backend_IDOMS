import { Router } from 'express';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { createExportSchema, exportParam, listExportsQuery, reportFilters } from '@/modules/reports/report.schema';
import { reportsController } from '@/modules/reports/reports.controller';

/** Mounted at /api/v1/reports — ລາຍງານ (`reports.read`, every role). */
export const reportsRoutes = Router();

const read = [authGuard, requirePermission('reports.read')];

reportsRoutes.get('/data', ...read, validate({ query: reportFilters }), asyncHandler(reportsController.data));
reportsRoutes.get('/exports', ...read, validate({ query: listExportsQuery }), asyncHandler(reportsController.listExports));
reportsRoutes.post('/exports', ...read, validate({ body: createExportSchema }), asyncHandler(reportsController.createExport));
reportsRoutes.get('/exports/:id/file', ...read, validate({ params: exportParam }), asyncHandler(reportsController.exportFile));
