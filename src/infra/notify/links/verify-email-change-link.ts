import { env } from '@/config/env';

/**
 * The one place that knows where an email-change confirmation is redeemed.
 *
 * Unlike `buildInviteUrl` and `buildResetUrl`, this takes an explicit origin, because the
 * audience genuinely differs: a platform staffer changing their own address confirms it in
 * the STAFF console, an org user in the tenant app. `me.service` resolves which from the
 * account (and prefers the validated request Origin when it has one); callers with no user
 * in hand — the email-testing console — get WEB_BASE_URL, the overwhelmingly common case.
 *
 * This exists because the URL used to be built inline in `me.service`, which meant the
 * email-testing console had no builder to call and guessed `/reset-password` instead. A
 * preview showing a different route than production sends is worse than no preview.
 */
export function buildVerifyEmailChangeUrl(token: string, origin?: string): string {
  const base = (origin ?? env.WEB_BASE_URL).replace(/\/+$/, '');
  return `${base}/verify-email-change?token=${encodeURIComponent(token)}`;
}
