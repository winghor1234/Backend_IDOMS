import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { env } from '@/config/env';
import type { EmailMessage, MailProvider, SendResult } from '@/infra/mail/mail.interface';
import { toRecipients } from '@/infra/mail/mail.interface';
import { buildRawMime } from '@/infra/mail/mime';

/**
 * Amazon SES via the v2 API (`@aws-sdk/client-sesv2` — NOT `@aws-sdk/client-ses`,
 * which is the legacy v1 surface).
 *
 * Always `Content.Raw`, never `Content.Simple`: simple send cannot carry attachments,
 * and this provider has to honour the whole `EmailMessage` shape, not the easy half of
 * it. `buildRawMime` explains the rest.
 *
 * ⚠ CREDENTIALS. This deliberately does NOT read `AWS_ACCESS_KEY_ID` /
 * `AWS_SECRET_ACCESS_KEY`. In this backend those hold **Cloudflare R2** keys, used with
 * `S3_ENDPOINT_URL` when `STORAGE_DRIVER=s3`; handing them to SES gets a 403 on every
 * send, and the failure reads like a permissions problem rather than a mixed-up
 * credential. SES gets its own `SES_ACCESS_KEY_ID` / `SES_SECRET_ACCESS_KEY`, and when
 * those are absent the `credentials` field is OMITTED ENTIRELY so the default AWS
 * chain (IAM role / IRSA) applies — which is what a k8s deploy should be using.
 */
export class SesMailProvider implements MailProvider {
  readonly driver = 'ses' as const;

  /**
   * Injected with a default, matching how every service in this codebase is wired
   * (`new UsersService(repo)`). Lets a test pass a fake client instead of reaching for
   * `jest.mock` on an ESM module, which this jest config makes awkward.
   */
  constructor(private readonly client: SESv2Client = createSesClient()) {}

  async send(message: EmailMessage): Promise<SendResult> {
    const raw = await buildRawMime({
      ...message,
      from: message.from ?? env.SES_FROM_EMAIL ?? env.mailDefaultFrom,
    });

    const res = await this.client.send(
      new SendEmailCommand({
        // Envelope recipients still have to be listed even for a raw send; the headers
        // inside the MIME are what the RECIPIENT sees, this is what SES delivers to.
        Destination: {
          ToAddresses: toRecipients(message.to),
          ...(message.cc?.length ? { CcAddresses: message.cc } : {}),
          ...(message.bcc?.length ? { BccAddresses: message.bcc } : {}),
        },
        Content: { Raw: { Data: raw } },
        ...(env.SES_CONFIGURATION_SET ? { ConfigurationSetName: env.SES_CONFIGURATION_SET } : {}),
        ...(message.tags
          ? {
              EmailTags: Object.entries(message.tags).map(([Name, Value]) => ({ Name, Value })),
            }
          : {}),
      }),
    );

    return {
      provider: this.driver,
      ...(res.MessageId ? { providerMessageId: res.MessageId } : {}),
    };
  }
}

function createSesClient(): SESv2Client {
  const explicit =
    env.SES_ACCESS_KEY_ID && env.SES_SECRET_ACCESS_KEY
      ? {
          credentials: {
            accessKeyId: env.SES_ACCESS_KEY_ID,
            secretAccessKey: env.SES_SECRET_ACCESS_KEY,
          },
        }
      : {};
  return new SESv2Client({ region: env.SES_REGION, ...explicit });
}
