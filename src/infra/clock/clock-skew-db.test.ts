/**
 * The database-reference path, which is what a deployment on the local storage driver actually
 * uses. `@/config/env` validates at import time, so `STORAGE_DRIVER` must be set before the
 * module graph loads — keep this file free of static app imports.
 *
 * The regression these cover: the monitor used to probe only the object store and return early on
 * any other driver, so moving storage to `local` silently stopped skew measurement fleet-wide and
 * a replica running ~7h fast became invisible to `/readyz` while still minting deadlines its
 * peers judged.
 */
import { beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

process.env.STORAGE_DRIVER = 'local';

type ClockModule = typeof import('@/infra/clock/clock-skew');
let clock: ClockModule;

/** A fetch that would fail the test if the storage path were taken. */
const forbiddenFetch: typeof fetch = (() => {
  throw new Error('storage probe must not run on the local driver');
}) as unknown as typeof fetch;

const dbAnswering = (now: Date) => async () => [{ now }];

beforeAll(async () => {
  clock = await import('@/infra/clock/clock-skew');
});

beforeEach(() => {
  clock.__resetClockSkewForTests();
});

describe('dbEpochToDate', () => {
  /*
   * The conversion exists because `SELECT now()` could not be trusted. `now()` is `timestamptz`,
   * Prisma maps `DateTime` to `timestamp(3)` WITHOUT time zone, and `$queryRaw` handed back a
   * `Date` built from the LOCAL wall-clock digits labelled as UTC — measured at exactly +25200 s
   * on a `+07` box, i.e. the whole timezone offset, while `EXTRACT(EPOCH FROM now())` agreed to
   * the millisecond. Because this feeds `offsetMs`, the process believed it was 7h in the future
   * and nothing it persisted ever expired.
   *
   * These cover the conversion only; the SQL itself is not reachable from a unit test, which is
   * exactly why the bug survived — every case below passed against the broken query too.
   */
  it('converts float8 seconds to the same instant', () => {
    const ms = 1_800_000_000_123;
    expect(clock.dbEpochToDate(ms / 1000)?.getTime()).toBe(ms);
  });

  it('accepts the string an uncast numeric column returns', () => {
    // `EXTRACT` without `::float8` yields `numeric`, which drivers hand back as a string.
    expect(clock.dbEpochToDate('1800000000.123')?.getTime()).toBe(1_800_000_000_123);
  });

  it('rejects nullish and unparseable values rather than producing an Invalid Date', () => {
    // A `new Date(NaN)` here would be adopted as the offset and poison every persisted deadline,
    // so these must return null and let the caller record a failed probe.
    for (const bad of [undefined, null, '', 'not-a-number', Number.NaN, Infinity]) {
      expect(clock.dbEpochToDate(bad)).toBeNull();
    }
  });
});

describe('refreshClockOffset without an object store', () => {
  it('measures against the database instead of giving up', async () => {
    const dbNow = new Date(Date.now() + 7 * 3_600_000);

    const offset = await clock.refreshClockOffset(forbiddenFetch, dbAnswering(dbNow));

    // The exact skew seen in production: this node is seven hours behind the shared clock.
    expect(offset).not.toBeNull();
    expect(Math.round((offset as number) / 1000)).toBeCloseTo(7 * 3600, -1);
    expect(clock.hasMeasuredClockOffset()).toBe(true);
  });

  it('reports a fast node as a negative offset', async () => {
    const dbNow = new Date(Date.now() - 7 * 3_600_000);

    const offset = await clock.refreshClockOffset(forbiddenFetch, dbAnswering(dbNow));

    expect(Math.round((offset as number) / 1000)).toBeCloseTo(-7 * 3600, -1);
  });

  it('shifts getSharedNow onto the shared clock, so both replicas agree', async () => {
    const dbNow = new Date(Date.now() + 7 * 3_600_000);
    await clock.refreshClockOffset(forbiddenFetch, dbAnswering(dbNow));

    // Within a second of the database's clock, not this process's.
    expect(Math.abs(clock.getSharedNow().getTime() - dbNow.getTime())).toBeLessThan(1_000);
  });

  it('fails open when the database cannot be reached', async () => {
    const failing = async () => {
      throw new Error('ECONNREFUSED');
    };

    await expect(clock.refreshClockOffset(forbiddenFetch, failing)).resolves.toBeNull();
    expect(clock.hasMeasuredClockOffset()).toBe(false);
  });

  it('counts an empty or malformed result as a failed probe, not as zero skew', async () => {
    await expect(clock.refreshClockOffset(forbiddenFetch, async () => [])).resolves.toBeNull();
    expect(clock.hasMeasuredClockOffset()).toBe(false);
  });
});
