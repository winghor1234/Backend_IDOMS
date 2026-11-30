import { jest } from '@jest/globals';
import { env } from '@/config/env';
import { ServiceUnavailableError } from '@/common/errors';
import { MAIL_LOCALES } from '@/infra/mail/i18n';
import type { MailDriver, MailProvider } from '@/infra/mail/mail.interface';
import {
  assertComposedRecipients,
  EmailTestsService,
} from '@/modules/platform-admin/email-tests.service';
import { notifyConfigRepository } from '@/modules/platform-admin/notify-config.repository';
import { INVITE_TTL_MS } from '@/config/constants';
import type { PreviewableTemplateId } from '@/modules/platform-admin/platform-admin.schema';
import {
  EMAIL_TEST_TEMPLATE_IDS,
  emailTestVarsSchema,
} from '@/modules/platform-admin/platform-admin.schema';

/** A provider that can report any driver without touching a transport. */
const fakeProvider = (driver: MailDriver): (() => MailProvider) => {
  const provider: MailProvider = {
    driver,
    send: async () => ({ provider: driver }),
  };
  return () => provider;
};

const service = new EmailTestsService(fakeProvider('console'));

/**
 * `NOTIFY_QUEUE` decides whether this service answers locally or proxies to
 * the email worker, so leaving it to ambient env makes the suite pass or fail on whatever
 * is in the developer's `.env`. With the queue on, `catalogue()` reaches a REAL worker on
 * EMAIL_SEND_BASE_URL and reports that process's driver instead of the fake one injected
 * here. Pin it off; the queued-branch block below turns it back on deliberately, and its
 * own afterEach restores this pinned value rather than the ambient one.
 */
const queueEnv = env as unknown as { NOTIFY_QUEUE: boolean };
let ambientQueue: boolean;

beforeEach(() => {
  ambientQueue = queueEnv.NOTIFY_QUEUE;
  queueEnv.NOTIFY_QUEUE = false;
});

afterEach(() => {
  queueEnv.NOTIFY_QUEUE = ambientQueue;
});

/**
 * Everything below the queued-branch block runs with `NOTIFY_QUEUE` off, which is the
 * default and the rollback. It exercises the INLINE renderer — the pre-queue path that
 * `src/infra/mail/` still serves and that step 5 of the cutover deletes.
 */

describe('EmailTestsService.catalogue', () => {
  it('reports the configured driver and whether it actually delivers', async () => {
    expect((await service.catalogue()).provider).toMatchObject({
      driver: 'console',
      delivers: false,
    });
    expect((await new EmailTestsService(fakeProvider('ses')).catalogue()).provider).toMatchObject({
      driver: 'ses',
      delivers: true,
    });
  });

  it('offers every product locale', async () => {
    expect((await service.catalogue()).locales).toEqual(MAIL_LOCALES);
  });

  it('marks exactly the templates this branch can render as supported', async () => {
    // With the queue OFF — which this describe pins — `custom` is not renderable here: its
    // markup is rendered by the email worker and was deliberately not duplicated into
    // `src/infra/mail/`. It stays listed, with the reason, rather than vanishing.
    const supported = (await service.catalogue()).templates
      .filter((t) => t.supported)
      .map((t) => t.id);
    expect(supported).toEqual(
      EMAIL_TEST_TEMPLATE_IDS.filter((id) => id !== 'custom'),
    );

    const custom = (await service.catalogue()).templates.find((t) => t.id === 'custom');
    expect(custom?.supported).toBe(false);
    expect(custom?.unsupported_reason).toMatch(/NOTIFY_QUEUE/);
  });

  /**
   * The drift guard. The catalogue advertises field names to the console and the schema
   * decides what the API accepts; if they disagree, the console renders an input whose
   * value is rejected with a 400 that names a field the user never typed.
   */
  it('advertises only field names the vars schema accepts', async () => {
    const vars: Record<string, unknown> = {};
    for (const template of (await service.catalogue()).templates) {
      for (const field of template.fields) {
        if (field.default !== null) vars[field.name] = field.default;
      }
    }
    const parsed = emailTestVarsSchema.safeParse(vars);
    expect(parsed.success).toBe(true);
  });
});

describe('EmailTestsService.render', () => {
  const INLINE_TEMPLATE_IDS = EMAIL_TEST_TEMPLATE_IDS.filter((id) => id !== 'custom');

  it.each(INLINE_TEMPLATE_IDS)('renders %s in every locale', async (id) => {
    for (const locale of MAIL_LOCALES) {
      const out = await service.render(id, locale, {});
      expect(out.subject.trim()).not.toBe('');
      expect(out.html).toContain('<html');
      expect(out.text.trim()).not.toBe('');
    }
  });

  it('refuses custom with a reason a staffer can act on, not a 500', async () => {
    // The message has to survive the wire, and only a 4xx does: `errorHandler` replaces
    // the detail of every response at status >= 500 with "Internal server error".
    await expect(service.render('custom', 'en', {})).rejects.toMatchObject({
      statusCode: 409,
    });
    await expect(service.render('custom', 'en', {})).rejects.toThrow(/NOTIFY_QUEUE/);
  });

  it('renders the subject in the requested language, not just the body', async () => {
    expect((await service.render('password-reset', 'lo', {})).subject).toBe('ຕັ້ງລະຫັດຜ່ານໃໝ່');
    expect((await service.render('password-reset', 'zh', {})).subject).toBe('重置您的密码');
  });

  it('switches invite wording on is_owner', async () => {
    const org = { organization_name: 'Dok Champa' };
    expect((await service.render('invite', 'en', { ...org, is_owner: true })).subject).toBe(
      'Set up Dok Champa on NAFRI',
    );
    expect((await service.render('invite', 'en', org)).subject).toBe(
      "You're invited to join Dok Champa",
    );
  });

  /**
   * The security property this endpoint rests on: the caller never supplies a URL, so a
   * staff-gated preview cannot be turned into a way to mail an arbitrary link from our own
   * sending domain. A fresh token per render also means one leaked preview reveals nothing
   * about another.
   */
  it('mints its own throwaway link rather than taking one from the caller', async () => {
    const a = await service.render('invite', 'en', {});
    const b = await service.render('invite', 'en', {});

    expect(a.html).toContain('EMAILTEST-');
    expect(a.html).not.toBe(b.html);
  });

  it('keeps the email-changed notice link-free', async () => {
    // Deliberate: a button in a message warning about account takeover is the exact
    // shape of the phishing it is warning about.
    const out = await service.render('email-changed-notice', 'en', { new_email: 'a@b.test' });
    expect(out.html).not.toContain('<a ');
    expect(out.html).toContain('a@b.test');
  });

  it('escapes an organization name into the HTML but leaves the text body raw', async () => {
    const evil = { organization_name: '<script>x</script>' };
    const out = await service.render('invite', 'en', evil);
    expect(out.html).not.toContain('<script>x</script>');
    expect(out.text).toContain('<script>x</script>');
  });
});

/**
 * These two guard the tool's only real claim: that what the console shows is what a
 * customer receives. Both failed silently before — the console previewed an email-change
 * confirmation pointing at /reset-password, and offered a 72-hour invite expiry against a
 * lifetime that is actually 7 days. Neither is visible by looking at a rendered preview,
 * which is exactly why they need assertions rather than eyes.
 */
describe('EmailTestsService fidelity to the real send paths', () => {
  it.each([
    ['invite', '/accept-invite'],
    ['password-reset', '/reset-password'],
    ['email-change-verify', '/verify-email-change'],
  ] as const)('points the %s link at the route production redeems it on', async (id, path) => {
    expect((await service.render(id, 'en', {})).html).toContain(`${path}?token=EMAILTEST-`);
  });

  it('defaults each expiry to the lifetime production actually grants', async () => {
    const defaults = Object.fromEntries(
      (await service.catalogue()).templates.map((t) => [
        t.id,
        t.fields.find((f) => f.name === 'expires_in_hours')?.default,
      ]),
    );
    expect(defaults.invite).toBe(INVITE_TTL_MS / 3_600_000);
    expect(defaults['password-reset']).toBe(env.resetTtlSec / 3_600);
  });

  /**
   * The guard that makes the whole drift class impossible. Every default exists twice by
   * nature — once advertised to the console, once as a fallback inside `render()` — so a
   * fix applied to one and not the other is the easiest possible mistake, and an invisible
   * one: both paths render a perfectly plausible email. Fake timers because the expiry
   * line is minute-precision and two real renders can straddle a minute boundary.
   */
  it('renders identically whether the caller sends the advertised defaults or nothing at all', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-02T00:00:00Z'));
    try {
      const anyToken = /EMAILTEST-[0-9a-f]+/g;
      for (const template of (await service.catalogue()).templates.filter((t) => t.supported)) {
        const id = template.id as PreviewableTemplateId;
        const advertised = Object.fromEntries(template.fields.map((f) => [f.name, f.default]));
        // What the console prefills must itself be a legal payload.
        expect(emailTestVarsSchema.safeParse(advertised).success).toBe(true);

        for (const locale of MAIL_LOCALES) {
          const bare = await service.render(id, locale, {});
          const full = await service.render(id, locale, advertised);
          expect(bare.html.replace(anyToken, 'TOKEN')).toBe(full.html.replace(anyToken, 'TOKEN'));
          expect(bare.subject).toBe(full.subject);
        }
      }
    } finally {
      jest.useRealTimers();
    }
  });
});

/**
 * With NOTIFY_QUEUE on, this service stops rendering and starts proxying: the markup that
 * reaches an inbox is the email worker's render, so the preview comes from there or it
 * proves nothing. These assert the seam itself — what it sends, what it corrects on the way
 * back, and how it fails — without a worker running.
 */
describe('EmailTestsService with the queue on', () => {
  const mutableEnv = env as unknown as { NOTIFY_QUEUE: boolean; EMAIL_SEND_BASE_URL: string };
  const realFetch = globalThis.fetch;
  let queueWas: boolean;
  let urlWas: string;

  /** The worker's catalogue shape, with the TTL guesses it ships as constants. */
  const workerCatalogue = {
    provider: { driver: 'smtp', delivers: true, default_from: 'no-reply@example.org' },
    locales: MAIL_LOCALES,
    default_locale: 'en',
    templates: [
      {
        id: 'invite',
        name: 'User invitation',
        source: 'src/infra/mail/templates/invite.ts',
        trigger: 'x',
        supported: true,
        attachments: false,
        fields: [{ name: 'expires_in_hours', type: 'number', required: false, default: 168 }],
      },
      {
        id: 'password-reset',
        name: 'Password reset',
        source: 'src/infra/mail/templates/password-reset.ts',
        trigger: 'x',
        supported: true,
        attachments: false,
        fields: [{ name: 'expires_in_hours', type: 'number', required: false, default: 12 }],
      },
    ],
  };

  /** Records what the service asked for, and answers with whatever the case needs. */
  function stubWorker(respond: (url: string, init?: RequestInit) => Response): jest.Mock {
    const mock = jest.fn((url: unknown, init?: unknown) =>
      Promise.resolve(respond(String(url), init as RequestInit | undefined)),
    );
    globalThis.fetch = mock as unknown as typeof fetch;
    return mock as unknown as jest.Mock;
  }

  const ok = (body: unknown): Response =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  beforeEach(() => {
    queueWas = env.NOTIFY_QUEUE;
    urlWas = env.EMAIL_SEND_BASE_URL;
    mutableEnv.NOTIFY_QUEUE = true;
    mutableEnv.EMAIL_SEND_BASE_URL = 'http://email-send.test:8081';
  });

  afterEach(() => {
    mutableEnv.NOTIFY_QUEUE = queueWas;
    mutableEnv.EMAIL_SEND_BASE_URL = urlWas;
    globalThis.fetch = realFetch;
  });

  it('renders through the worker rather than locally', async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    stubWorker((url, init) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return ok({ subject: 'from the worker', html: '<html>w</html>', text: 'w' });
    });

    const out = await service.render('invite', 'lo', { organization_name: 'Dok Champa' });

    expect(out.subject).toBe('from the worker');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://email-send.test:8081/internal/render');
    expect(calls[0]?.body).toMatchObject({
      template_id: 'invite',
      locale: 'lo',
      vars: { organization_name: 'Dok Champa' },
    });
  });

  /**
   * The worker cannot know this deployment's lifetimes — it mints no tokens and reads no
   * database. Sending the resolved number is what stops a staging box with a 1-hour reset
   * window from rendering the worker's 12-hour constant.
   */
  it('resolves the expiry it owns instead of letting the worker guess', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    stubWorker((_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return ok({ subject: 's', html: 'h', text: 't' });
    });

    await service.render('invite', 'en', {});
    await service.render('password-reset', 'en', {});

    expect((bodies[0]?.vars as Record<string, unknown>)?.expires_in_hours).toBe(
      INVITE_TTL_MS / 3_600_000,
    );
    expect((bodies[1]?.vars as Record<string, unknown>)?.expires_in_hours).toBe(
      env.resetTtlSec / 3_600,
    );
  });

  it('leaves a caller-supplied expiry alone', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    stubWorker((_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return ok({ subject: 's', html: 'h', text: 't' });
    });

    await service.render('invite', 'en', { expires_in_hours: 3 });
    expect((bodies[0]?.vars as Record<string, unknown>)?.expires_in_hours).toBe(3);
  });

  it('reads the catalogue from the worker and corrects the two TTLs it owns', async () => {
    stubWorker((url) => {
      expect(url).toBe('http://email-send.test:8081/internal/templates');
      return ok(workerCatalogue);
    });

    const catalogue = await service.catalogue();
    const ttl = (id: string) =>
      catalogue.templates
        .find((t) => t.id === id)
        ?.fields.find((f) => f.name === 'expires_in_hours')?.default;

    // The provider now comes from the worker — this process no longer sends anything.
    expect(catalogue.provider.driver).toBe('smtp');
    expect(ttl('invite')).toBe(INVITE_TTL_MS / 3_600_000);
    expect(ttl('password-reset')).toBe(env.resetTtlSec / 3_600);
  });

  it('translates an unreachable worker into a 503 that names the variable to fix', async () => {
    globalThis.fetch = (() =>
      Promise.reject(new Error('ECONNREFUSED'))) as unknown as typeof fetch;

    await expect(service.render('invite', 'en', {})).rejects.toBeInstanceOf(
      ServiceUnavailableError,
    );
    await expect(service.render('invite', 'en', {})).rejects.toThrow(/EMAIL_SEND_BASE_URL/);
  });

  it("passes the worker's own rejection reason through rather than a bare status", async () => {
    stubWorker(() => new Response(JSON.stringify({ error: 'invalid_request' }), { status: 400 }));

    await expect(service.render('invite', 'en', {})).rejects.toThrow(/invalid_request/);
  });
});

/**
 * The control that stands in for the URL ban on the one template that cannot have it.
 *
 * Worth stating plainly, because the shape is easy to undo by accident: every other
 * template mints its own links, so this endpoint structurally cannot emit an attacker's
 * URL. A composer breaks that — its body is caller content — so the restriction moves to
 * the recipient list. Weaken this and a staff-gated endpoint becomes a way to send a lure
 * with our own headers on it.
 */
describe('assertComposedRecipients', () => {
  const withStaffAndDomains = (staff: string[], domains: string[]) => {
    jest
      .spyOn(notifyConfigRepository, 'findPlatformStaffEmails')
      .mockResolvedValue(new Set(staff));
    jest
      .spyOn(notifyConfigRepository, 'findConfig')
      .mockResolvedValue({ test_recipient_domains: domains } as never);
  };

  it('allows a platform staffer regardless of their domain', async () => {
    withStaffAndDomains(['souk@gmail.com'], []);
    await expect(assertComposedRecipients(['souk@gmail.com'])).resolves.toBeUndefined();
  });

  it('matches a staff address case-insensitively', async () => {
    // `email` is stored lowercase, but an operator types whatever their keyboard produces.
    withStaffAndDomains(['souk@example.org'], []);
    await expect(assertComposedRecipients([' Souk@Example.ORG '])).resolves.toBeUndefined();
  });

  it('allows an allowlisted domain and its subdomains', async () => {
    withStaffAndDomains([], ['example.org']);
    await expect(
      assertComposedRecipients(['anyone@example.org', 'qa@mail.example.org']),
    ).resolves.toBeUndefined();
  });

  it('does not treat a domain as a bare suffix', async () => {
    // `evilexample.org` ends with `example.org`. A naive `endsWith` would let it through, and
    // that is exactly the address someone would register to abuse this.
    withStaffAndDomains([], ['example.org']);
    await expect(assertComposedRecipients(['me@evilexample.org'])).rejects.toThrow();
  });

  it('refuses a stranger, names the address, and says how to widen it', async () => {
    withStaffAndDomains(['souk@example.org'], ['example.org']);
    // 400, not 422: `errorHandler` sends a ValidationError's `details` as the wire
    // `detail` and discards its message, so a 422 here would reach the console as
    // `{"code":"validation_error"}` with the explanation stripped out.
    await expect(assertComposedRecipients(['victim@somebank.com'])).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(assertComposedRecipients(['victim@somebank.com'])).rejects.toThrow(
      /victim@somebank\.com/,
    );
    await expect(assertComposedRecipients(['victim@somebank.com'])).rejects.toThrow(
      /Notification settings/,
    );
  });

  it('refuses the whole send when only one recipient is disallowed', async () => {
    // Partial delivery would be worse than refusing: the operator would believe the rule
    // had applied to everyone.
    withStaffAndDomains(['souk@example.org'], []);
    await expect(
      assertComposedRecipients(['souk@example.org', 'victim@somebank.com']),
    ).rejects.toThrow(/victim@somebank\.com/);
  });

  it('defaults to staff-only when no domain is configured', async () => {
    // An empty allowlist is the strict reading, and it is the default for a new install.
    withStaffAndDomains(['souk@example.org'], []);
    await expect(assertComposedRecipients(['anyone@example.org'])).rejects.toThrow();
  });
});
