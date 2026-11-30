import { MailRejectedError } from '@/common/errors';
import type { MailDriver } from '@/infra/mail/mail.interface';
import { toRecipients } from '@/infra/mail/mail.interface';
import { isTransient } from '@/infra/mail/retry';

/**
 * Was a failed send the CALLER'S fault, and what should they be told?
 *
 * `retry.ts` answers a neighbouring but different question — "is this worth another
 * attempt". The two are not complements and must not be folded together: a throttle is
 * transient AND client-attributable, a socket reset is neither. `isTransient` decides
 * whether we try again; this decides whether the person who made the request could have
 * prevented it, and therefore whether they get a 422 with a reason or a 500.
 *
 * Transient wins. Anything `isTransient` claims returns null here and keeps its existing
 * behaviour, which deliberately includes SES's daily-quota `LimitExceededException`:
 * that one is retried, and if it still fails the honest answer is a 429 rather than a
 * 422, which is a separate change. Better to leave it a 500 than to call a quota
 * exhaustion the caller's typo.
 *
 * Nothing here is SES-specific by design, even though SES is the only driver configured
 * today — the sniffed fields cover the three shapes the providers under `providers/`
 * actually throw.
 */

/** The loosely-typed union of what the providers throw. Nothing implements this. */
interface ProviderError {
  name?: unknown;
  message?: unknown;
  /** AWS SDK v3: the service's own verdict on who is to blame. */
  $fault?: unknown;
  $metadata?: { httpStatusCode?: unknown };
  /** Resend, and anything else carrying an HTTP status on the error. */
  statusCode?: unknown;
  status?: unknown;
  /** nodemailer: the numeric SMTP reply code. */
  responseCode?: unknown;
}

/**
 * A provider message can be long — the Resend driver embeds 300 characters of response
 * body — and this one ends up in a toast. Cap it rather than letting a wall of JSON
 * through.
 */
const MAX_REASON_LENGTH = 400;

function firstNumber(...values: unknown[]): number | undefined {
  for (const v of values) if (typeof v === 'number' && Number.isFinite(v)) return v;
  return undefined;
}

function isClientFault(e: ProviderError): boolean {
  // Trust the AWS SDK's own tag first. It is the service's verdict, and it is right about
  // cases where a status code alone is ambiguous.
  if (e.$fault === 'client') return true;

  const http = firstNumber(e.$metadata?.httpStatusCode, e.statusCode, e.status);
  if (http !== undefined) return http >= 400 && http < 500;

  // SMTP inverts the convention: a 5xx reply is the PERMANENT refusal ("no such mailbox",
  // "relay access denied") and 4xx means "try later" — which `isTransient` has already
  // taken. So here 5xx, and only 5xx, is the caller's problem.
  const smtp = firstNumber(e.responseCode);
  if (smtp !== undefined) return smtp >= 500 && smtp < 600;

  return false;
}

function readReason(e: ProviderError): string {
  const message = typeof e.message === 'string' ? e.message.trim() : '';
  const name = typeof e.name === 'string' ? e.name.trim() : '';
  const reason = message || name;
  if (!reason) return 'the provider gave no reason';
  return reason.length > MAX_REASON_LENGTH ? `${reason.slice(0, MAX_REASON_LENGTH)}…` : reason;
}

/**
 * Translate a provider failure into a `MailRejectedError`, or return null to leave the
 * original error alone. Null means "not attributable to the caller" — a provider outage,
 * a bad credential on our side, a bug — all of which should stay a 500.
 */
export function asMailRejection(
  err: unknown,
  driver: MailDriver,
  to: string | string[],
): MailRejectedError | null {
  if (err == null || typeof err !== 'object') return null;
  if (isTransient(err)) return null;

  const e = err as ProviderError;
  if (!isClientFault(e)) return null;

  const reason = readReason(e);
  const rejection = new MailRejectedError(`The email provider rejected this message: ${reason}`, {
    provider: driver,
    reason,
    recipients: toRecipients(to),
  });
  // The full provider error is already logged at error level by `mail.service`, but
  // keeping it as `cause` means anything that catches this can still reach the stack.
  return Object.assign(rejection, { cause: err });
}
