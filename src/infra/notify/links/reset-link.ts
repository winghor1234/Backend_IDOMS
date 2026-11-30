import { env } from '@/config/env';

/**
 * The one place that knows where a password reset is redeemed — the sibling of
 * `buildInviteUrl` and `buildVerifyEmailChangeUrl`.
 *
 * Defaults to WEB_BASE_URL (the org-user app) but takes an explicit origin for the one
 * case where the audience differs: a PLATFORM STAFFER using self-service forgot-password
 * (`auth.service.forgotPassword`, the only site that knows `user.is_platform_staff`) gets
 * PLATFORM_WEB_URL instead, because admin-platform ships its own `/reset-password` route
 * and a staffer has no reason to land on the tenant app.
 *
 * The two ADMIN-ISSUED reset sites (`POST /users/:id/send-password-reset` and the
 * platform-console equivalent) both pass no origin and stay on WEB_BASE_URL: in both
 * cases the TARGET is an org member regardless of who the acting admin is, so the tenant
 * app is always correct there.
 *
 * The trailing-slash strip matters — a WEB_BASE_URL configured as `https://app/` would
 * otherwise produce `https://app//reset-password?token=…`.
 */
export function buildResetUrl(token: string, origin?: string): string {
  const base = (origin ?? env.WEB_BASE_URL).replace(/\/+$/, '');
  return `${base}/reset-password?token=${encodeURIComponent(token)}`;
}
