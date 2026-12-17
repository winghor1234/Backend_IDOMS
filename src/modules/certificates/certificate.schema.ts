import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { zId } from '@/common/validation/id-schema';
import { sortQuery } from '@/common/utils/sorting';

export const CERTIFICATE_SORT_FIELDS = ['created_at', 'signed_at', 'amount', 'code', 'company_name'] as const;
export const CERTIFICATE_STATUSES = ['ISSUED', 'REVOKED'] as const;
export const CERTIFICATE_TABS = ['ready', 'issued'] as const;

/** Certificate / verify code, company name, TIN or obligation code. */
const q = z.string().trim().min(1).max(120).optional();

export const listCertificatesQuery = paginationQuery.extend({
  status: z.enum(CERTIFICATE_STATUSES).optional(),
  q,
  ...sortQuery(CERTIFICATE_SORT_FIELDS, 'created_at'),
});
export const readyQuery = paginationQuery.extend({ q });
export const exportCertificatesQuery = z.object({ tab: z.enum(CERTIFICATE_TABS).default('issued'), q });

export const certificateIdParam = z.object({ id: zId() });
/** The QR token, or the short code typed off the paper (any case). */
export const verifyKeyParam = z.object({
  key: z.string().trim().regex(/^(ots-[a-z0-9]{4}-[a-z0-9]{4}|[A-Za-z0-9_-]{16,64})$/i),
});

/** "ອອກໃບຢັ້ງຢືນ" for a CLOSED obligation. */
export const issueCertificateSchema = z.object({ obligation_id: zId() });
export const revokeSchema = z.object({ reason: z.string().trim().min(1, 'A reason is required').max(1000) });

export type ListCertificatesQuery = z.infer<typeof listCertificatesQuery>;
export type ReadyQuery = z.infer<typeof readyQuery>;
export type ExportCertificatesQuery = z.infer<typeof exportCertificatesQuery>;
