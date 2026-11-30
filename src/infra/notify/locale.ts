import type { Prisma } from '@/generated/prisma/client';
import { logger } from '@/config/logger';
import type { MailLocale } from '@/infra/mail/i18n';
import { defaultLocale, normalizeLocale } from '@/infra/mail/i18n';
import { prisma } from '@/infra/prisma';

/**
 * Which language a recipient gets, and which clock their expiry is printed in.
 *
 * There is NO locale column on `User`, so this walks the signals that do exist, most
 * specific first:
 *
 *   1. An explicit `locale` passed by the caller — wins outright.
 *   2. `MePreferences.locale`, the BCP-47 tag both portals write through
 *      `PUT /me/preferences`. It is JSON in `User.preferences`. It is the tag the
 *      person actually chose.
 *   3. `Organization.locale`, the tenant default.
 *   4. `MAIL_DEFAULT_LOCALE`.
 *
 * An INVITE naturally lands on (3): the invitee's account was created moments ago and
 * has no preferences row, so there is nothing at (2) to find. That is the intended
 * behaviour, not a gap — a brand-new user has expressed no preference yet.
 *
 * Every read is best-effort and returns null on failure. A locale lookup must never be
 * the reason an invite fails to send: a wrong language is recoverable, a dropped invite
 * is not.
 */

export interface ResolvedLocale {
  locale: MailLocale;
  /** IANA zone for the expiry line. Null = render in UTC. */
  timeZone: string | null;
}

export interface ResolveLocaleInput {
  /** Caller override — skips every lookup. */
  locale?: string | null;
  /**
   * Caller override for the timezone, which together with `locale` skips the database
   * entirely.
   *
   * For the email worker, which is the caller that needs this: both answers are already on
   * the envelope, resolved producer-side inside the originating request. Re-deriving them
   * here would be two reads per message for values we were handed — and worse, it would
   * re-derive them from state that may have changed since, so a reader could get an email
   * in a language the org switched away from after the send was queued.
   *
   * `undefined` means "not supplied, go and look"; an explicit `null` means "there is no
   * timezone", which is a real answer and must not trigger a lookup.
   */
  timeZone?: string | null;
  /** Whose preferences to read. Omit for a recipient with no account yet. */
  userId?: bigint | null;
  /** Whose org default and timezone to fall back to. */
  organizationId?: bigint | null;
}

/**
 * The data this resolver needs, as a seam. Injected rather than imported so the chain
 * can be tested without a database — the same shape `clock-skew.ts` uses for its
 * `SELECT now()` probe.
 */
export interface LocaleSource {
  userPreferenceLocale(userId: bigint): Promise<string | null>;
  org(organizationId: bigint): Promise<{ locale: string; timezone: string } | null>;
  membershipOrgId(userId: bigint): Promise<bigint | null>;
}

/** The three reads, unwrapped — no failure handling of its own. See `makeLocaleSource`. */
function rawLocaleSource(db: Prisma.TransactionClient): LocaleSource {
  return {
    async userPreferenceLocale(userId) {
      const row = await db.user.findUnique({ where: { id: userId }, select: { preferences: true } });
      const value = row?.preferences as { locale?: unknown } | null;
      return typeof value?.locale === 'string' ? value.locale : null;
    },

    org(organizationId) {
      return db.organization.findUnique({
        where: { id: organizationId },
        select: { locale: true, timezone: true },
      });
    },

    async membershipOrgId(userId) {
      const member = await db.organizationMember.findFirst({
        where: { user_id: userId, deleted_at: null },
        // Oldest first: for a user in several orgs this is their original tenant, a more
        // stable guess at their language than whichever they joined most recently.
        orderBy: { id: 'asc' },
        select: { organization_id: true },
      });
      return member?.organization_id ?? null;
    },
  };
}

/**
 * Wrap a `LocaleSource` so each method swallows its own failure and returns null — the
 * POOLED-client policy: a locale lookup must never be the reason a send fails, so a
 * caught error here means "this one best-effort tier failed, fall through to the next."
 *
 * Deliberately NOT applied to a tx-bound source (see `makeLocaleSource`): inside a
 * transaction a failed query has already aborted it (Postgres 25P02), so catching and
 * returning null would mask that and let the caller's NEXT statement fail with a
 * confusing, unrelated error instead.
 */
function bestEffort(source: LocaleSource): LocaleSource {
  return {
    async userPreferenceLocale(userId) {
      try {
        return await source.userPreferenceLocale(userId);
      } catch (err) {
        logger.warn({ err, userId }, 'mail: could not read user locale preference');
        return null;
      }
    },
    async org(organizationId) {
      try {
        return await source.org(organizationId);
      } catch (err) {
        logger.warn({ err, organizationId }, 'mail: could not read organization locale');
        return null;
      }
    },
    async membershipOrgId(userId) {
      try {
        return await source.membershipOrgId(userId);
      } catch {
        return null;
      }
    },
  };
}

/**
 * Build a `LocaleSource` bound to a specific client — `prisma` (the default, via
 * `prismaLocaleSource` below) or a caller's `Prisma.TransactionClient`.
 *
 * The tx-bound case exists for exactly one caller: `organizations.service.createOrg`
 * needs the locale of an Organization row created moments earlier IN THE SAME
 * transaction, which the pooled `prisma` singleton cannot see yet. Every other send
 * site resolves its locale BEFORE opening a transaction (see each site's own comment)
 * — a tx-bound source is a second connection held open while the caller already holds
 * one, so it's deliberately not the default. A tx-bound source also skips the
 * best-effort swallow — see `bestEffort`'s docblock for why.
 */
export function makeLocaleSource(db: Prisma.TransactionClient = prisma): LocaleSource {
  const raw = rawLocaleSource(db);
  return db === (prisma as unknown as Prisma.TransactionClient) ? bestEffort(raw) : raw;
}

export const prismaLocaleSource: LocaleSource = makeLocaleSource();

export async function resolveLocale(
  input: ResolveLocaleInput,
  source: LocaleSource = prismaLocaleSource,
): Promise<ResolvedLocale> {
  // Both answers supplied: no lookup can improve on them. This is the email worker's path.
  const supplied = normalizeLocale(input.locale);
  if (supplied && input.timeZone !== undefined) {
    return { locale: supplied, timeZone: input.timeZone };
  }

  // When the caller has no org in scope — `POST /auth/forgot-password` knows only an
  // email address — fall back to the user's membership. Without this, self-service reset
  // is the one flow that can never reach an org locale, leaving a Lao café owner who
  // never opened the preferences screen with an English email.
  const orgId =
    input.organizationId ?? (input.userId ? await source.membershipOrgId(input.userId) : null);

  // One org read, not two: the timezone is needed for the expiry line regardless of
  // which tier wins the locale, and `locale` rides along on the same row.
  const org = orgId ? await source.org(orgId) : null;
  const timeZone = org?.timezone ?? null;

  const explicit = normalizeLocale(input.locale);
  if (explicit) return { locale: explicit, timeZone };

  if (input.userId) {
    const fromPrefs = normalizeLocale(await source.userPreferenceLocale(input.userId));
    if (fromPrefs) return { locale: fromPrefs, timeZone };
  }

  const fromOrg = normalizeLocale(org?.locale);
  if (fromOrg) return { locale: fromOrg, timeZone };

  return { locale: defaultLocale(), timeZone };
}
