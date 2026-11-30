import { env } from '@/config/env';
import type { EmailMessage, MailProvider, SendResult } from '@/infra/mail/mail.interface';
import { toRecipients } from '@/infra/mail/mail.interface';

/**
 * Resend over its HTTP API. A port of the implementation this module replaced — plain
 * `fetch`, deliberately no SDK — kept because it is the only provider here that has
 * ever actually delivered a message, and dropping a working transport during a
 * refactor is how a migration turns into an outage.
 *
 * Still THROWS on a non-2xx, same as before. A provider that warns-and-returns reports
 * success to a caller that then records `emailed: true`.
 */
export class ResendMailProvider implements MailProvider {
  readonly driver = 'resend' as const;

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async send(message: EmailMessage): Promise<SendResult> {
    if (!env.RESEND_API_KEY) {
      throw new Error('MAIL_PROVIDER=resend but RESEND_API_KEY is not set');
    }

    const res = await this.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: message.from ?? env.mailDefaultFrom,
        to: toRecipients(message.to),
        ...(message.cc?.length ? { cc: message.cc } : {}),
        ...(message.bcc?.length ? { bcc: message.bcc } : {}),
        ...((message.replyTo ?? env.MAIL_REPLY_TO)
          ? { reply_to: message.replyTo ?? env.MAIL_REPLY_TO }
          : {}),
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.filename,
                content: Buffer.isBuffer(a.content)
                  ? a.content.toString('base64')
                  : Buffer.from(a.content, 'utf8').toString('base64'),
              })),
            }
          : {}),
        ...(message.tags
          ? { tags: Object.entries(message.tags).map(([name, value]) => ({ name, value })) }
          : {}),
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      // `statusCode` is attached, not just interpolated into the message: `retry.ts` and
      // `rejection.ts` both classify by reading a numeric status off the error, and a 4xx
      // that only says so in prose is indistinguishable from a provider outage — it would
      // be retried pointlessly and then reported as a 500.
      throw Object.assign(new Error(`Resend send failed (${res.status}): ${body.slice(0, 300)}`), {
        statusCode: res.status,
      });
    }

    const json = (await res.json().catch(() => ({}))) as { id?: string };
    return { provider: this.driver, ...(json?.id ? { providerMessageId: json.id } : {}) };
  }
}
