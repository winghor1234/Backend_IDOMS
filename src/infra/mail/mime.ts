// The `/index.js` is load-bearing, not noise. `nodemailer/lib/mail-composer` is a DIRECTORY,
// and Node's ESM resolver refuses directory imports — this package is `"type": "module"` and
// the build is plain `tsc` + `tsc-alias` with no bundler, so whatever is written here is what
// Node resolves at runtime. `moduleResolution: "Bundler"` in tsconfig type-checks the bare
// directory form happily, so the mistake compiles clean and only dies at boot, as
// ERR_UNSUPPORTED_DIR_IMPORT, taking every pod with it. Safe to point at the file directly:
// nodemailer has no `exports` map, so the subpath is not export-restricted.
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { env } from '@/config/env';
import type { EmailMessage } from '@/infra/mail/mail.interface';

/**
 * Render an `EmailMessage` to a raw RFC-5322 MIME buffer.
 *
 * This exists for SES. `SendEmailCommand` has two content shapes, and the obvious one
 * — `Content.Simple` — **cannot carry attachments at all**. Since the interface
 * promises attachments, SES has to go through `Content.Raw`, which means composing the
 * MIME ourselves.
 *
 * `MailComposer` is nodemailer's own composer, already installed for the SMTP provider,
 * so this costs no extra dependency. It handles the parts that are tedious and easy to
 * get subtly wrong: multipart/alternative for text+html, base64 for binary
 * attachments, and RFC-2047 encoding of non-ASCII headers — which matters here, since a
 * Lao or Chinese subject line is the normal case, not an edge one.
 */
export async function buildRawMime(message: EmailMessage): Promise<Buffer> {
  const composer = new MailComposer({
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
  });

  return await composer.compile().build();
}
