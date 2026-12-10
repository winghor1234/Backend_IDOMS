import { z } from 'zod';


export type EntityId = bigint;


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
