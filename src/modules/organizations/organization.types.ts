import type { OrganizationStatus } from '@/config/constants';

/**
 * GET /api/v1/organizations/me — the full org profile the admin-portal reads
 * (matches `PlatformOrganization` in the SPA). `billing_address` has no column
 * in this schema (always null).
 *
 * `status` is the OrganizationStatus enum — the org's ACCESS state (ACTIVE, SUSPENDED or
 * ARCHIVED), which the request gate reads on every org-scoped call.
 */
export interface OrganizationDetailView {
  id: bigint;
  name: string;
  slug: string | null;
  logo_url: string | null;
  brand_color: string | null;
  timezone: string;
  locale: string;
  currency_code: string;
  vat_rate_bps: number;
  prices_include_vat: boolean;
  business_legal_name: string | null;
  vat_id: string | null;
  billing_email: string | null;
  billing_address: string | null;
  support_tier: string | null;
  status: OrganizationStatus;
  status_reason: string | null;
  status_changed_at: string | null;
  /** When the purge falls due; only set while ARCHIVED. Restoring clears it. */
  deletion_scheduled_at: string | null;
  created_at: string;
}
