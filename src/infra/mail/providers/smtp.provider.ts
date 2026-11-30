import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { env } from '@/config/env';
import type { EmailMessage, MailProvider, SendResult } from '@/infra/mail/mail.interface';

/**
 * SMTP via nodemailer.
 *
 * Two jobs. It is the local-development path — point it at a Mailhog container
 * (`SMTP_HOST=localhost`, `SMTP_PORT=1025`, `SMTP_SECURE=false`) and every template
 * renders in a real mail client, which is the only way to catch the layout bugs the
 * `console` provider hides. And it is the proof the adapter boundary is real: if the
 * same call sites deliver through both SES and SMTP with nothing but an env change,
 * the abstraction holds.
 */
export class SmtpMailProvider implements MailProvider {
  readonly driver = 'smtp' as const;

  constructor(private readonly transporter: Transporter = createTransport()) {}

  async send(message: EmailMessage): Promise<SendResult> {
    const info = (await this.transporter.sendMail({
      from: message.from ?? env.mailDefaultFrom,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      replyTo: message.replyTo ?? env.MAIL_REPLY_TO,
      subject: message.subject,
      text: message.text,
      html: message.html,
      attachments: message.attachments?.map((a) => ({
        filename: a.filename,
        content: a.content,
        contentType: a.contentType,
      })),
    })) as { messageId?: string };

    return {
      provider: this.driver,
      ...(info?.messageId ? { providerMessageId: info.messageId } : {}),
    };
  }
}

function createTransport(): Transporter {
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    // `secure` means implicit TLS on connect (port 465). Port 587 uses STARTTLS, which
    // nodemailer negotiates on its own with secure=false — the two are not a mismatch.
    secure: env.SMTP_SECURE,
    ...(env.SMTP_USER && env.SMTP_PASS
      ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }
      : {}),
  });
}
