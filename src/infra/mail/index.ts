import { env } from '@/config/env';
import type { MailProvider } from '@/infra/mail/mail.interface';
import { ConsoleMailProvider } from '@/infra/mail/providers/console.provider';
import { ResendMailProvider } from '@/infra/mail/providers/resend.provider';
import { SesMailProvider } from '@/infra/mail/providers/ses.provider';
import { SmtpMailProvider } from '@/infra/mail/providers/smtp.provider';

let instance: MailProvider | null = null;

/**
 * Build the provider named by `MAIL_PROVIDER` (falling back to the legacy
 * `EMAIL_PROVIDER`); reused thereafter. Same lazy-singleton shape as `getStorage()`.
 *
 * Misconfiguration is already caught at BOOT by the `superRefine` in `config/env.ts` —
 * `ses` without a from-address, `smtp` without a host, `resend` without a key all fail
 * `process.exit(1)` with a readable message. The `default` branch below is therefore
 * unreachable for any value zod accepts, and exists only so adding a member to
 * `MailDriver` without adding a case here is a compile error rather than a silent
 * fallback to `console`.
 */
export function getMailProvider(): MailProvider {
  if (!instance) {
    switch (env.mailProvider) {
      case 'ses':
        instance = new SesMailProvider();
        break;
      case 'smtp':
        instance = new SmtpMailProvider();
        break;
      case 'resend':
        instance = new ResendMailProvider();
        break;
      case 'console':
        instance = new ConsoleMailProvider();
        break;
      default: {
        const exhaustive: never = env.mailProvider;
        throw new Error(`Unsupported MAIL_PROVIDER: ${String(exhaustive)}`);
      }
    }
  }
  return instance;
}

/** Test seam: drop the memoized provider so the next call re-reads env. */
export function resetMailProvider(): void {
  instance = null;
}

export * from '@/infra/mail/mail.interface';
