import { jest } from '@jest/globals';
import type { LocaleSource } from '@/infra/notify/locale';
import { resolveLocale } from '@/infra/notify/locale';

/**
 * The preference chain, which is the whole of "localized email" for a product whose
 * `User` table has no locale column. Each tier gets pinned because each one covers a
 * different real recipient:
 *
 *   - an existing user who picked a language in the portal  -> preferences
 *   - a brand-new invitee with no account history            -> org locale
 *   - a self-service reset, where the caller knows only an email
 */

function source(over: Partial<LocaleSource> = {}): LocaleSource {
  return {
    userPreferenceLocale: jest.fn(async () => null),
    org: jest.fn(async () => null),
    membershipOrgId: jest.fn(async () => null),
    ...over,
  } as LocaleSource;
}

describe('resolveLocale', () => {
  it('an explicit locale wins and skips every lookup', async () => {
    const src = source({
      userPreferenceLocale: jest.fn(async () => 'th-TH'),
      org: jest.fn(async () => ({ locale: 'zh-CN', timezone: 'Asia/Vientiane' })),
    });

    const out = await resolveLocale({ locale: 'lo-LA', userId: 1n, organizationId: 2n }, src);

    expect(out.locale).toBe('lo');
    expect(src.userPreferenceLocale).not.toHaveBeenCalled();
  });

  it('prefers the user preference over the org default', async () => {
    const src = source({
      userPreferenceLocale: jest.fn(async () => 'th-TH'),
      org: jest.fn(async () => ({ locale: 'en-US', timezone: 'Asia/Vientiane' })),
    });

    const out = await resolveLocale({ userId: 1n, organizationId: 2n }, src);

    expect(out).toEqual({ locale: 'th', timeZone: 'Asia/Vientiane' });
  });

  it('falls to the org locale for an invitee with no preferences row', async () => {
    // The invite case: `createInvitedUser` ran moments ago, so tier 2 finds nothing.
    const src = source({
      org: jest.fn(async () => ({ locale: 'lo-LA', timezone: 'Asia/Vientiane' })),
    });

    const out = await resolveLocale({ userId: 99n, organizationId: 2n }, src);

    expect(out).toEqual({ locale: 'lo', timeZone: 'Asia/Vientiane' });
  });

  it('finds an org via membership when the caller has none — the forgot-password path', async () => {
    // POST /auth/forgot-password resolves a user from an email and nothing else. Without
    // this hop it could never reach an org locale at all.
    const src = source({
      membershipOrgId: jest.fn(async () => 7n),
      org: jest.fn(async () => ({ locale: 'lo-LA', timezone: 'Asia/Vientiane' })),
    });

    const out = await resolveLocale({ userId: 42n }, src);

    expect(src.membershipOrgId).toHaveBeenCalledWith(42n);
    expect(out).toEqual({ locale: 'lo', timeZone: 'Asia/Vientiane' });
  });

  it('falls back to the configured default when nothing resolves', async () => {
    const out = await resolveLocale({ to: undefined } as never, source());
    expect(out).toEqual({ locale: 'en', timeZone: null });
  });

  it('ignores an unshipped locale rather than half-translating', async () => {
    const src = source({
      userPreferenceLocale: jest.fn(async () => 'fr-FR'),
      org: jest.fn(async () => ({ locale: 'zh-Hans-CN', timezone: 'UTC' })),
    });

    // French isn't shipped, so the org's Chinese wins rather than a French catalogue
    // that doesn't exist.
    const out = await resolveLocale({ userId: 1n, organizationId: 2n }, src);
    expect(out.locale).toBe('zh');
  });

  it('does not query preferences for a recipient with no account', async () => {
    const src = source({ org: jest.fn(async () => ({ locale: 'en-US', timezone: 'UTC' })) });
    await resolveLocale({ organizationId: 2n }, src);
    expect(src.userPreferenceLocale).not.toHaveBeenCalled();
  });
});
