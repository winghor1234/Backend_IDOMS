import { broadcastWrites } from '@/common/realtime/data-changed';
import { inBranch, scopedById } from '@/modules/branches/branch-scope.middleware';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { certificatesController as c } from '@/modules/certificates/certificates.controller';
import {
  certificateIdParam,
  exportCertificatesQuery,
  issueCertificateSchema,
  listCertificatesQuery,
  readyQuery,
  revokeSchema,
  verifyKeyParam,
} from '@/modules/certificates/certificate.schema';

/**
 * Mounted at /api/v1/certificates — ໃບຢັ້ງຢືນ.
 *   read:  certificates.read (every role)
 *   issue: certificates.issue (ຫົວໜ້າ, ຝ່າຍການເງິນ) — issue, or revoke with a reason
 */
export const certificatesRoutes = Router();
certificatesRoutes.use(broadcastWrites('certificates'));
// Branch data scope: a certificate of another branch is 404 on every `/:id…` route (not the public check).
certificatesRoutes.use('/:id', ...scopedById('certificate'));

const read = [authGuard, requirePermission('certificates.read')];
const issue = [authGuard, requirePermission('certificates.issue')];

certificatesRoutes.get('/', ...read, validate({ query: listCertificatesQuery }), asyncHandler(c.list));
// Literal paths BEFORE `/:id`.
certificatesRoutes.get('/ready', ...read, validate({ query: readyQuery }), asyncHandler(c.ready));
certificatesRoutes.get('/summary', ...read, asyncHandler(c.summary));
certificatesRoutes.get('/export.xlsx', ...read, validate({ query: exportCertificatesQuery }), asyncHandler(c.exportXlsx));
certificatesRoutes.get('/:id', ...read, validate({ params: certificateIdParam }), asyncHandler(c.get));
certificatesRoutes.post(
  '/',
  ...issue,
  validate({ body: issueCertificateSchema }),
  inBranch('obligation', (req) => req.body.obligation_id),
  asyncHandler(c.issue),
);
certificatesRoutes.post(
  '/:id/revoke',
  ...issue,
  validate({ params: certificateIdParam, body: revokeSchema }),
  asyncHandler(c.revoke),
);

/** Mounted at /api/v1/public/certificates — NO auth: the QR token or the printed code is the key. */
export const publicCertificatesRoutes = Router();
publicCertificatesRoutes.get('/:key', validate({ params: verifyKeyParam }), asyncHandler(c.verify));
