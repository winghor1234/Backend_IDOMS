/**
 * Run-scoped map from a logical seed KEY to the primary key Postgres generated for
 * that row.
 *
 * Every entity id is `BigInt @id @default(autoincrement())`, so a seed can no longer
 * *choose* an id: it resolves each row by a natural key (a real unique constraint
 * where one exists, otherwise `findFirst` on `{ organization_id, name }` or similar),
 * then records the id the database handed back. Later modules look the id up by the
 * same logical key instead of hard-coding it.
 *
 * The keys themselves are the string constants that used to be primary keys — see
 * `./ids.ts` for the cross-module ones. They survive purely as join handles.
 *
 * Nothing here is persisted. The map lives for one `main()` invocation, which is why
 * module order in `./seed.ts` is load-bearing: a module may only ask for keys that an
 * earlier module registered.
 */

const registry = new Map<string, bigint>();

/** Record the generated id for a logical seed key. Last write wins (re-runs re-register). */
export function remember(key: string, id: bigint): void {
  registry.set(key, id);
}

/**
 * Resolve a logical seed key to its generated id.
 *
 * THROWS when the key was never registered, and that is deliberate: an unregistered
 * key means the module that creates that row has not run yet. Returning a fallback —
 * `0n`, or the first row of the table — would silently attach seeded children to the
 * wrong parent (or to a parent in another organization), producing a database that
 * looks populated but is quietly wrong. Failing loudly at the point of the ordering
 * mistake is the whole reason this indirection exists.
 */
export function idFor(key: string): bigint {
  const id = registry.get(key);
  if (id === undefined) {
    throw new Error(
      `Seed registry has no id for key "${key}". The module that creates it must run ` +
        `before the module that references it — check the call order in scripts/seed/dev/seed.ts.`,
    );
  }
  return id;
}

/** Drop every registration. Only useful when one process seeds more than once (tests). */
export function resetRegistry(): void {
  registry.clear();
}

/** The three ways a row is reconciled when no single unique constraint covers it. */
interface NaturalKeyResolution<TRow extends { id: bigint }> {
  /** Look the row up by its natural key — typically `findFirst({ where: { organization_id, name } })`. */
  find: () => Promise<TRow | null>;
  /** Applied when `find` hit. Must carry every field a re-run should repair. */
  update: (id: bigint) => Promise<TRow>;
  /** Applied when `find` missed. Must NOT pass `id` — Postgres assigns it. */
  create: () => Promise<TRow>;
}

/**
 * Find-or-create against a natural key, then register the resulting id under `key`.
 *
 * For models that DO have a unique constraint covering the natural key, prefer a plain
 * `prisma.x.upsert(...)` followed by `remember(key, row.id)` — that is atomic, and this
 * helper's read-then-write is not. This exists for the models that have no such
 * constraint (sessions, satellites, …), where the alternative is
 * an unconditional `create` that duplicates on every re-run.
 *
 * `update` must be as complete as `create`: a field fixed only in `create` never
 * repairs rows an earlier run already wrote.
 */
export async function resolveByNaturalKey<TRow extends { id: bigint }>(
  key: string,
  resolution: NaturalKeyResolution<TRow>,
): Promise<TRow> {
  const existing = await resolution.find();
  const row = existing ? await resolution.update(existing.id) : await resolution.create();
  remember(key, row.id);
  return row;
}
