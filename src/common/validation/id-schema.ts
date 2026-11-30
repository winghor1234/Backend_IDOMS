import { z } from 'zod';

/**
 * Single source of truth for entity-id validation.
 *
 * Ids are `BigInt @id @default(autoincrement())` in Postgres, which Prisma surfaces as the
 * JS `bigint`. This file is the ONE place that knows it: every route param, body field and
 * query filter that references an entity id is built from `zId()`, so the representation
 * changed here rather than across ~230 hand-written call sites.
 *
 * Ids arrive in three different runtime shapes — a JSON body sends a `string` (see the wire
 * note below), a path param and a query string send a `string`, and internal callers pass a
 * `bigint` — so the parser accepts all of them and always OUTPUTS a bigint. Nothing
 * downstream has to care where the value came from.
 *
 * WIRE FORMAT: ids leave the API as decimal STRINGS, not JSON numbers. `JSON.stringify`
 * throws on a bigint, so responses run through an Express `json replacer` that renders each
 * one with `.toString()` (see `createApp`). That keeps the wire contract byte-identical to
 * the cuid strings clients already handle, which is why the front-ends need no change.
 *
 * What belongs here: anything whose value is a primary key or a foreign key.
 *
 * What does NOT, and must keep its own validation — these stay `String` in Postgres and
 * routing them through `zId` would silently retype them:
 *
 *   - the polymorphic audit key: `AuditLog.entity_id` (heterogeneous, no FK)
 *   - human-supplied business numbers: `Organization.vat_id`, `Customer.vat_id`
 *     (VAT REGISTRATION numbers), `OrganizationMember.staff_id` (employee number)
 *
 * A `_id` suffix alone is not proof of a key: a name-based codemod that grabs every `*_id`
 * field will retype these. Check the column type first.
 */

/**
 * The TypeScript counterpart of `zId()`, so a controller reading `idOf(req, 'x')` and a schema
 * declaring `zId()` can never disagree.
 */
export type EntityId = bigint;

/**
 * Narrow an incoming id to a bigint, or pass the value through UNCHANGED so `z.bigint()`
 * rejects it with a proper error.
 *
 * Deliberately NOT `z.coerce.bigint()`: coercion runs `BigInt(value)`, which maps `''` to 0n
 * — a valid-looking id — and THROWS a `SyntaxError` on `'__none__'` rather than producing a
 * clean validation failure. Only a plain run of digits is an id; anything else (blank,
 * sentinel, decimal, exponent, sign, whitespace-only) is left alone and fails validation.
 */
const toEntityId = (value: unknown): unknown => {
  if (typeof value === 'bigint') return value;
  // A JSON body may still send a number; accept it only when it is exactly representable.
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : value;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? BigInt(trimmed) : value;
};

/** Required entity id. Accepts `"12"`, `12` or `12n`; outputs `12n`. */
export const zId = () => z.preprocess(toEntityId, z.bigint().positive());

/** Optional entity id — omitted rather than null. */
export const zIdOptional = () => zId().optional();

/** Nullable + optional entity id — the `BigInt?` foreign-key shape. */
export const zIdNullable = () =>
  z.preprocess((v) => (v === null ? null : toEntityId(v)), z.bigint().positive().nullable()).optional();

/** `z.object({ [name]: zId() })` — the shape every `/:x_id` route param schema repeats. */
export const idParam = <N extends string>(name: N) =>
  z.object({ [name]: zId() } as { [K in N]: ReturnType<typeof zId> });

/** A non-empty array of entity ids, e.g. the `{ ids: [...] }` body of a batch route. */
export const zIdArray = (max = 500) => z.array(zId()).min(1).max(max);
