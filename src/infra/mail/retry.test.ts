import { jest } from '@jest/globals';
import { backoffMs, isTransient, withRetry } from '@/infra/mail/retry';

/**
 * The invariant worth pinning: a PERMANENT failure must not be retried. Retrying a
 * rejected recipient or a bad credential cannot succeed, and the only thing the extra
 * attempts buy is a request that hangs through the whole backoff before failing the
 * same way.
 */

function awsErr(name: string, httpStatusCode?: number): Error {
  return Object.assign(new Error(name), {
    name,
    ...(httpStatusCode ? { $metadata: { httpStatusCode } } : {}),
  });
}

describe('isTransient', () => {
  it('treats throttling and provider 5xx as transient', () => {
    expect(isTransient(awsErr('ThrottlingException'))).toBe(true);
    expect(isTransient(awsErr('TooManyRequestsException'))).toBe(true);
    expect(isTransient(awsErr('InternalFailure', 500))).toBe(true);
    expect(isTransient(awsErr('SlowDown', 429))).toBe(true);
    expect(isTransient(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))).toBe(true);
  });

  it('treats a rejected message or bad credential as PERMANENT', () => {
    // The whole point: SES answers 400 here, and no number of retries changes it.
    expect(isTransient(awsErr('MessageRejected', 400))).toBe(false);
    expect(isTransient(awsErr('AccessDeniedException', 403))).toBe(false);
    expect(isTransient(new Error('boom'))).toBe(false);
    expect(isTransient(null)).toBe(false);
    expect(isTransient('nope')).toBe(false);
  });
});

describe('backoffMs', () => {
  it('grows exponentially and stays inside the jitter band', () => {
    // random()=1 is the top of the band, random()=0 the bottom.
    expect(backoffMs(1, () => 1)).toBe(200);
    expect(backoffMs(2, () => 1)).toBe(400);
    expect(backoffMs(1, () => 0)).toBe(100);
    expect(backoffMs(3, () => 0)).toBe(400);
  });
});

describe('withRetry', () => {
  const noSleep = async () => {};

  it('returns the first success without sleeping', async () => {
    const fn = jest.fn(async () => 'ok');
    await expect(withRetry('t', fn, { sleep: noSleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries a transient failure and succeeds on a later attempt', async () => {
    let calls = 0;
    const fn = jest.fn(async () => {
      calls += 1;
      if (calls < 3) throw awsErr('ThrottlingException');
      return 'ok';
    });
    await expect(withRetry('t', fn, { sleep: noSleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('does NOT retry a permanent failure', async () => {
    const fn = jest.fn(async () => {
      throw awsErr('MessageRejected', 400);
    });
    await expect(withRetry('t', fn, { sleep: noSleep })).rejects.toThrow('MessageRejected');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('gives up after maxAttempts and rethrows the last error', async () => {
    const fn = jest.fn(async () => {
      throw awsErr('ThrottlingException');
    });
    await expect(withRetry('t', fn, { sleep: noSleep, maxAttempts: 2 })).rejects.toThrow(
      'ThrottlingException',
    );
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
