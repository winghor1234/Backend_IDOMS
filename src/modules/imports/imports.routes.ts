import { Router } from 'express';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { scopedById } from '@/modules/branches/branch-scope.middleware';
import { importsController as c } from '@/modules/imports/imports.controller';
import {
  commitSchema,
  duplicatesSchema,
  idParam,
  listImportsQuery,
  mappingSchema,
  patchRowSchema,
  rowParam,
  rowsQuery,
  typeParam,
  uploadBody,
} from '@/modules/imports/import.schema';
import { uploadImportFile } from '@/modules/imports/import.upload';

/**
 * Mounted at /api/v1/imports — ນຳເຂົ້າ Excel (design `Imp`). Everything needs `imports.run`;
 * each type also needs the permission of what it writes (checked on upload), and only the person
 * who started an import may change or run it.
 */
export const importsRoutes = Router();
importsRoutes.use(broadcastWrites('imports'));
importsRoutes.use('/:id', ...scopedById('import'));

const run = [authGuard, requirePermission('imports.run')];
const byId = validate({ params: idParam });

importsRoutes.get('/summary', ...run, asyncHandler(c.summary));
importsRoutes.get('/', ...run, validate({ query: listImportsQuery }), asyncHandler(c.list));
importsRoutes.get('/templates/:type', ...run, validate({ params: typeParam }), asyncHandler(c.template));
importsRoutes.post('/', ...run, uploadImportFile, validate({ body: uploadBody }), asyncHandler(c.upload));
importsRoutes.get('/:id', ...run, byId, asyncHandler(c.get));
importsRoutes.put('/:id/mapping', ...run, validate({ params: idParam, body: mappingSchema }), asyncHandler(c.mapping));
importsRoutes.post('/:id/validate', ...run, byId, asyncHandler(c.recheck));
importsRoutes.get('/:id/rows', ...run, validate({ params: idParam, query: rowsQuery }), asyncHandler(c.rows));
importsRoutes.patch('/:id/rows/:rowNo', ...run, validate({ params: rowParam, body: patchRowSchema }), asyncHandler(c.patchRow));
importsRoutes.post('/:id/duplicates', ...run, validate({ params: idParam, body: duplicatesSchema }), asyncHandler(c.duplicates));
importsRoutes.post('/:id/commit', ...run, validate({ params: idParam, body: commitSchema }), asyncHandler(c.commit));
importsRoutes.post('/:id/cancel', ...run, byId, asyncHandler(c.cancel));
importsRoutes.get('/:id/errors.xlsx', ...run, byId, asyncHandler(c.errorReport));
