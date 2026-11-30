/**
 * `@/config/env` validates at import time, so the S3 settings `refreshClockOffset` requires must
 * be in place BEFORE the module graph loads — hence the dynamic import in `beforeAll`. Keep this
 * file free of static app imports or the env below arrives too late.
 */
import { beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';

process.env.STORAGE_DRIVER = 's3';
process.env.S3_ENDPOINT_URL = 'https://acct123.r2.cloudflarestorage.com';
process.env.S3_BUCKET = 'nafri';
process.env.AWS_ACCESS_KEY_ID = 'test-key';
process.env.AWS_SECRET_ACCESS_KEY = 'test-secret';

type ClockModule = typeof import('@/infra/clock/clock-skew');
let clock: ClockModule;
let logger: (typeof import('@/config/logger'))['logger'];

/** A fetch that answers with only the headers we care about. */
const respondingWith = (headers: Record<string, string>, status = 200): typeof fetch =>
  (async () => new Response(null, { status, headers })) as unknown as typeof fetch;

beforeAll(async () => {
  clock = await import('@/infra/clock/clock-skew');
  ({ logger } = await import('@/config/logger'));
});

beforeEach(() => {
  clock.__resetClockSkewForTests();
  jest.restoreAllMocks();
});

describe('refreshClockOffset', () => {
  it('learns a positive offset when the store is ahead of us', async () => {
    const serverDate = new Date(Date.now() + 3_600_000);
    const offset = await clock.refreshClockOffset(
      respondingWith({ date: serverDate.toUTCString() }),
    );

    expect(offset).not.toBeNull();
    expect(Math.abs((offset as number) - 3_600_000)).toBeLessThan(2_000);
  });

  // The production case: this node's clock ran ~7h fast, so the correction is negative.
  it('learns a negative offset when our clock is fast', async () => {
    const serverDate = new Date(Date.now() - 7 * 3_600_000);
    const offset = await clock.refreshClockOffset(
      respondingWith({ date: serverDate.toUTCString() }),
    );

    expect(Math.abs((offset as number) + 7 * 3_600_000)).toBeLessThan(2_000);
    expect(clock.hasMeasuredClockOffset()).toBe(true);
  });

  it('shifts getCorrectedNow by the learned offset', async () => {
    const serverDate = new Date(Date.now() - 7 * 3_600_000);
    await clock.refreshClockOffset(respondingWith({ date: serverDate.toUTCString() }));

    expect(Math.abs(clock.getCorrectedNow().getTime() - serverDate.getTime())).toBeLessThan(2_000);
  });

  // An unauthenticated HEAD against R2 answers 401/403 and still carries `Date` — that is a
  // perfectly good measurement, and treating it as a failure would leave us permanently at 0.
  it('measures from a non-2xx response', async () => {
    const serverDate = new Date(Date.now() + 60_000);
    const offset = await clock.refreshClockOffset(
      respondingWith({ date: serverDate.toUTCString() }, 403),
    );

    expect(offset).not.toBeNull();
    expect(Math.abs((offset as number) - 60_000)).toBeLessThan(2_000);
  });
});

describe('refreshClockOffset fails open', () => {
  const failing = (async () => {
    throw new Error('network down');
  }) as unknown as typeof fetch;

  it('returns null and does not throw when the probe fails', async () => {
    await expect(clock.refreshClockOffset(failing)).resolves.toBeNull();
    expect(clock.getClockOffsetMs()).toBe(0);
  });

  it('keeps the last known offset when a later probe fails', async () => {
    const serverDate = new Date(Date.now() - 7 * 3_600_000);
    const learned = await clock.refreshClockOffset(
      respondingWith({ date: serverDate.toUTCString() }),
    );

    await clock.refreshClockOffset(failing);

    expect(clock.getClockOffsetMs()).toBe(learned);
    expect(clock.hasMeasuredClockOffset()).toBe(true);
  });

  it.each([
    ['a missing Date header', {}],
    ['an unparseable Date header', { date: 'not-a-date' }],
  ])('returns null on %s', async (_label, headers) => {
    await expect(clock.refreshClockOffset(respondingWith(headers))).resolves.toBeNull();
    expect(clock.hasMeasuredClockOffset()).toBe(false);
  });
});

/**
 * The probe fails open, so one failure is a non-event — and a dev laptop that sleeps overnight
 * produces one every 5 minutes forever. Warning on each (with a stack) buried the case that
 * actually matters: the store has been unreachable long enough for the offset to go stale.
 */
describe('refreshClockOffset failure logging', () => {
  const dnsFailure = (async () => {
    const err = new TypeError('fetch failed');
    (err as { cause?: unknown }).cause = Object.assign(new Error('getaddrinfo ENOTFOUND acct123'), {
      code: 'ENOTFOUND',
    });
    throw err;
  }) as unknown as typeof fetch;

  it('stays at debug for a transient failure', async () => {
    const warn = jest.spyOn(logger, 'warn').mockReturnValue();
    const debug = jest.spyOn(logger, 'debug').mockReturnValue();

    await clock.refreshClockOffset(dnsFailure);

    expect(warn).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledTimes(1);
    // The reason, not the stack — every offline machine throws the same `fetch failed` TypeError.
    expect(debug.mock.calls[0]?.[0]).toMatchObject({
      reason: 'ENOTFOUND',
      consecutive_failures: 1,
    });
  });

  it('warns once — not once per probe — when the outage persists', async () => {
    const warn = jest.spyOn(logger, 'warn').mockReturnValue();
    jest.spyOn(logger, 'debug').mockReturnValue();

    for (let i = 0; i < 6; i += 1) await clock.refreshClockOffset(dnsFailure);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ consecutive_failures: 3 });
  });

  it('reports recovery and re-arms the warning for the next outage', async () => {
    const warn = jest.spyOn(logger, 'warn').mockReturnValue();
    const info = jest.spyOn(logger, 'info').mockReturnValue();
    jest.spyOn(logger, 'debug').mockReturnValue();
    const ok = respondingWith({ date: new Date().toUTCString() });

    for (let i = 0; i < 3; i += 1) await clock.refreshClockOffset(dnsFailure);
    await clock.refreshClockOffset(ok);
    for (let i = 0; i < 3; i += 1) await clock.refreshClockOffset(dnsFailure);

    expect(info).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('counts a useless Date header as a failed probe', async () => {
    const debug = jest.spyOn(logger, 'debug').mockReturnValue();

    await clock.refreshClockOffset(respondingWith({ date: 'not-a-date' }));

    expect(debug.mock.calls[0]?.[0]).toMatchObject({ reason: 'unparseable-date-header' });
  });
});
