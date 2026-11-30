import { logger } from '@/config/logger';

/**
 * Retry for mail sends. There is no generic retry helper in this codebase — the only
 * other backoff lives inside BullMQ's config (`DELIVERY_JOB_OPTIONS` in `notify.contract.ts`)
 * and `pg-broker.ts`, so this mirrors their vocabulary rather than inventing a third.
 *
 * The important half is `isTransient`. Retrying a PERMANENT failure is worse than not
 * retrying at all: a rejected recipient or a bad credential is still rejected three
 * attempts later, and all the retries buy is a request that hangs for the full backoff
 * before failing the same way. So the default is DON'T retry, and only errors we can
 * positively identify as transient get another go.
 */

/** Attempts INCLUDING the first. 3 = one send plus two retries. */
const DEFAULT_MAX_ATTEMPTS = 3;
let maxAttemptsDefault = DEFAULT_MAX_ATTEMPTS;

/**
 * Lower the in-process retry budget. The EMAIL WORKER sets this to 1 at boot.
 *
 * Two retry mechanisms stacked is not twice as reliable, it is a multiplication: BullMQ
 * already gives a job 5 attempts, so leaving this at 3 would be up to 15 provider calls for
 * one message. Worse, the inner loop would swallow the transient failures the circuit
 * breaker counts, so the breaker would never open during the outage it exists for.
 *
 * The API process leaves this alone — with no queue behind it, the in-process retry IS its
 * only retry.
 */
export function setDefaultMaxAttempts(attempts: number): void {
  maxAttemptsDefault = Math.max(1, Math.trunc(attempts));
}

export function getDefaultMaxAttempts(): number {
  return maxAttemptsDefault;
}
const FIRST_BACKOFF_MS = 200;
/** Full jitter, so N replicas retrying a throttled provider don't resynchronize. */
const JITTER_RATIO = 0.5;

/**
 * SES/SMTP/HTTP failures worth a second attempt: throttling, provider-side 5xx, and
 * the usual socket casualties. Everything else — `MessageRejected`, an unverified
 * sending identity, a malformed address, bad credentials — is permanent.
 */
export function isTransient(err: unknown): boolean {
  if (err == null || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown; $metadata?: { httpStatusCode?: number } };

  const status = e.$metadata?.httpStatusCode;
  if (typeof status === 'number' && status >= 500) return true;
  if (status === 429) return true;

  const name = typeof e.name === 'string' ? e.name : '';
  if (
    name === 'ThrottlingException' ||
    name === 'TooManyRequestsException' ||
    name === 'LimitExceededException' ||
    name === 'RequestTimeout' ||
    name === 'TimeoutError'
  ) {
    return true;
  }

  const code = typeof e.code === 'string' ? e.code : '';
  return (
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'EPIPE' ||
    code === 'EAI_AGAIN' ||
    code === 'ESOCKET' ||
    code === 'ECONNECTION'
  );
}

/** Exponential with full jitter: attempt 1 -> ~200ms, attempt 2 -> ~400ms. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = FIRST_BACKOFF_MS * 2 ** (attempt - 1);
  return Math.round(base * (1 - JITTER_RATIO + JITTER_RATIO * random()));
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run `fn`, retrying only transient failures. `label` is what shows up in the log line
 * so a retry storm names the provider that caused it.
 */
export async function withRetry<T>(
  label: string,
  fn: () => Promise<T>,
  opts: { maxAttempts?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? maxAttemptsDefault;
  const sleep = opts.sleep ?? delay;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isTransient(err)) throw err;
      const wait = backoffMs(attempt);
      logger.warn(
        { err, label, attempt, maxAttempts, wait },
        'mail: transient send failure, retrying',
      );
      await sleep(wait);
    }
  }
  throw lastErr;
}
