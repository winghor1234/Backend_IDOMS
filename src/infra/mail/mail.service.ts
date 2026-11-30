import { logger } from '@/config/logger';
import { getMailProvider } from '@/infra/mail';
import type { MailProvider } from '@/infra/mail/mail.interface';
import type { EmailMessage, SendResult } from '@/infra/mail/mail.interface';
import type { MailLocale } from '@/infra/mail/i18n';
import type { ResolveLocaleInput } from '@/infra/notify/locale';
import { resolveLocale } from '@/infra/notify/locale';
import { asMailRejection } from '@/infra/mail/rejection';
import { withRetry } from '@/infra/mail/retry';
import { renderEmailChangedNotice } from '@/infra/mail/templates/email-changed-notice';
import { renderEmailChangeVerify } from '@/infra/mail/templates/email-change-verify';
import { renderInvite } from '@/infra/mail/templates/invite';
import type { RenderedTemplate } from '@/infra/mail/templates/layout';
import { renderPasswordReset } from '@/infra/mail/templates/password-reset';

/**
 * The mail API every feature module uses. Nothing outside this file imports a provider,
 * a template or the i18n catalogue directly.
 *
 * Sending is SYNCHRONOUS (inline with the request), as it has always been. BullMQ is
 * already a dependency (`infra/notify/` is the queued path), but the point of the
 * `MailProvider` boundary is that moving to a queue later touches this file and nothing
 * above it.
 *
 * Failure policy is the CALLER'S, deliberately. Each of the nine call sites has a
 * different right answer — forgot-password must swallow to avoid an account-existence
 * oracle, an invite must log and still hand back a usable link rather than roll back a
 * created org, an email change must stay staged so it can be retried. So this layer
 * throws, and lets each caller keep the behaviour it already had.
 */

/**
 * Where email usage is reported, when something has registered to receive it.
 *
 * Registered rather than imported, matching `setStorageUsageSink` and the access library's
 * `setSessionStateReader`: `infra/` must not depend on `modules/`, and metering is a
 * module. Null in tests and in any process that never wires it, which makes the meter a
 * no-op rather than something every test has to stub.
 */
export interface MailUsageSink {
  onSend(input: {
    organizationId: bigint;
    outcome: 'SENT' | 'FAILED';
    kind: 'TRANSACTIONAL' | 'MARKETING';
    template: string;
  }): void;
}

let usageSink: MailUsageSink | null = null;

/**
 * Where `send()` gets its transport.
 *
 * The API process never touches this: the default resolves `MAIL_PROVIDER` out of `.env`,
 * exactly as before. The EMAIL WORKER installs its own at boot, because its provider can
 * additionally come from `platform_notify_config` — and because the From and Reply-To that
 * row carries have to reach the message, which is not something a provider reading `env`
 * could ever do.
 */
export interface MailTransport {
  provider: MailProvider;
  /** Overrides `env.mailDefaultFrom` when the resolver supplies one. */
  defaultFrom?: string | undefined;
  /** Overrides `env.MAIL_REPLY_TO` when the resolver supplies one. */
  replyTo?: string | undefined;
}

type MailTransportResolver = () => MailTransport | Promise<MailTransport>;

const envTransport: MailTransportResolver = () => ({ provider: getMailProvider() });
let transportResolver: MailTransportResolver = envTransport;

/** Pass null to restore the `.env`-only transport. */
export function setMailTransportResolver(resolver: MailTransportResolver | null): void {
  transportResolver = resolver ?? envTransport;
}

export function setMailUsageSink(sink: MailUsageSink | null): void {
  usageSink = sink;
}

/**
 * Report one send outcome. Never throws: on the failure path it runs just before the real
 * error is rethrown, and a metering bug there would replace a diagnosable provider error
 * with an unrelated one.
 */
function meter(
  organizationId: bigint | null | undefined,
  templateId: string,
  outcome: 'SENT' | 'FAILED',
): void {
  // Unattributed mail is not metered. Password resets and email-change verifications
  // genuinely belong to a person rather than a tenant, and counting them against whichever org
  // that person happens to belong to would put usage on an org that did not cause it.
  if (!usageSink || organizationId == null) return;
  try {
    // Everything this service sends today is transactional. `kind` exists so the split the
    // reports promise is real the day a campaign sender is added.
    usageSink.onSend({ organizationId, outcome, kind: 'TRANSACTIONAL', template: templateId });
  } catch {
    // Deliberately empty — see the docblock.
  }
}

/** Common tail on every send input: who it's for, so a locale can be resolved. */
interface LocaleContext extends ResolveLocaleInput {}

export interface SendUserInviteInput extends LocaleContext {
  to: string;
  inviteUrl: string;
  organizationName: string;
  invitedByName?: string | null;
  expiresAt: Date;
  isOwner?: boolean;
}

export async function sendUserInvite(input: SendUserInviteInput): Promise<SendResult> {
  const { locale, timeZone } = await resolveLocale(input);
  const rendered = renderInvite({
    locale,
    timeZone,
    inviteUrl: input.inviteUrl,
    organizationName: input.organizationName,
    invitedByName: input.invitedByName ?? null,
    expiresAt: input.expiresAt,
    ...(input.isOwner === undefined ? {} : { isOwner: input.isOwner }),
  });
  return dispatch('invite', locale, input.to, rendered, {}, input.organizationId);
}

export interface SendPasswordResetInput extends LocaleContext {
  to: string;
  resetUrl: string;
  expiresAt: Date;
}

export async function sendPasswordReset(input: SendPasswordResetInput): Promise<SendResult> {
  const { locale, timeZone } = await resolveLocale(input);
  const rendered = renderPasswordReset({
    locale,
    timeZone,
    resetUrl: input.resetUrl,
    expiresAt: input.expiresAt,
  });
  return dispatch('password-reset', locale, input.to, rendered, {}, input.organizationId);
}

export interface SendEmailChangeVerificationInput extends LocaleContext {
  to: string;
  verifyUrl: string;
}

export async function sendEmailChangeVerification(
  input: SendEmailChangeVerificationInput,
): Promise<SendResult> {
  const { locale } = await resolveLocale(input);
  const rendered = renderEmailChangeVerify({ locale, verifyUrl: input.verifyUrl });
  return dispatch('email-change-verify', locale, input.to, rendered, {}, input.organizationId);
}

export interface SendEmailChangedNoticeInput extends LocaleContext {
  to: string;
  newEmail: string;
}

export async function sendEmailChangedNotice(
  input: SendEmailChangedNoticeInput,
): Promise<SendResult> {
  const { locale } = await resolveLocale(input);
  const rendered = renderEmailChangedNotice({ locale, newEmail: input.newEmail });
  return dispatch('email-changed-notice', locale, input.to, rendered, {}, input.organizationId);
}

/**
 * The generic path. A new email type that fits the standard layout needs a template
 * function and one call to this — no provider code, no changes to the interface.
 * `sendReport(...)` with a PDF/CSV attachment would land here: pass `attachments` and
 * the SES raw-MIME path carries them.
 */
export interface SendTemplatedInput {
  to: string | string[];
  templateId: string;
  locale: MailLocale;
  rendered: RenderedTemplate;
  attachments?: EmailMessage['attachments'];
  tags?: Record<string, string>;
  replyTo?: string;
  /**
   * Which tenant to bill this send to. Optional because not every message has one — but
   * pass it whenever the mail is sent on an organization's behalf, or its usage silently
   * goes unmetered.
   */
  organizationId?: bigint | null;
}

export async function sendTemplated(input: SendTemplatedInput): Promise<SendResult> {
  return dispatch(
    input.templateId,
    input.locale,
    input.to,
    input.rendered,
    {
      ...(input.attachments ? { attachments: input.attachments } : {}),
      ...(input.tags ? { tags: input.tags } : {}),
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    },
    input.organizationId,
  );
}

/**
 * Escape hatch for a fully pre-rendered message. Prefer a template — this bypasses
 * the layout and the locale chain, so anything sent through it is unlocalized by
 * construction.
 */
export async function sendGeneric(message: EmailMessage): Promise<SendResult> {
  return send('generic', null, message);
}

// ── internals ────────────────────────────────────────────────────────────────

function dispatch(
  templateId: string,
  locale: MailLocale,
  to: string | string[],
  rendered: RenderedTemplate,
  extra: Partial<EmailMessage> = {},
  organizationId?: bigint | null,
): Promise<SendResult> {
  return send(
    templateId,
    locale,
    {
      to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      ...extra,
      tags: { template: templateId, locale, ...(extra.tags ?? {}) },
    },
    organizationId,
  );
}

/**
 * The single place a message reaches a provider. One log line per send, whatever the
 * template, so "did this invite go out" is answerable without knowing which module
 * asked.
 */
async function send(
  templateId: string,
  locale: MailLocale | null,
  message: EmailMessage,
  organizationId?: bigint | null,
): Promise<SendResult> {
  // Awaited ONLY when the resolver actually returns a promise, which is the worker's
  // database-backed one. The default env resolver stays synchronous so this path introduces
  // no extra microtask tick — callers that deliberately do not await a send (forgot-password
  // swallows it to avoid an account-existence oracle) are sensitive to exactly that.
  const pending = transportResolver();
  const { provider, defaultFrom, replyTo } = pending instanceof Promise ? await pending : pending;
  const startedAt = Date.now();

  // Resolved here rather than inside each provider: only this layer can see the platform
  // notify config, and a provider that defaults the From from `env` would silently ignore
  // the address an operator just typed into the settings screen.
  const from = message.from ?? defaultFrom;
  const outgoing: EmailMessage = {
    ...message,
    ...(from ? { from } : {}),
    ...(message.replyTo ?? replyTo ? { replyTo: message.replyTo ?? replyTo } : {}),
  };

  try {
    const sent = await withRetry(`mail:${provider.driver}:${templateId}`, () =>
      provider.send(outgoing),
    );
    // The provider's own answer wins when it has one — it knows what it actually put on the
    // wire. Otherwise fall back to what we asked for, which every provider here honours.
    const result: SendResult = {
      ...sent,
      subject: sent.subject ?? message.subject,
      ...(sent.sender ?? outgoing.from ? { sender: sent.sender ?? outgoing.from } : {}),
    };
    logger.info(
      {
        provider: provider.driver,
        template: templateId,
        locale,
        to: message.to,
        subject: message.subject,
        providerMessageId: result.providerMessageId,
        durationMs: Date.now() - startedAt,
      },
      'mail: sent',
    );
    // `SENT` means the provider ACCEPTED the message. It is not a delivery confirmation
    // and must never be reported as one — see EMAIL_SUBTYPES in the usage module for why
    // there is deliberately no DELIVERED/BOUNCED here.
    meter(organizationId, templateId, 'SENT');
    return result;
  } catch (err) {
    logger.error(
      {
        err,
        provider: provider.driver,
        template: templateId,
        locale,
        to: message.to,
        durationMs: Date.now() - startedAt,
      },
      'mail: send failed',
    );
    // Metered before the rethrow, so a provider outage reads as a failure spike rather
    // than a hole in the chart that looks like nobody sent anything.
    meter(organizationId, templateId, 'FAILED');
    // Still a throw, so the per-caller failure policy in the docblock above is untouched
    // — every caller that swallows today still swallows. All that changes is the TYPE:
    // a rejection the provider blames on the client becomes a 422 carrying its reason
    // instead of reaching the SPA as a bare 500. See `rejection.ts`.
    throw asMailRejection(err, provider.driver, message.to) ?? err;
  }
}
