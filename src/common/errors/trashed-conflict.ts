import { TrashedRecordConflictError } from '@/common/errors';

/**
 * Turning "already exists" into "it's in the trash — restore it".
 *
 * None of this schema's unique constraints are partial on `deleted_at`, so a soft-deleted row
 * keeps owning its barcode / code / email. Re-using that value fails with a raw P2002, and the
 * generic "already exists" message that every module maps it to sends the user hunting through
 * a list which — correctly — does not contain the offending record. That dead end is the whole
 * reason `TrashedRecordConflictError` exists.
 *
 * The check belongs at the P2002 site rather than as a pre-flight lookup: that is the one place
 * every write path (create, update, and the Excel imports) already funnels through, and it costs
 * an extra query only on the failure path.
 */

/** True iff Prisma rejected the write on a unique constraint. */
export function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

/**
 * The columns a P2002 collided on, or `[]`.
 *
 * ⚠ Under the pg driver adapter (Prisma 7) the error carries NO `meta.target` — the columns
 * are at `meta.driverAdapterError.cause.constraint.fields` instead (verified against the dev DB:
 * `{ modelName, driverAdapterError: { cause: { kind: 'UniqueConstraintViolation',
 * constraint: { fields: ['email'] } } } }`). A bare `meta.target` check is therefore always
 * false here. Both shapes are read so this keeps working if the engine ever changes back.
 */
export function uniqueViolationFields(err: unknown): string[] {
  if (!isUniqueViolation(err)) return [];
  const meta = (err as { meta?: Record<string, unknown> }).meta;
  const target = meta?.target;
  if (Array.isArray(target)) return target.map(String);
  if (typeof target === 'string') return [target];
  const fields = (
    meta?.driverAdapterError as { cause?: { constraint?: { fields?: unknown } } } | undefined
  )?.cause?.constraint?.fields;
  return Array.isArray(fields) ? fields.map(String) : [];
}

/**
 * The trashed row holding the value. `name` because that is the display column on every model
 * this covers — a `select: { id: true, name: true }` from the repository drops straight in.
 */
export interface TrashedHolder {
  id: bigint;
  name: string | null;
}

/**
 * Build the actionable error. `noun` names the record type in prose ("product", "branch"),
 * `resource` is the Trash resource key the SPA deep-links to — they are NOT the same string
 * ("products" vs "product"), and mixing them up produces a link that 404s.
 */
export function trashedConflict(opts: {
  resource: string;
  field: string;
  value: string;
  noun: string;
  holder: TrashedHolder;
}): TrashedRecordConflictError {
  const { resource, field, value, noun, holder } = opts;
  const label = holder.name?.trim() || `#${holder.id}`;
  return new TrashedRecordConflictError(
    `"${value}" belongs to a ${noun} in the trash ("${label}"). Restore it, or delete it permanently, to use this ${field.replace(/_/g, ' ')} again.`,
    {
      resource,
      field,
      value,
      trashed_id: holder.id.toString(),
      trashed_label: label,
    },
  );
}

/**
 * The whole mapper in one call: if `err` is a unique violation AND a trashed row is holding the
 * value, return the actionable error; otherwise return `null` so the caller keeps its own
 * module-specific message (`DuplicateBarcodeError`, a worded `ConflictError`, …).
 *
 * `find` is only invoked on the failure path, and only when there is a value to look up.
 */
export async function resolveTrashedConflict(
  err: unknown,
  opts: {
    resource: string;
    field: string;
    value: string | null | undefined;
    noun: string;
    find: (value: string) => Promise<TrashedHolder | null>;
  },
): Promise<TrashedRecordConflictError | null> {
  if (!isUniqueViolation(err)) return null;
  const value = opts.value?.trim();
  if (!value) return null;
  const holder = await opts.find(value);
  return holder ? trashedConflict({ ...opts, value, holder }) : null;
}
