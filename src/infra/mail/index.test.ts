import { env } from '@/config/env';
import { getMailProvider, resetMailProvider } from '@/infra/mail';

/**
 * The factory is the whole "swappable by .env" claim, so it gets pinned.
 *
 * `env` is `as const` for callers but a plain object at runtime; casting to mutate it
 * here is the only way to exercise a branch without reloading the module graph under
 * ESM. `resetMailProvider()` drops the memoized instance between cases.
 */
const mutable = env as unknown as { mailProvider: string };
const original = env.mailProvider;

afterEach(() => {
  mutable.mailProvider = original;
  resetMailProvider();
});

describe('getMailProvider', () => {
  it.each([
    ['console', 'console'],
    ['ses', 'ses'],
    ['smtp', 'smtp'],
    ['resend', 'resend'],
  ])('MAIL_PROVIDER=%s builds the %s provider', (configured, driver) => {
    mutable.mailProvider = configured;
    resetMailProvider();
    expect(getMailProvider().driver).toBe(driver);
  });

  it('defaults to console under test, which is what the invite tests rely on', () => {
    // tests/env.setup.ts deliberately leaves the provider unset. users.service.test.ts
    // depends on sends RESOLVING rather than throwing; if this ever flips, that suite
    // starts failing for a reason that has nothing to do with users.
    expect(original).toBe('console');
  });

  it('memoizes — repeated calls return the same instance', () => {
    expect(getMailProvider()).toBe(getMailProvider());
  });

  it('throws on a provider name outside the enum instead of silently using console', () => {
    // Unreachable via zod, which rejects it at boot. This guards the case where someone
    // adds a MailDriver member and forgets the switch arm.
    mutable.mailProvider = 'carrier-pigeon';
    resetMailProvider();
    expect(() => getMailProvider()).toThrow(/Unsupported MAIL_PROVIDER/);
  });
});
