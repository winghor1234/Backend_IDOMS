import { env } from '@/config/env';

/**
 * The one place that knows where an invite is redeemed.
 *
 * Always WEB_BASE_URL (the org-user app / admin portal), never PLATFORM_WEB_URL — an
 * organization owner invited from the staff console is still an *org* user, so the link
 * has to land on the tenant app's public `/accept-invite` route. That route is
 * unauthenticated and resolves the org from the token itself, so a single URL shape works
 * for owner invites, staff-console member invites, and tenant-side invites alike.
 *
 * Returned to callers as `invite_url` alongside the raw token, so a console can show a
 * copyable link without hardcoding another app's origin.
 */
export function buildInviteUrl(token: string): string {
  const base = env.WEB_BASE_URL.replace(/\/+$/, '');
  return `${base}/accept-invite?token=${encodeURIComponent(token)}`;
}
