import type { Prisma } from '@/generated/prisma/client';
import { logger } from '@/config/logger';
import { prisma } from '@/infra/prisma/client';

/**
 * What a transactional callback gets beyond the `tx` client itself: a way to schedule work
 * that must happen if — and only if — this transaction actually commits.
 *
 * `afterCommit` exists for effects that cannot be undone by a rollback and must not run
 * for one (an outbox enqueue nudge, a cache invalidation, anything reaching outside this
 * database). Queue as many as you like; each runs independently after the surrounding
 * `$transaction` call has returned successfully, and a failure in one is logged, never
 * thrown — by the time these run the transaction has already committed, so there is
 * nothing left to roll back over a notification that didn't go out.
 */
export interface TxScope {
  tx: Prisma.TransactionClient;
  afterCommit(fn: () => Promise<void> | void): void;
}

/**
 * Run `fn` inside a single DB transaction. Anything thrown rolls back. Pass the
 * provided `tx` client to repositories (each repo constructor accepts one) so all
 * their writes join the same transaction.
 *
 *   await withTransaction(async (tx) => {
 *     const users = new UserRepository(tx);
 *     const sessions = new SessionRepository(tx);
 *     ...
 *   });
 *
 * Callbacks that need to defer a post-commit side effect take a second `scope` argument
 * — existing single-argument callbacks above are unaffected, since JS/TS happily calls a
 * function with more arguments than it declares:
 *
 *   await withTransaction(async (tx, { afterCommit }) => {
 *     await someRepo.write(tx, ...);
 *     afterCommit(() => sendSomething(...)); // runs only if the write above commits
 *   });
 */
export function withTransaction<T>(
  fn: (tx: Prisma.TransactionClient, scope: TxScope) => Promise<T>,
): Promise<T> {
  const afterCommitFns: Array<() => Promise<void> | void> = [];
  return prisma
    .$transaction((tx) =>
      fn(tx, {
        tx,
        afterCommit: (cb) => {
          afterCommitFns.push(cb);
        },
      }),
    )
    .then(async (result) => {
      for (const cb of afterCommitFns) {
        try {
          await cb();
        } catch (err) {
          logger.warn({ err }, 'withTransaction: an afterCommit callback failed');
        }
      }
      return result;
    });
}
