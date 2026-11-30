import type { Prisma } from '@/generated/prisma/client';
import { env } from '@/config/env';
import type { EmailMessage, SendResult } from '@/infra/mail/mail.interface';
import type { RenderedTemplate } from '@/infra/mail/templates/layout';
import * as inlineMail from '@/infra/mail/mail.service';
import type { TxScope } from '@/infra/prisma/transaction';
import { makeLocaleSource, resolveLocale, type ResolveLocaleInput } from './locale';
import { publishNotification, type PublishResult } from './notify.publisher';

/**
 * The mail API every feature module uses — same function names, same input shapes as the
 * inline `mail.service` it replaces, so the nine call sites change their IMPORT and nothing
 * else.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * WHAT CHANGED, AND WHAT DELIBERATELY DID NOT
 *
 *   These functions no longer send. They resolve a locale, seal a payload and commit an
 *   outbox row; a worker in another process does the sending, possibly minutes later, and
 *   certainly after this request has been answered.
 *
 *   The per-caller failure policy the old service documented is therefore GONE, and its
 *   absence is the point. Forgot-password swallowed to avoid an account-existence oracle,
 *   an invite logged and handed back a usable link rather than roll back a created org, an
 *   email change stayed staged so it could be retried — every one of those was a way of
 *   coping with a provider that could fail mid-request. There is no provider on this side
 *   of the queue any more. A committed row IS the delivery guarantee, so there is nothing
 *   left for a caller to cope with, and every existing try/catch simply becomes dead weight
 *   that still compiles.
 *
 *   What these DO still throw is a Postgres failure on the outbox insert — which is the
 *   same failure that was about to fail the caller's own transaction anyway.
 * ─────────────────────────────────────────────────────────────────────────────────────
 *
 * `NOTIFY_QUEUE=false` routes straight back to `mail.service`, unchanged, so the flag is a
 * real switch rather than a migration. When it is deleted, so is every `inlineMail` branch
 * below — and with them the last import of `src/infra/mail/`.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * THE SECOND ARGUMENT — writing the outbox row atomically with the business change
 *
 *   `sendUserInvite`, `sendPasswordReset`, `sendEmailChangeVerification` and
 *   `sendEmailChangedNotice` take an optional `SendOptions`: `{ tx, afterCommit }` from
 *   `withTransaction`, so the outbox INSERT happens inside the caller's own transaction
 *   (via `publishNotification(..., { tx })`) instead of after it. Roll the transaction
 *   back and the row never existed — "the invite row exists but the email doesn't" is
 *   what this closes.
 *
 *   `NOTIFY_QUEUE=false` has no outbox and no relay, so a `tx` there has nothing to join
 *   — sending inline INSIDE the transaction would put an SMTP round-trip on the lock and
 *   mail a rollback. Instead the inline send is DEFERRED to `afterCommit`, which only
 *   runs once `$transaction` has actually returned. Either way, a caller that passes
 *   `{ tx, afterCommit }` gets the same guarantee: nothing is promised to a recipient
 *   for a change that didn't happen.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

/**
 * `{ tx, afterCommit }` from `withTransaction`, or nothing — a plain object literal
 * satisfies neither arm on its own, which is deliberate: half of the pair without the
 * other is a caller that can join a transaction but not defer its side effect, or vice
 * versa, and both are bugs.
 */
export type SendOptions =
  | { tx: Prisma.TransactionClient; afterCommit: TxScope['afterCommit'] }
  | { tx?: undefined; afterCommit?: undefined };

/**
 * What a queued send hands back.
 *
 * NOT `SendResult`: that carries `provider` and `providerMessageId`, and an enqueued message
 * has neither yet. Callers that ignore the return — eight of the nine — are unaffected; the
 * one that reads it is meant to break here rather than silently report a provider id that
 * was never assigned. `messageId` is what replaces it, and it is also the outbox key, the
 * BullMQ job id and the usage dedupe key, so it is the only handle anything needs.
 */
export interface QueuedSend {
  messageId: string;
  /** False means the relay will publish it shortly — never that anything was lost. */
  enqueued: boolean;
  /** True only for the deferred-inline case below: NOTIFY_QUEUE is off and `tx` was
   *  supplied, so there is no outbox row and no BullMQ job — `messageId` is a
   *  placeholder, and the actual send runs later inside `afterCommit`. */
  deferred?: boolean;
}

function queued(result: PublishResult): QueuedSend {
  return { messageId: result.messageId, enqueued: result.enqueued };
}

/** Nothing to track yet: see `QueuedSend.deferred`. */
const DEFERRED_INLINE_SEND: QueuedSend = { messageId: 'deferred-inline', enqueued: false, deferred: true };

/**
 * Shared by the four transaction-aware wrappers: NOTIFY_QUEUE off + no `tx` sends
 * inline right now (today's behavior, unchanged); NOTIFY_QUEUE off + a `tx` defers the
 * same inline send to `afterCommit` instead of running it inside the transaction. The
 * queued (NOTIFY_QUEUE on) path never calls this — it always has an outbox to write to.
 */
function inlineNowOrDeferred<T>(options: SendOptions, send: () => Promise<T>): Promise<T | QueuedSend> {
  if (!options.tx) return send();
  options.afterCommit(async () => {
    await send();
  });
  return Promise.resolve(DEFERRED_INLINE_SEND);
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

export async function sendUserInvite(
  input: SendUserInviteInput,
  options: SendOptions = {},
): Promise<QueuedSend | SendResult> {
  if (!env.NOTIFY_QUEUE) return inlineNowOrDeferred(options, () => inlineMail.sendUserInvite(input));
  const { locale, timeZone } = await resolveLocale(input, options.tx && makeLocaleSource(options.tx));
  return queued(
    await publishNotification(
      {
        channel: 'EMAIL',
        locale,
        timeZone,
        organizationId: input.organizationId ?? null,
        userId: input.userId ?? null,
        payload: {
          type: 'invite',
          to: input.to,
          inviteUrl: input.inviteUrl,
          organizationName: input.organizationName,
          invitedByName: input.invitedByName ?? null,
          expiresAt: input.expiresAt.toISOString(),
          ...(input.isOwner === undefined ? {} : { isOwner: input.isOwner }),
        },
      },
      { tx: options.tx },
    ),
  );
}

export interface SendPasswordResetInput extends LocaleContext {
  to: string;
  resetUrl: string;
  expiresAt: Date;
}

export async function sendPasswordReset(
  input: SendPasswordResetInput,
  options: SendOptions = {},
): Promise<QueuedSend | SendResult> {
  if (!env.NOTIFY_QUEUE) return inlineNowOrDeferred(options, () => inlineMail.sendPasswordReset(input));
  const { locale, timeZone } = await resolveLocale(input, options.tx && makeLocaleSource(options.tx));
  return queued(
    await publishNotification(
      {
        channel: 'EMAIL',
        locale,
        timeZone,
        organizationId: input.organizationId ?? null,
        userId: input.userId ?? null,
        payload: {
          type: 'password-reset',
          to: input.to,
          resetUrl: input.resetUrl,
          expiresAt: input.expiresAt.toISOString(),
        },
      },
      { tx: options.tx },
    ),
  );
}

export interface SendEmailChangeVerificationInput extends LocaleContext {
  to: string;
  verifyUrl: string;
}

export async function sendEmailChangeVerification(
  input: SendEmailChangeVerificationInput,
  options: SendOptions = {},
): Promise<QueuedSend | SendResult> {
  if (!env.NOTIFY_QUEUE)
    return inlineNowOrDeferred(options, () => inlineMail.sendEmailChangeVerification(input));
  const { locale, timeZone } = await resolveLocale(input, options.tx && makeLocaleSource(options.tx));
  return queued(
    await publishNotification(
      {
        channel: 'EMAIL',
        locale,
        timeZone,
        organizationId: input.organizationId ?? null,
        userId: input.userId ?? null,
        payload: { type: 'email-change-verify', to: input.to, verifyUrl: input.verifyUrl },
      },
      { tx: options.tx },
    ),
  );
}

export interface SendEmailChangedNoticeInput extends LocaleContext {
  to: string;
  newEmail: string;
}

export async function sendEmailChangedNotice(
  input: SendEmailChangedNoticeInput,
  options: SendOptions = {},
): Promise<QueuedSend | SendResult> {
  if (!env.NOTIFY_QUEUE)
    return inlineNowOrDeferred(options, () => inlineMail.sendEmailChangedNotice(input));
  const { locale, timeZone } = await resolveLocale(input, options.tx && makeLocaleSource(options.tx));
  return queued(
    await publishNotification(
      {
        channel: 'EMAIL',
        locale,
        timeZone,
        organizationId: input.organizationId ?? null,
        userId: input.userId ?? null,
        payload: { type: 'email-changed-notice', to: input.to, newEmail: input.newEmail },
      },
      { tx: options.tx },
    ),
  );
}

export interface SendGenericInput extends LocaleContext {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
}

/**
 * A fully pre-rendered message. Prefer a typed payload — this bypasses the worker's layout,
 * so anything sent through it skips the shared shell by construction.
 */
export async function sendGeneric(input: SendGenericInput): Promise<QueuedSend> {
  const { locale, timeZone } = await resolveLocale(input);
  return queued(
    await publishNotification({
      channel: 'EMAIL',
      locale,
      timeZone,
      organizationId: input.organizationId ?? null,
      userId: input.userId ?? null,
      payload: {
        type: 'generic',
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
      },
    }),
  );
}

/**
 * Pre-rendered send, kept for `email-tests.service.ts`.
 *
 * Rendering stays backend-side here ONLY for the platform-admin test/preview screen, which
 * needs the exact bytes to show the operator. Real sends must use a typed payload above and
 * let the worker render — that is what keeps templates and locales in one place.
 */
export interface SendTemplatedInput extends LocaleContext {
  to: string | string[];
  templateId: string;
  rendered: RenderedTemplate;
  attachments?: EmailMessage['attachments'];
  tags?: Record<string, string>;
  replyTo?: string;
}

export async function sendTemplated(input: SendTemplatedInput): Promise<QueuedSend | SendResult> {
  if (!env.NOTIFY_QUEUE) {
    const { locale } = await resolveLocale(input);
    return inlineMail.sendTemplated({ ...input, locale });
  }
  return sendGeneric({
    ...input,
    subject: input.rendered.subject,
    html: input.rendered.html,
    text: input.rendered.text,
  });
}
