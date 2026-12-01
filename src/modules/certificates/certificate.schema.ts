import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { zId } from '@/common/validation/id-schema';

export const CERTIFICATE_STATUSES = ['DRAFT', 'PENDING_SIGN', 'ISSUED', 'REVOKED'] as const;

export const listCertificatesQuery = paginationQuery.extend({
  status: z.enum(CERTIFICATE_STATUSES).optional(),
  /** Certificate code or company name. */
  q: z.string().trim().min(1).max(120).optional(),
});

export const certificateIdParam = z.object({ id: zId() });
export const verifyTokenParam = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) });

/** "ອອກໃບຢັ້ງຢືນ" for a CLOSED obligation. */
export const issueCertificateSchema = z.object({ obligation_id: zId() });
export const revokeSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required').max(1000) });

export type ListCertificatesQuery = z.infer<typeof listCertificatesQuery>;
