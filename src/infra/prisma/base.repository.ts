import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/infra/prisma/client';

/**
 * Base for all repositories. Repositories are the ONLY layer that touches Prisma —
 * controllers and services never import the client. Subclasses receive the shared
 * client (or a transaction client) and get the soft-delete conventions for free:
 * every domain table has `deleted_at`, so reads filter it out and deletes set it.
 */
export abstract class BaseRepository {
  constructor(protected readonly db: Prisma.TransactionClient = prisma) {}

  /**
   * A copy of this repository scoped to a transaction's client — for a service method
   * that opens a `withTransaction` and needs ITS OWN repo's writes to join it, while the
   * rest of the service keeps using the instance it was constructed with (`this.repo`,
   * `usersRepository`, ...). Call `this.repo.withDb(tx)` there instead of reaching for
   * `new UsersRepository(tx)` directly: the latter always constructs a REAL repository
   * against the REAL client, so a unit test that hands the service a fake `repo` (to
   * avoid touching Postgres) gets silently bypassed the moment the method opens a
   * transaction. Going through `this.repo.withDb(tx)` keeps that seam — a test double
   * supplies its own `withDb` (typically returning itself) and never touches Prisma.
   */
  withDb(tx: Prisma.TransactionClient): this {
    return new (this.constructor as new (db: Prisma.TransactionClient) => this)(tx);
  }

  /** Spread into a `where` to exclude soft-deleted rows: `{ ...this.notDeleted }`. */
  protected get notDeleted(): { deleted_at: null } {
    return { deleted_at: null };
  }

  /**
   * Patch that soft-deletes a row.
   *
   * Pass the acting user to also stamp `deleted_by` — Trash shows "deleted by X", and
   * without the stamp the column renders as "—". The overload exists because only the
   * models Trash covers have a `deleted_by` column; calling it with no argument keeps
   * the narrow `{ deleted_at }` shape, so passing a user against a model that lacks the
   * column is a compile error rather than a runtime Prisma failure.
   */
  protected softDeletePatch(): { deleted_at: Date };
  protected softDeletePatch(userId: bigint | null): { deleted_at: Date; deleted_by: bigint | null };
  protected softDeletePatch(userId?: bigint | null): {
    deleted_at: Date;
    deleted_by?: bigint | null;
  } {
    return userId === undefined
      ? { deleted_at: new Date() }
      : { deleted_at: new Date(), deleted_by: userId };
  }
}
