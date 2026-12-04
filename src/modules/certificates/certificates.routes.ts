import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { certificatesController } from '@/modules/certificates/certificates.controller';
import {
  certificateIdParam,
  issueCertificateSchema,
  listCertificatesQuery,
  revokeSchema,
  verifyTokenParam,
} from '@/modules/certificates/certificate.schema';

/**
 * Mounted at /api/v1/certificates — ໃບຢັ້ງຢືນ.
 *   read:    certificates.read
 *   issue:   certificates.issue (ຝ່າຍຕິດຕາມພັນທະ) — prepare for a closed obligation
 *   sign:    certificates.sign (ຫົວໜ້າ) — sign, or revoke with a reason
 */
export const certificatesRoutes = Router();
certificatesRoutes.use(broadcastWrites('certificates'));

const read = [authGuard, requirePermission('certificates.read')];
const sign = [authGuard, requirePermission('certificates.sign')];

certificatesRoutes.get('/', ...read, validate({ query: listCertificatesQuery }), asyncHandler(certificatesController.list));
// Literal paths BEFORE `/:id`.
certificatesRoutes.get('/ready', ...read, asyncHandler(certificatesController.ready));
certificatesRoutes.get('/summary', ...read, asyncHandler(certificatesController.summary));
certificatesRoutes.get('/:id', ...read, validate({ params: certificateIdParam }), asyncHandler(certificatesController.get));
certificatesRoutes.post(
  '/',
  authGuard,
  requirePermission('certificates.issue'),
  validate({ body: issueCertificateSchema }),
  asyncHandler(certificatesController.issue),
);
certificatesRoutes.post('/:id/sign', ...sign, validate({ params: certificateIdParam }), asyncHandler(certificatesController.sign));
certificatesRoutes.post(
  '/:id/revoke',
  ...sign,
  validate({ params: certificateIdParam, body: revokeSchema }),
  asyncHandler(certificatesController.revoke),
);

/** Mounted at /api/v1/public/certificates — NO auth: the token in the QR code is the key. */
export const publicCertificatesRoutes = Router();
publicCertificatesRoutes.get(
  '/:token',
  validate({ params: verifyTokenParam }),
  asyncHandler(certificatesController.verify),
);
