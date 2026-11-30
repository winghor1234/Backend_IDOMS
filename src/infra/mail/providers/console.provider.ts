import { env } from '@/config/env';
import { logger } from '@/config/logger';
import type { EmailMessage, MailProvider, SendResult } from '@/infra/mail/mail.interface';

/**
 * Logs instead of sending. The dev default, and the reason a developer can click an
 * invite link without owning a mailbox.
 *
 * Two things this must keep doing, both inherited from the provider it replaces:
 *
 * 1. It RESOLVES rather than throwing. Callers report `emailed: true` off a successful
 *    return, so under this provider that flag means "the mailer accepted it", not
 *    "it was delivered" — which `platform-admin.types.ts` already documents.
 * 2. It prints `text`, which contains the magic link, so the link is clickable from
 *    the terminal.
 *
 * ⚠ The field is `mail_body`, NOT `body`. `logger.ts` configures pino-pretty with
 * `ignore: 'pid,hostname,…,body'`, so the previous implementation's `body:` field was
 * silently swallowed in dev and the link never actually appeared — the one thing this
 * provider exists to do. Any rename here has to stay off that ignore list.
 *
 * Withheld in production for the opposite reason: pino's `redact` covers `*.token` and
 * `body.token`, but not a token embedded mid-sentence in a log message. Production
 * should never be on this provider anyway — but it is today, so the guard is not
 * hypothetical.
 */
export class ConsoleMailProvider implements MailProvider {
  readonly driver = 'console' as const;

  async send(message: EmailMessage): Promise<SendResult> {
    logger.info(
      {
        to: message.to,
        subject: message.subject,
        // The link lives in here. Withheld in prod — see the note above.
        ...(env.isProd ? {} : { mail_body: message.text }),
        ...(message.attachments?.length ? { attachments: message.attachments.length } : {}),
      },
      `Email (console provider): ${message.subject}`,
    );
    return { provider: this.driver };
  }
}
