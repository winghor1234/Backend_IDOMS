/**
 * Local wall-clock day boundaries. A branch's "today" is its own day, not UTC's: Vientiane
 * is UTC+7, so bucketing on UTC midnight would roll the counter over at 07:00 local —
 * squarely inside the working morning. Node ships no tz library, so the offset is derived from
 * `Intl.DateTimeFormat({ timeZone })`, reading the same IANA database Python's `ZoneInfo` does.
 */

const FALLBACK_TZ = 'Asia/Vientiane';

/** Validate a timezone name, falling back to Asia/Vientiane if the IANA zone is unknown. */
export function resolveTimezone(tzName: string | null | undefined): string {
  const name = tzName || FALLBACK_TZ;
  try {
    // Constructing a formatter throws `RangeError` on an invalid IANA zone.
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return name;
  } catch {
    return FALLBACK_TZ;
  }
}

const offsetFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getOffsetFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = offsetFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    offsetFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

/** Milliseconds to add to a UTC instant to read it as local wall-clock time. */
function offsetMs(at: Date, timeZone: string): number {
  const parts = getOffsetFormatter(timeZone).formatToParts(at);
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  // Intl emits '24' for midnight under hour12:false; normalize so Date.UTC doesn't roll a day.
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * The branch's local calendar date as a `YYYY-MM-DD` label — a key for counters that must
 * restart every local day (e.g. daily usage buckets).
 */
export function localDateKey(at: Date, timeZone: string): string {
  const off = offsetMs(at, timeZone);
  const local = new Date(at.getTime() + off);
  const yyyy = String(local.getUTCFullYear()).padStart(4, '0');
  const mm = String(local.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(local.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * The UTC instant of a local wall-clock time.
 *
 * `dateKey` is a `YYYY-MM-DD` label on the branch's own calendar and `minutes` is minutes since
 * that day's local midnight. `minutes` may exceed 1439 to reach into the following day.
 *
 * Resolving the offset needs an instant, and the instant is what we are solving for, so this
 * takes one corrective pass: read the zone offset near the naive answer, then subtract it. Exact
 * for zones without DST (Asia/Vientiane and its neighbours observe none) and off by the shift
 * only for a wall time inside a transition.
 */
export function localDateTimeToUtc(dateKey: string, minutes: number, timeZone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const zone = resolveTimezone(timeZone);
  // Pretend the wall clock IS UTC, then correct by the zone's offset at that approximate moment.
  const naiveUtc = Date.UTC(year, month - 1, day) + minutes * 60_000;
  const off = offsetMs(new Date(naiveUtc), zone);
  return new Date(naiveUtc - off);
}

/** The weekday (0 = Sunday, matching `Date.getDay()`) of a `YYYY-MM-DD` label. */
export function weekdayOfDateKey(dateKey: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}
