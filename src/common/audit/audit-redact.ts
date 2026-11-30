/**
 * Redaction for the audit trail.
 *
 * `old_value`/`new_value` used to be whole-row JSON, which is how a readable table ends
 * up holding `password_hash`, `key_hash` and TOTP secrets. Every value written to
 * `audit_log` passes through here first.
 *
 * A redacted field is REPLACED, never dropped: "the PIN changed" is itself a fact worth
 * keeping, and silently omitting it would make the diff lie about what happened.
 */

export const REDACTED = '[redacted]';

/**
 * Field names that must never reach the table. Matched case-insensitively against the
 * whole key *and* as a substring, so `mfa_secret`, `secretKey` and `SECRET` all match.
 */
const NEVER_AUDIT = [
  'password',
  'passwd',
  'password_hash',
  'hashed_password',
  'key_hash',
  'api_key',
  'secret',
  'token',
  'refresh_token',
  'access_token',
  'mfa_secret',
  'totp_secret',
  'recovery_code',
  'recovery_codes',
  'pin',
  'pin_hash',
  'signature',
  'private_key',
  'credentials',
  'authorization',
] as const;

/**
 * `pin` must match `pin`, `pin_hash` and `manager_pin` — but not `pinned`, `shipping`
 * or `spinner`. So a short key matches on word boundaries; longer ones match anywhere.
 */
const SHORT_KEYS = new Set(['pin', 'token', 'secret']);

function keyMatches(key: string, needle: string): boolean {
  if (!SHORT_KEYS.has(needle)) return key.includes(needle);
  return new RegExp(`(^|[^a-z0-9])${needle}($|[^a-z0-9])`).test(key);
}

/** Whether a field name is one we refuse to record the value of. */
export function isSensitiveField(field: string): boolean {
  const key = field.toLowerCase();
  return NEVER_AUDIT.some((needle) => keyMatches(key, needle));
}

/** Depth guard: a self-referencing or pathological object must not hang the recorder. */
const MAX_DEPTH = 6;
const MAX_ARRAY = 50;

/**
 * Prisma hands back `Decimal` for numeric columns, and it is an OBJECT — so the generic
 * object branch below would happily record a rate change as
 * `{"d":[655],"e":2,"s":1}` → unreadable in the UI, and not a scalar, so the event would
 * also be judged non-reversible. `toFixed` is the discriminator; `audit-diff` uses the
 * same one when comparing, so the two paths agree about what counts as a number.
 */
export function isDecimalLike(value: unknown): value is { toString(): string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { toFixed?: unknown }).toFixed === 'function' &&
    typeof (value as { toString?: unknown }).toString === 'function'
  );
}

/** A Decimal rendered the way the rest of the API renders numbers. */
export function decimalToScalar(value: { toString(): string }): string | number {
  const text = value.toString();
  const num = Number(text);
  // Kept as a string when it would not survive the round trip — a money value must
  // never lose precision on its way into the history that exists to prove it.
  return Number.isFinite(num) && String(num) === text ? num : text;
}

/**
 * Make a value safe to store: redact sensitive keys, drop things JSON can't carry, and
 * render BigInt/Date the way the rest of the API does. Cycles are cut, not thrown on —
 * an audit write must never be the thing that fails a request.
 */
export function redactValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return null;

  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;

  // Buffers, streams, class instances with no plain shape — record the type, not the bytes.
  if (Buffer.isBuffer(value)) return `[buffer ${value.byteLength}b]`;
  if (typeof value === 'function' || typeof value === 'symbol') return null;

  if (depth >= MAX_DEPTH) return '[deep]';

  if (Array.isArray(value)) {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    const items = value.slice(0, MAX_ARRAY).map((v) => redactValue(v, depth + 1, seen));
    return value.length > MAX_ARRAY ? [...items, `[+${value.length - MAX_ARRAY} more]`] : items;
  }

  if (isDecimalLike(value)) return decimalToScalar(value);

  if (typeof value === 'object') {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSensitiveField(k) ? REDACTED : redactValue(v, depth + 1, seen);
    }
    return out;
  }

  return null;
}

/** Redact a whole row for the `old_value`/`new_value` snapshots. */
export function redactRecord(row: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!row) return null;
  return redactValue(row) as Record<string, unknown>;
}
