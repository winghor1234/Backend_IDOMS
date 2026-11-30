/**
 * The provider boundary. Everything above it (templates, i18n, the service) is
 * transport-agnostic; everything below it knows exactly one wire protocol.
 *
 * Modelled on `src/infra/storage/storage.interface.ts` — same `readonly driver`
 * discriminant, same lazy-singleton factory in `index.ts` — because swapping a mail
 * provider is the same shape of problem as swapping local ⇄ S3, and the codebase
 * should only have one answer to it.
 *
 * Adding SendGrid/Postmark/etc. is a new file under `providers/` plus one member of
 * `MailDriver`. No caller changes, because no caller ever names a provider.
 */

/** Every transport this service can speak. `MAIL_PROVIDER` selects one. */
export type MailDriver = 'console' | 'ses' | 'smtp' | 'resend';

export interface EmailAttachment {
  filename: string;
  /** Raw bytes, or a string for text payloads (CSV, .ics). */
  content: Buffer | string;
  /** Defaults to `application/octet-stream` when omitted. */
  contentType?: string;
}

/**
 * A fully-rendered message. Nothing below this point knows about templates, locales
 * or NAFRI domain objects — by the time a message reaches a provider it is just
 * headers plus two bodies.
 */
export interface EmailMessage {
  to: string | string[];
  /** Defaults to `env.mailDefaultFrom`. */
  from?: string;
  cc?: string[];
  bcc?: string[];
  /** Defaults to `env.MAIL_REPLY_TO` when set. */
  replyTo?: string;
  subject: string;
  html: string;
  /**
   * The plain-text alternative. NOT optional: a text/plain part is what keeps a
   * transactional message out of spam filters, and it is the only body the `console`
   * provider prints.
   */
  text: string;
  attachments?: EmailAttachment[];
  /**
   * Provider-side labels for analytics / suppression (SES `EmailTags`, Resend `tags`).
   * Dropped by providers that have no equivalent — never load-bearing.
   */
  tags?: Record<string, string>;
}

export interface SendResult {
  provider: MailDriver;
  /**
   * The From the transport actually used, which is `message.from` only when a caller set
   * one — otherwise it is the transport's own default, resolved from the platform notify
   * config. Reported so the send history shows what the reader saw rather than what the
   * caller asked for.
   */
  sender?: string;
  /**
   * The RENDERED subject line. Composed inside the send, so it does not exist producer-side
   * for anything but `generic` — reporting it back is the only way the send history can show
   * what the reader actually saw in their inbox.
   */
  subject?: string;
  /**
   * The provider's own id for the accepted message, when it returns one. Logged so a
   * bounce in the SES console can be traced back to the request that sent it.
   * `console` has none.
   */
  providerMessageId?: string;
}

/**
 * One method, on purpose. A provider accepts a rendered message and reports whether
 * the REMOTE ACCEPTED IT — not whether it was delivered. Nothing here can promise
 * delivery, and a provider that returns normally without sending (the `console` one)
 * must be the deliberate, named exception rather than a silent failure mode.
 */
export interface MailProvider {
  readonly driver: MailDriver;
  send(message: EmailMessage): Promise<SendResult>;
}

/** Normalize `to` for providers that only accept arrays. */
export function toRecipients(to: string | string[]): string[] {
  return Array.isArray(to) ? to : [to];
}
