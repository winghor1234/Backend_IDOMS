import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { clockSkewSeconds } from '@/common/middleware/metrics';

/**
 * Wall-clock skew between THIS process and the object store that validates our signatures.
 *
 * Why this exists: a SigV4 pre-signed URL embeds `X-Amz-Date` and is only honoured inside
 * `[X-Amz-Date, X-Amz-Date + X-Amz-Expires]`. That date comes from the signing process's own
 * clock, so a replica sitting on a drifted node mints URLs the store rejects with 403 while a
 * correctly-timed replica beside it mints working ones. With `replicas: 2` and
 * `sessionAffinity: None` that reaches a user as images which load on one refresh and break on
 * the next — which is exactly how this was found in production (one pod ~7h fast).
 *
 * The AWS SDK does not cover this on its own: `systemClockOffset` is applied by the
 * request-signing middleware for real API calls, but `SignatureV4.presign()` defaults
 * `signingDate` to a bare `new Date()` and so ignores the offset entirely. `s3.adapter.getUrl()`
 * therefore passes `getCorrectedNow()` explicitly — see the note there before "simplifying" it.
 *
 * The reference clock is the storage endpoint's own `Date` response header. It is already a hard
 * dependency, and it is the very clock that judges our signatures: agreeing with it matters more
 * than agreeing with UTC.
 */

/** `Date` headers carry whole seconds, so sub-second accuracy is neither available nor needed. */
const PROBE_TIMEOUT_MS = 5_000;
const REFRESH_INTERVAL_MS = 5 * 60_000;
/**
 * Consecutive failed probes tolerated before an operator should hear about it. Three is ~15
 * minutes of not reaching the store — long enough that the offset we sign with is going stale,
 * rather than a laptop that slept or a Wi-Fi handover that dropped one request.
 */
const FAILURES_BEFORE_WARN = 3;

let offsetMs = 0;
/** Distinguishes "measured, and it is 0" from "never successfully measured". */
let measured = false;
let timer: NodeJS.Timeout | null = null;
let consecutiveFailures = 0;
let lastSuccessMs: number | null = null;
/** One warning per outage, not one per probe. */
let outageReported = false;

/** Milliseconds to ADD to this process's clock to land on the storage endpoint's clock. */
export function getClockOffsetMs(): number {
  return offsetMs;
}

/** True once a probe has succeeded; readiness must not judge skew before then. */
export function hasMeasuredClockOffset(): boolean {
  return measured;
}

/** `new Date()` corrected onto the storage endpoint's clock. Use this for anything signed. */
export function getCorrectedNow(): Date {
  return new Date(Date.now() + offsetMs);
}

/**
 * `new Date()` corrected onto the clock every replica agrees on. Use this for any timestamp that
 * is PERSISTED and later judged — a deadline, an expiry, a heartbeat.
 *
 * The distinction that matters is not "signed vs unsigned", it is whether the comparison happens
 * in the same process that produced the value. Elapsed-time math inside one request (a long-poll
 * deadline, a retry budget) must keep using the raw clock: it never leaves the process, so skew
 * cancels out and correcting it would only add noise. A row written by one pod and read by
 * another has no such luxury — with `replicas: 2` and no session affinity, the writer and the
 * judge are a coin flip.
 */
export function getSharedNow(): Date {
  return new Date(Date.now() + offsetMs);
}

/**
 * A short, stable reason for a failed probe. The stack is worthless here: an offline machine, a
 * DNS blip and a Wi-Fi handover all raise the same `TypeError: fetch failed`, and the only part
 * that says anything is the `code` on its `cause`.
 */
function probeFailureReason(err: unknown): string {
  const cause = (err as { cause?: { code?: unknown } } | null)?.cause;
  const code = cause?.code ?? (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string') return code; // ENOTFOUND, EAI_AGAIN, ECONNREFUSED, ETIMEDOUT...
  if (err instanceof Error) {
    // `AbortSignal.timeout` rejects with a DOMException whose name carries more than its message.
    return err.name === 'TimeoutError' || err.name === 'AbortError' ? err.name : err.message;
  }
  return String(err);
}

/**
 * Record a probe that taught us nothing, and decide how loudly to say so.
 *
 * A single failure costs nothing — the probe fails open and we keep signing with the last known
 * offset — so logging each one at `warn` with a stack turned an offline dev machine into a wall
 * of identical noise, and trained everyone to skim past the one that mattered. Whisper at `debug`
 * until the store has been unreachable long enough for the offset to go stale, then say it ONCE,
 * and say it again on the way back up.
 */
function recordProbeFailure(reason: string): null {
  consecutiveFailures += 1;

  const details = {
    reason,
    consecutive_failures: consecutiveFailures,
    offset_seconds: measured ? Math.round(offsetMs / 1000) : null,
    offset_age_seconds:
      lastSuccessMs === null ? null : Math.round((Date.now() - lastSuccessMs) / 1000),
  };

  if (consecutiveFailures >= FAILURES_BEFORE_WARN && !outageReported) {
    outageReported = true;
    logger.warn(
      details,
      'clock: storage endpoint unreachable across repeated skew probes — ' +
        (measured
          ? 'pre-signed URLs keep using the last known offset, which is now ageing'
          : "the offset has never been measured, so pre-signed URLs carry this node's raw clock"),
    );
    return null;
  }

  logger.debug(details, 'clock: skew probe failed — keeping last known offset');
  return null;
}

/** One round trip against a reference clock. */
type Reading = { serverMs: number; sentAt: number; receivedAt: number };

/** Runs `SELECT now()`. Injectable so tests never need a database. */
export type DbNowQuery = () => Promise<{ now: Date }[]>;

/**
 * Seconds-since-epoch as a `Date`, however the driver chose to hand the number over.
 *
 * The `::float8` cast makes this a plain JS number, but an uncast `EXTRACT` yields `numeric`,
 * which drivers return as a string or a Decimal-like object; `Number(...)` covers all three.
 * Unparseable input returns `null` so the caller records a failed probe instead of adopting an
 * offset of `NaN` — which would silently poison every deadline the process writes.
 */
export function dbEpochToDate(value: unknown): Date | null {
  // Checked before the coercion, not after: `Number(null)` and `Number('')` are both 0, so a
  // NULL or empty column would otherwise read as 1970 — an offset ~56 years in the past, which
  // makes every persisted deadline expire the instant it is written. `Number.isFinite` cannot
  // catch it because 0 is perfectly finite.
  if (value === null || value === undefined || value === '') return null;
  const seconds = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(seconds)) return null;
  return new Date(seconds * 1000);
}

/**
 * The database's clock, read through Prisma.
 *
 * ⚠ Do NOT "simplify" this to `SELECT now()`. That is what it used to be, and it was wrong by a
 * full UTC offset: `now()` is `timestamptz`, Prisma maps `DateTime` to `timestamp(3)` WITHOUT
 * time zone, and `$queryRaw` hands back a `Date` built from the LOCAL wall-clock digits labelled
 * as UTC. Measured on a `+07` box: `SELECT now()` read 25200.0 s ahead of `Date.now()` while
 * `EXTRACT(EPOCH FROM now())` agreed to the millisecond. Because this feeds `offsetMs`, the
 * effect was a process that believed it was seven hours in the future — so no persisted deadline
 * ever expired, and a 15-minute pairing code lived 7h15m.
 *
 * The same confusion in the other direction: `WHERE ts_col < now()` made every freshly created
 * row look expired seven hours before it was created.
 *
 * An epoch number sidesteps the whole question: it is an absolute instant with no date mapping
 * for a driver to get wrong. The unit tests inject `DbNowQuery`, so nothing below is exercised by
 * them — that is precisely why it drifted, and why it must stay obvious rather than clever.
 */
const defaultDbNow: DbNowQuery = async () => {
  // Imported lazily so this module stays free of a load-time dependency on the Prisma client.
  const { prisma } = await import('@/infra/prisma');
  const rows = await prisma.$queryRaw<{ epoch_seconds: unknown }[]>`
    SELECT EXTRACT(EPOCH FROM now())::float8 AS epoch_seconds`;
  const now = dbEpochToDate(rows[0]?.epoch_seconds);
  // An empty array is already the "taught us nothing" signal the caller understands.
  return now === null ? [] : [{ now }];
};

/** Whether the object store can act as the reference clock in this deployment. */
function storageProbeAvailable(): boolean {
  return env.STORAGE_DRIVER === 's3' && !!env.S3_ENDPOINT_URL;
}

/**
 * A non-2xx response is a perfectly good measurement — an unauthenticated HEAD against R2 answers
 * 401/403 and still carries `Date`. Only a thrown request or a bad header counts as a failure.
 */
async function probeStorageClock(fetchImpl: typeof fetch): Promise<Reading | null> {
  const sentAt = Date.now();
  const res = await fetchImpl(env.S3_ENDPOINT_URL as string, {
    method: 'HEAD',
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  const receivedAt = Date.now();

  const header = res.headers.get('date');
  if (!header) return recordProbeFailure('missing-date-header');
  const serverMs = Date.parse(header);
  if (Number.isNaN(serverMs)) return recordProbeFailure('unparseable-date-header');
  return { serverMs, sentAt, receivedAt };
}

async function probeDatabaseClock(queryNow: DbNowQuery): Promise<Reading | null> {
  const sentAt = Date.now();
  const rows = await queryNow();
  const receivedAt = Date.now();

  const value = rows[0]?.now;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    return recordProbeFailure('unparseable-db-now');
  }
  return { serverMs: value.getTime(), sentAt, receivedAt };
}

/**
 * Learn this process's offset from a clock shared by every replica. Returns the offset, or null
 * when it could not be measured.
 *
 * The reference is the object store when we sign URLs against it, and otherwise the database.
 * Both are hard dependencies that every replica already talks to, which is the only property that
 * matters: what makes a stored deadline judgeable by a *different* pod is that both pods agree on
 * some external clock, not that either agrees with UTC.
 *
 * ⚠ The database fallback is not a nicety. This monitor probed only the store, and returned early
 * on `STORAGE_DRIVER !== 's3'` — so when storage moved to the local driver the fleet stopped
 * measuring skew entirely, `/readyz` went to `clock: "unknown"`, and a replica running ~7h fast
 * became invisible to every guard here while still minting deadlines the other replica judged.
 */
export async function refreshClockOffset(
  fetchImpl: typeof fetch = fetch,
  queryNow: DbNowQuery = defaultDbNow,
): Promise<number | null> {
  const viaStorage = storageProbeAvailable();

  try {
    const reading = viaStorage
      ? await probeStorageClock(fetchImpl)
      : await probeDatabaseClock(queryNow);
    if (!reading) return null;

    const { serverMs, sentAt, receivedAt } = reading;
    // Midpoint of the round trip is the best estimate of "local time when the server stamped it".
    const localMs = sentAt + (receivedAt - sentAt) / 2;
    offsetMs = Math.round(serverMs - localMs);
    measured = true;
    clockSkewSeconds.set(offsetMs / 1000);

    if (outageReported) {
      logger.info(
        {
          failed_probes: consecutiveFailures,
          down_for_seconds:
            lastSuccessMs === null ? null : Math.round((receivedAt - lastSuccessMs) / 1000),
        },
        'clock: reference clock reachable again — skew measurement resumed',
      );
    }
    consecutiveFailures = 0;
    outageReported = false;
    lastSuccessMs = receivedAt;

    if (Math.abs(offsetMs) > env.CLOCK_SKEW_MAX_SECONDS * 1000) {
      logger.warn(
        {
          offset_seconds: Math.round(offsetMs / 1000),
          threshold: env.CLOCK_SKEW_MAX_SECONDS,
          reference: viaStorage ? 'storage' : 'database',
        },
        'clock: this node disagrees with the reference clock beyond the allowed threshold — ' +
          'deadlines and pre-signed URLs are being corrected, but fix NTP on the node',
      );
    }
    return offsetMs;
  } catch (err) {
    // Fail open: keep the last known offset. A dependency blip must never stop us serving.
    return recordProbeFailure(probeFailureReason(err));
  }
}

/** Measure once at boot, then on an interval. Never rejects; never holds the event loop open. */
export function startClockSkewMonitor(): void {
  if (timer) return;
  void refreshClockOffset();
  timer = setInterval(() => void refreshClockOffset(), REFRESH_INTERVAL_MS);
  timer.unref();
}

export function stopClockSkewMonitor(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

/** Test seam — resets the module's learned state between cases. */
export function __resetClockSkewForTests(): void {
  stopClockSkewMonitor();
  offsetMs = 0;
  measured = false;
  consecutiveFailures = 0;
  lastSuccessMs = null;
  outageReported = false;
}
