import type { FieldChange } from '@/common/audit/audit.types';
import {
  REDACTED,
  decimalToScalar,
  isDecimalLike,
  isSensitiveField,
  redactValue,
} from '@/common/audit/audit-redact';

/**
 * Field-level diffing for the audit trail. Pure — no request, no Prisma — so the whole
 * matrix (type coercion, noise fields, sensitive keys) is unit-testable without a DB.
 */

/**
 * Columns that change on every write and mean nothing to a reader. Left in, every edit
 * would report "updated_at changed" and the real change would be buried.
 */
const NOISE_FIELDS = new Set([
  'updated_at',
  'created_at',
  'deleted_at',
  'last_used_at',
  'last_seen_at',
  'version',
  'search_vector',
]);

/**
 * Compare two scalars the way a *user* would, not the way JS does.
 *
 * Prisma hands back `Decimal` for money and `Date` for timestamps, and a PATCH body
 * carries strings. Without normalising, saving a form without touching it reports every
 * numeric field as changed (`600` vs `"600"`) — the single fastest way to make an
 * activity log worthless.
 */
function normalize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'bigint') return value.toString();

  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    // "600" and 600 are the same value to the person reading the history.
    if (trimmed !== '' && !Number.isNaN(Number(trimmed))) return String(Number(trimmed));
    return trimmed;
  }
  if (typeof value === 'boolean') return value;

  // Prisma Decimal — same discriminator the redactor uses, so comparison and storage
  // never disagree about whether a rate is a number or an object.
  if (isDecimalLike(value)) return String(decimalToScalar(value));

  if (Array.isArray(value) || typeof value === 'object') {
    try {
      return JSON.stringify(redactValue(value));
    } catch {
      return '[unserializable]';
    }
  }
  return value;
}

function equal(a: unknown, b: unknown): boolean {
  return normalize(a) === normalize(b);
}

export interface DiffOptions {
  /** Extra field names to ignore, on top of the always-noisy ones. */
  ignore?: readonly string[];
  /**
   * Only diff these fields. Use when `after` is a whole Prisma row but the change was a
   * PATCH of three columns — otherwise every unrelated column reads as changed.
   */
  only?: readonly string[];
}

/**
 * The field-level diff between two rows.
 *
 * Fields present in `after` but absent from `before` count as changes from null (a
 * create); fields absent from `after` are NOT reported, because a PATCH body legitimately
 * omits everything it isn't touching, and treating that as "set to null" would invent
 * changes that never happened.
 */
export function diffRecords(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  options: DiffOptions = {},
): FieldChange[] {
  if (!after) return [];
  const ignore = new Set([...NOISE_FIELDS, ...(options.ignore ?? [])]);
  const only = options.only ? new Set(options.only) : null;

  const changes: FieldChange[] = [];
  for (const [field, next] of Object.entries(after)) {
    if (ignore.has(field)) continue;
    if (only && !only.has(field)) continue;

    const prev = before ? before[field] : undefined;
    if (equal(prev, next)) continue;

    changes.push(
      isSensitiveField(field)
        ? { field, from: prev === undefined ? null : REDACTED, to: REDACTED }
        : { field, from: redactValue(prev), to: redactValue(next) },
    );
  }
  return changes;
}

/**
 * Whether a change can be offered as "change it back".
 *
 * Conservative on purpose: a restore re-applies `from` values through the owning
 * service, so anything we can't hand back as a plain scalar — a relation array, a
 * redacted secret, a nested object — disqualifies the whole event rather than half-
 * restoring it.
 */
export function isReversible(changes: readonly FieldChange[]): boolean {
  if (changes.length === 0) return false;
  return changes.every((c) => {
    if (c.from === REDACTED || c.to === REDACTED) return false;
    const t = typeof c.from;
    return c.from === null || t === 'string' || t === 'number' || t === 'boolean';
  });
}
