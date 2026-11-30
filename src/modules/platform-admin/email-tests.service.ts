import { randomBytes } from 'node:crypto';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { BadRequestError, ConflictError } from '@/common/errors';
import { env } from '@/config/env';
import { notifyConfigRepository } from '@/modules/platform-admin/notify-config.repository';
import { getMailProvider } from '@/infra/mail';
import type { MailProvider } from '@/infra/mail/mail.interface';
import { MAIL_LOCALES, type MailLocale, defaultLocale } from '@/infra/mail/i18n';
import { buildInviteUrl } from '@/infra/notify/links/invite-link';
import { buildResetUrl } from '@/infra/notify/links/reset-link';
import { buildVerifyEmailChangeUrl } from '@/infra/notify/links/verify-email-change-link';
import { sendTemplated } from '@/infra/notify/notify.email';
import { callNotifyWorker } from '@/infra/notify/worker-client';
import { INVITE_TTL_MS } from '@/config/constants';
import { renderEmailChangeVerify } from '@/infra/mail/templates/email-change-verify';
import { renderEmailChangedNotice } from '@/infra/mail/templates/email-changed-notice';
import { renderInvite } from '@/infra/mail/templates/invite';
import type { RenderedTemplate } from '@/infra/mail/templates/layout';
import { renderPasswordReset } from '@/infra/mail/templates/password-reset';
import type {
  EmailTestSendInput,
  EmailTestVars,
  PreviewableTemplateId,
} from '@/modules/platform-admin/platform-admin.schema';

/**
 * Rendering and delivering the platform's transactional emails on demand, so a staffer
 * can see what an invite actually looks like in Lao before a customer does.
 *
 * Two things this deliberately is NOT:
 *
 * 1. **Not a template editor.** It renders the SAME functions the real send path calls, so
 *    a preview that looks right proves the real message is right. Nothing has its own copy
 *    of the markup — the moment it did, the tool would start lying.
 *
 *    Which process that is moved with the queue. With `NOTIFY_QUEUE` on this is a thin
 *    proxy onto the email worker's `/internal/render`, because the worker is what reaches
 *    an inbox; with it off it renders `renderInvite` and friends in this process, which is
 *    then still the truth. Both branches keep the same promise — they just follow it to
 *    wherever the sending now happens.
 *
 * 2. **Not a way to put an arbitrary link in a message from our own domain.** Every URL
 *    is minted HERE from the real link builders with a throwaway token; the caller cannot
 *    supply one. A staff-gated endpoint that accepted `invite_url` would be a phishing
 *    generator wearing an internal-tool badge, and platform staff is a wide enough group
 *    that "they're trusted" is not the control we want standing between us and that.
 *
 * Sends go through `sendTemplated()` rather than a provider call, so a test send inherits
 * the retry policy, the single `mail: sent` log line, and usage metering exactly as a real
 * one does. Metering is passed `organizationId: null`: a staff test is the platform's own
 * traffic and must not land on a tenant's bill.
 */

/**
 * Why `custom` needs the queue. Written once because it is both an error message and a
 * catalogue `unsupported_reason`, and the two disagreeing is how a staffer ends up
 * debugging the wrong thing.
 */
const CUSTOM_QUEUE_ONLY =
  'The custom message renders in the email worker, so it needs NOTIFY_QUEUE=true. ' +
  'The built-in templates still work with the queue off.';

/**
 * Tokens are minted per render and are not redeemable — nothing writes them to the
 * database. The `EMAILTEST` prefix is so a token that turns up in a log or a support
 * screenshot is instantly identifiable as ours rather than a leaked live grant.
 */
function throwawayToken(): string {
  return `EMAILTEST-${randomBytes(16).toString('hex')}`;
}

/**
 * The ONE place a preview default is written down.
 *
 * Two consumers read this: the catalogue advertises them so the console can prefill its
 * form, and `render()` falls back to them when a caller omits a var. They used to be two
 * separate sets of literals, which meant the same request rendered differently depending
 * on whether the console had filled the form in yet — an invite previewed with a 72-hour
 * expiry from `render()` while the form beside it said 168. Anything production defines a
 * constant for is derived from that constant rather than retyped.
 */
const DEFAULTS = {
  organization_name: 'NAFRI Demo Organization',
  invited_by_name: 'Souksavanh P.',
  is_owner: false,
  /** Real invitations live 7 days; real reset grants live RESET_TOKEN_EXPIRE_HOURS. */
  invite_expires_in_hours: INVITE_TTL_MS / 3_600_000,
  reset_expires_in_hours: env.resetTtlSec / 3_600,
  time_zone: 'Asia/Vientiane',
  new_email: 'new.address@example.com',
  custom_subject: 'NAFRI test message',
  custom_body:
    'This is a test message sent from the NAFRI platform console.\n\n' +
    'If you are reading it, delivery is working.',
  custom_wrap: true,
  custom_body_is_html: false,
} as const;

/** `expires_in_hours` from the caller, resolved against now. */
function expiresAt(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

/** One field the console renders an input for. Mirrors the template's own input type. */
export interface EmailTestField {
  name: string;
  /**
   * `multiline` is `string` plus a hint: render a textarea. A composed body typed into a
   * single-line input is unreadable by the third line.
   */
  type: 'string' | 'multiline' | 'boolean' | 'number' | 'email';
  required: boolean;
  /** Prefilled in the console so the form is useful before anything is typed. */
  default: string | boolean | number | null;
  help?: string;
}

export interface EmailTestTemplate {
  id: string;
  name: string;
  /** Where the markup lives, so the console can point a reader at the source. */
  source: string;
  /** What triggers this message in production. */
  trigger: string;
  supported: boolean;
  /** Present only when `supported` is false. */
  unsupported_reason?: string;
  attachments: boolean;
  fields: EmailTestField[];
}

/**
 * Rendered once at module load. The field lists exist so the console does not keep its
 * own copy of what each template needs — that duplicate is precisely what drifts.
 */
const TEMPLATES: EmailTestTemplate[] = [
  {
    id: 'invite',
    name: 'User invitation',
    source: 'src/infra/mail/templates/invite.ts',
    trigger: "Membership created with credential 'invite', and every resend.",
    supported: true,
    attachments: false,
    fields: [
      {
        name: 'organization_name',
        type: 'string',
        required: true,
        default: DEFAULTS.organization_name,
      },
      {
        name: 'invited_by_name',
        type: 'string',
        required: false,
        default: DEFAULTS.invited_by_name,
        help: 'Blank falls back to the impersonal phrasing.',
      },
      {
        name: 'is_owner',
        type: 'boolean',
        required: false,
        default: DEFAULTS.is_owner,
        help: 'Owner invites read "set up" rather than "join" — different subject and heading.',
      },
      {
        name: 'expires_in_hours',
        type: 'number',
        required: false,
        default: DEFAULTS.invite_expires_in_hours,
        help: 'Defaults to the real invitation lifetime.',
      },
      {
        name: 'time_zone',
        type: 'string',
        required: false,
        default: DEFAULTS.time_zone,
        help: 'IANA zone the expiry line is formatted in — the org\u2019s, so the reader sees their own clock.',
      },
    ],
  },
  {
    id: 'password-reset',
    name: 'Password reset',
    source: 'src/infra/mail/templates/password-reset.ts',
    trigger:
      'Self-service forgot-password, admin-issued reset, and the staff console reset. Names ' +
      'no account and no organization by design — it can land in the wrong inbox.',
    supported: true,
    attachments: false,
    fields: [
      {
        name: 'expires_in_hours',
        type: 'number',
        required: false,
        default: DEFAULTS.reset_expires_in_hours,
        help: 'Defaults to RESET_TOKEN_EXPIRE_HOURS on this server.',
      },
      {
        name: 'time_zone',
        type: 'string',
        required: false,
        default: DEFAULTS.time_zone,
        help: 'IANA zone the expiry line is formatted in.',
      },
    ],
  },
  {
    id: 'email-change-verify',
    name: 'Email change — verify',
    source: 'src/infra/mail/templates/email-change-verify.ts',
    trigger: 'Sent to the NEW address when a user requests an email change.',
    supported: true,
    attachments: false,
    // Every string in this template is a constant; the 24h window is fixed in me.service.
    fields: [],
  },
  {
    id: 'email-changed-notice',
    name: 'Email change — notice',
    source: 'src/infra/mail/templates/email-changed-notice.ts',
    trigger: 'Sent to the OLD address when a user requests an email change.',
    supported: true,
    attachments: false,
    fields: [
      {
        name: 'new_email',
        type: 'email',
        required: true,
        default: DEFAULTS.new_email,
        help: 'Carries no link at all — a button in a takeover warning is the shape of a lure.',
      },
    ],
  },
  {
    id: 'custom',
    name: 'Custom message',
    source: 'src/infra/mail/templates/custom.ts',
    trigger:
      'Nothing sends this by itself. It exists so a staffer can check delivery, rendering ' +
      'or one specific mailbox without triggering a real invite.',
    supported: true,
    attachments: false,
    fields: [
      {
        name: 'subject',
        type: 'string',
        required: true,
        default: DEFAULTS.custom_subject,
      },
      {
        name: 'body',
        type: 'multiline',
        required: true,
        default: DEFAULTS.custom_body,
        help: 'A blank line starts a new paragraph.',
      },
      {
        name: 'wrap',
        type: 'boolean',
        required: false,
        default: DEFAULTS.custom_wrap,
        help: 'Off sends the body bare — no header, no footer, nothing of ours to blame.',
      },
      {
        name: 'body_is_html',
        type: 'boolean',
        required: false,
        default: DEFAULTS.custom_body_is_html,
        help: 'Off escapes the body, so pasted markup shows as text instead of rendering.',
      },
    ],
  },
];

export interface EmailTestCatalogue {
  provider: {
    driver: string;
    /** False on the `console` driver, which logs and sends nothing. */
    delivers: boolean;
    default_from: string;
  };
  locales: readonly MailLocale[];
  default_locale: MailLocale;
  templates: EmailTestTemplate[];
}

/**
 * The public shape of a render, declared HERE rather than imported from
 * `@/infra/mail/templates/layout`.
 *
 * Structurally identical, but this signature has to outlive that module: step 5 of the
 * cutover deletes `src/infra/mail/`, and a return type that pointed into it would make the
 * deletion a compile error in a file that is meant to survive.
 */
export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

// ── the worker seam ────────────────────────────────────────────────────────────────────

/**
 * Preview and the catalogue both come from the email worker — whichever process SENDS owns
 * the preview. The call itself lives in `@/infra/notify/worker-client`, shared with the
 * notification-settings screens, so both reach for the same 503 and the same
 * "check <ENV_VAR>" wording.
 */
function callWorker<T>(path: string, init?: RequestInit): Promise<T> {
  return callNotifyWorker<T>('email', path, init);
}

/**
 * The two lifetimes the PRODUCER owns and the worker can only guess at.
 *
 * The worker mints no tokens, so its catalogue ships production's numbers as constants.
 * This server knows the real ones — `INVITE_TTL_MS` and whatever `RESET_TOKEN_EXPIRE_HOURS`
 * is set to on THIS deployment — so it corrects them on the way through. Without this a
 * staging box with a 1-hour reset window would advertise 12.
 *
 * Since the merge the worker runs the same image off the same ConfigMap, so in practice the
 * two agree and this overlay is a no-op. It stays because nothing ENFORCES that: the worker
 * is a separate Deployment with its own env, and a divergence there would otherwise show up
 * as a support screen quietly quoting the wrong expiry.
 */
function overlayProducerTtls(catalogue: EmailTestCatalogue): EmailTestCatalogue {
  const corrected: Record<string, number> = {
    invite: DEFAULTS.invite_expires_in_hours,
    'password-reset': DEFAULTS.reset_expires_in_hours,
  };
  return {
    ...catalogue,
    templates: catalogue.templates.map((template) => {
      const ttl = corrected[template.id];
      if (ttl === undefined) return template;
      return {
        ...template,
        fields: template.fields.map((field) =>
          field.name === 'expires_in_hours' ? { ...field, default: ttl } : field,
        ),
      };
    }),
  };
}

/**
 * Who a COMPOSED message may be addressed to.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * THIS IS THE CONTROL THAT REPLACES THE URL BAN, FOR THIS ONE TEMPLATE
 *
 *   Every other template mints its own links precisely so this endpoint cannot be used to
 *   send an arbitrary URL from our own sending domain. That guarantee is structural, and
 *   it cannot hold for a composer: the body IS the caller's content, links and all.
 *
 *   So the control moves from WHAT may be sent to WHO it may be sent to. A staffer can
 *   write anything they like to themselves, to a colleague, or to a domain the platform
 *   has deliberately allowlisted — and nothing at all to a stranger. Platform staff is a
 *   wide enough group that "they are trusted" should not be the only thing standing
 *   between us and a lure with our own headers on it.
 *
 *   The four fixed templates are NOT restricted: their content is not caller-controlled,
 *   so the 5-recipient cap remains the whole of their limit.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */
export async function assertComposedRecipients(to: string[]): Promise<void> {
  const [staff, config] = await Promise.all([
    notifyConfigRepository.findPlatformStaffEmails(),
    notifyConfigRepository.findConfig(),
  ]);
  const domains = (config?.test_recipient_domains ?? []).map((domain) =>
    domain.trim().toLowerCase(),
  );

  const refused = to.filter((address) => {
    const normalized = address.trim().toLowerCase();
    if (staff.has(normalized)) return false;
    // `endsWith('.' + domain)` and not a bare suffix check: `evilexample.org` must not pass
    // because `example.org` is allowed.
    const at = normalized.lastIndexOf('@');
    const host = at === -1 ? '' : normalized.slice(at + 1);
    return !domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
  });

  if (refused.length === 0) return;

  // `BadRequestError`, NOT `ValidationError`, and the difference is not cosmetic: for a
  // ValidationError `errorHandler` sends `appErr.details` as the wire `detail` and throws
  // the MESSAGE away, so a carefully worded sentence with no details array arrives as
  // `{"code":"validation_error"}` and nothing else. Verified against the running server.
  //
  // It also has to be a 4xx at all: the handler replaces the detail of every response at
  // status >= 500 with "Internal server error", so an operator would never learn a rule
  // had been applied.
  throw new BadRequestError(
    'A custom message can only be sent to platform staff or an allowlisted domain. ' +
      `Refused: ${refused.join(', ')}. ` +
      'Add a domain under Notification settings → Email to widen this.',
  );
}

export class EmailTestsService {
  /**
   * The provider is injected as a getter with a default, the same shape `SesMailProvider`
   * uses for its client: it lets a test supply a fake driver instead of reaching for
   * `jest.mock` on an ESM module, which this jest config makes awkward. It is a getter
   * rather than an instance because `getMailProvider()` memoizes at first call, and
   * resolving it in this constructor would pin the driver at import time.
   *
   * Only the INLINE branch reads it. With the queue on, the driver is the worker's to
   * report — see `catalogue()`.
   */
  constructor(private readonly provider: () => MailProvider = getMailProvider) {}

  /**
   * What the console needs to build its form, in one call: the templates, their fields,
   * the locale set, and which driver is actually configured.
   *
   * The provider is reported but NOT selectable. With the queue on it is read from the
   * worker, because that is the process which now owns the transport — this server
   * reporting its own `MAIL_PROVIDER` would describe a driver that sends nothing, and would
   * keep describing it after step 5 deletes that config. With the queue off it is read
   * locally, because then the inline path really is the sender.
   */
  async catalogue(): Promise<EmailTestCatalogue> {
    if (env.NOTIFY_QUEUE) {
      return overlayProducerTtls(await callWorker<EmailTestCatalogue>('/internal/templates'));
    }

    const driver = this.provider().driver;
    return {
      provider: {
        driver,
        delivers: driver !== 'console',
        default_from: env.mailDefaultFrom,
      },
      locales: MAIL_LOCALES,
      default_locale: defaultLocale(),
      // `custom` lives only in the worker — see `renderInline`. Reported as unsupported
      // rather than hidden, so the reason is on screen instead of the template silently
      // not being there.
      templates: TEMPLATES.map((template) =>
        template.id === 'custom'
          ? { ...template, supported: false, unsupported_reason: CUSTOM_QUEUE_ONLY }
          : template,
      ),
    };
  }

  /**
   * Render without sending.
   *
   * ────────────────────────────────────────────────────────────────────────────────────
   * WITH THE QUEUE ON, THIS RENDERS IN THE WORKER. That is the whole point of the seam.
   *
   *   A preview is only worth having if it proves what actually lands in an inbox, and
   *   under the queue the process that renders what lands is the email worker.
   *
   *   The original reason was drift: the worker was a separate repo with a FORKED template
   *   tree, so rendering here proved a different copy. That is gone — the worker is a second
   *   entrypoint on this image and imports these very files. What remains is still enough to
   *   keep the seam: the worker resolves its own transport, brand name and From address
   *   through `platform_notify_config`, so its render is the one carrying the settings that
   *   will actually be on the message.
   * ────────────────────────────────────────────────────────────────────────────────────
   *
   * The inline branch below is the same rollback `notify.email.ts` keeps, and it goes at
   * step 5 with the rest of `src/infra/mail/`. Until then it is also the cheap way to
   * compare old output against new.
   */
  async render(
    templateId: PreviewableTemplateId,
    locale: MailLocale,
    vars: EmailTestVars,
  ): Promise<RenderedEmail> {
    if (env.NOTIFY_QUEUE) {
      // The expiry is resolved HERE even though the worker has a fallback, so the rendered
      // message and the form beside it always agree — the worker's constant is a guess at
      // this deployment's configuration, and `overlayProducerTtls` already corrected the
      // form with the real number.
      const withTtl: EmailTestVars =
        vars.expires_in_hours === undefined && templateId !== 'email-changed-notice'
          ? {
              ...vars,
              expires_in_hours:
                templateId === 'invite'
                  ? DEFAULTS.invite_expires_in_hours
                  : DEFAULTS.reset_expires_in_hours,
            }
          : vars;

      return callWorker<RenderedEmail>('/internal/render', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ template_id: templateId, locale, vars: withTtl }),
      });
    }

    return this.renderInline(templateId, locale, vars);
  }

  /**
   * The pre-queue path, unchanged. Deleted at step 5 together with the templates it calls.
   */
  private renderInline(
    templateId: PreviewableTemplateId,
    locale: MailLocale,
    vars: EmailTestVars,
  ): RenderedTemplate {
    switch (templateId) {
      case 'invite':
        return renderInvite({
          locale,
          inviteUrl: buildInviteUrl(throwawayToken()),
          organizationName: vars.organization_name ?? DEFAULTS.organization_name,
          invitedByName: vars.invited_by_name ?? DEFAULTS.invited_by_name,
          isOwner: vars.is_owner ?? DEFAULTS.is_owner,
          expiresAt: expiresAt(vars.expires_in_hours ?? DEFAULTS.invite_expires_in_hours),
          timeZone: vars.time_zone ?? DEFAULTS.time_zone,
        });
      case 'password-reset':
        return renderPasswordReset({
          locale,
          resetUrl: buildResetUrl(throwawayToken()),
          expiresAt: expiresAt(vars.expires_in_hours ?? DEFAULTS.reset_expires_in_hours),
          timeZone: vars.time_zone ?? DEFAULTS.time_zone,
        });
      case 'email-change-verify':
        return renderEmailChangeVerify({
          locale,
          verifyUrl: buildVerifyEmailChangeUrl(throwawayToken()),
        });
      case 'email-changed-notice':
        return renderEmailChangedNotice({
          locale,
          newEmail: vars.new_email ?? DEFAULTS.new_email,
        });
      case 'custom':
        // Deliberately not forked into `src/infra/mail/`. The two mail trees are already
        // hand-copied and have drifted silently once (the worker's `formatExpiry` was
        // pinned to Lao, so every non-Lao expiry line carried a Lao month name). A fifth
        // copy would add drift surface to a path that exists only to be deleted at cutover
        // step 5. `sendGeneric` is queue-only for the same kind of reason; this joins it.
        throw new ConflictError(CUSTOM_QUEUE_ONLY);
      default: {
        // Unreachable for anything the zod enum accepts; exists so adding a member to
        // EMAIL_TEST_TEMPLATE_IDS without a case here is a compile error.
        const exhaustive: never = templateId;
        throw new Error(`Unsupported email test template: ${String(exhaustive)}`);
      }
    }
  }

  /**
   * Render and actually hand it to the configured provider.
   *
   * `organizationId: null` on purpose — see the class docblock. The `email_test` tag rides
   * along to the provider so a message that turns up in an SES bounce report can be told
   * apart from a real invite without guessing from the subject.
   */
  async send(input: EmailTestSendInput): Promise<{
    template_id: string;
    locale: MailLocale;
    to: string[];
    provider: string;
    provider_message_id: string | null;
    /**
     * The outbox handle, when the send was queued. Null on the inline path.
     *
     * This is what replaces synchronous feedback: a queued test send has no provider verdict
     * yet, so the operator gets a key to look the outcome up with instead of a result that
     * would have to be invented.
     */
    message_id: string | null;
    delivers: boolean;
    subject: string;
  }> {
    if (input.template_id === 'custom') await assertComposedRecipients(input.to);

    const rendered = await this.render(input.template_id, input.locale, input.vars);
    const result = await sendTemplated({
      to: input.to,
      templateId: input.template_id,
      locale: input.locale,
      rendered,
      tags: { email_test: 'true' },
      organizationId: null,
    });
    // Two shapes, because there are two paths. Queued: no provider has seen the message yet,
    // so `provider_message_id` stays null and `message_id` is the handle. Inline: unchanged.
    const queued = 'messageId' in result;

    // Audited, where a templated send never used to be. With a composer in play "who sent
    // what, to whom" stops being answerable from the templates alone — the outbox row for
    // a test is an ordinary `generic` row, and the audit entry is the only place the
    // staffer's name is attached to it.
    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.NOTIFICATION_MESSAGE,
      entityLabel: `${input.template_id} → ${input.to.join(', ')}`,
      severity: AuditSeverity.NOTICE,
      // A staff test is the platform's own traffic; attributing it to a tenant would put
      // somebody else's name on an action they did not take. Same rule as the metering.
      organizationId: null,
      changes: [
        { field: 'template', from: null, to: input.template_id },
        { field: 'locale', from: null, to: input.locale },
        { field: 'subject', from: null, to: rendered.subject },
      ],
    });

    return {
      template_id: input.template_id,
      locale: input.locale,
      to: input.to,
      provider: queued ? 'queue' : result.provider,
      provider_message_id: queued ? null : (result.providerMessageId ?? null),
      message_id: queued ? result.messageId : null,
      // `delivers` keeps its name and gets a STRONGER meaning: durably accepted, rather than
      // "the provider took it". The console-provider caveat it was written for does not apply
      // to a queued send — the worker decides the provider, and it is never `console` in prod.
      delivers: queued ? true : result.provider !== 'console',
      subject: rendered.subject,
    };
  }
}

export const emailTestsService = new EmailTestsService();
