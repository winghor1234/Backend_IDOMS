/**
 * Deterministic generator helpers for the dev seed.
 *
 * Everything here is a PURE function of its inputs (usually a row index), never
 * `Math.random`/`Date.now`. That is load-bearing: the seed reconciles rows on natural
 * keys, so the value a generator produces for index `i` must be identical on every run
 * or a re-seed would fail to match the row it wrote last time and duplicate it.
 *
 * Money is Lao kip (LAK) — a ZERO-FRACTION currency, so minor units == major units.
 * A kip amount is stored verbatim as an `Int`; never multiply or divide by 100. See the
 * money helpers below and the `OrgCurrency` rows in ./config.ts.
 */

/** Cycle a pool by index — `pick(pool, i)` wraps with modulo, so `i` may exceed length. */
export function pick<T>(pool: readonly T[], i: number): T {
  return pool[((i % pool.length) + pool.length) % pool.length]!;
}

/** `[0, 1, …, n-1]` — the spine of every generated fixture loop. */
export function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

/** A stable pseudo-value in `[0, mod)` derived from `i` — spreads without `Math.random`. */
export function spread(i: number, mod: number): number {
  // A cheap LCG-ish hash so consecutive indices don't march in lockstep across fields.
  return ((i * 2654435761) >>> 0) % mod;
}

/**
 * A Lao mobile number, `+856 20 XXXX XXXX`, deterministic in `i`. Lao mobiles are
 * `020` + 8 digits; the leading `5/7/9` mirrors the real Unitel/ETL/LTC prefixes.
 */
export function laoPhone(i: number): string {
  const heads = [5, 7, 9, 2, 8] as const;
  const head = pick(heads, i);
  const rest = String(10_000_00 + spread(i, 9_000_000)).padStart(7, '0').slice(-7);
  return `+8562 0${head}${rest}`;
}

/** URL/handle-safe slug — lowercased, non-alphanumerics collapsed to a single dash. */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** ASCII-only key fragment (for registry keys / barcodes derived from a name). */
export function keyFrag(input: string): string {
  return slugify(input).replace(/-/g, '_') || 'x';
}

/**
 * A deterministic past `Date`, `daysAgo` days before a fixed anchor. The anchor is a
 * constant (NOT `Date.now()`) so seeded timestamps are stable across runs — otherwise
 * every re-seed would rewrite them and diff noisily. Callers that want "recent" data
 * pass small offsets.
 */
const ANCHOR = new Date('2026-07-01T08:00:00.000Z').getTime();
export function daysAgo(days: number, hour = 9): Date {
  const d = new Date(ANCHOR - days * 24 * 60 * 60 * 1000);
  d.setUTCHours(hour, (days * 7) % 60, 0, 0);
  return d;
}
