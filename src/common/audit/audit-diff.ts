import type { FieldChange } from '@/common/audit/audit.types';
import {
  REDACTED,
  decimalToScalar,
  isDecimalLike,
  isSensitiveField,
  redactValue,
} from '@/common/audit/audit-redact';


const NOISE_FIELDS = new Set([
  'updated_at',
  'created_at',
  'deleted_at',
  'last_used_at',
  'last_seen_at',
  'version',
  'search_vector',
]);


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


export function isReversible(changes: readonly FieldChange[]): boolean {
  if (changes.length === 0) return false;
  return changes.every((c) => {
    if (c.from === REDACTED || c.to === REDACTED) return false;
    const t = typeof c.from;
    return c.from === null || t === 'string' || t === 'number' || t === 'boolean';
  });
}
