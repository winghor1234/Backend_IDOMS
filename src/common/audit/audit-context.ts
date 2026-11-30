import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request } from 'express';
import type { PendingAuditRow } from '@/common/audit/audit.types';
import { type RequestMeta, requestMeta } from '@/common/utils/request-meta';

/**
 * Request-scoped state for the audit recorder.
 *
 * Deliberately holds the `Request` itself rather than a snapshot of it. The recorder is
 * called from deep inside a service, long after `authGuard` and `loadUserOrg` have run,
 * so resolving the actor lazily at record time means neither of those middlewares has to
 * know that auditing exists — and there is no window where a row is written with a
 * half-populated actor.
 *
 * This is a second AsyncLocalStorage alongside `requestContext`'s. Keeping them separate
 * costs nothing at runtime and means the correlation-id plumbing has no opinion about
 * auditing.
 */
export interface AuditState {
  req: Request;
  rows: PendingAuditRow[];
  /** Computed once per request by `getRequestMetaCached`, never at creation time. */
  meta?: RequestMeta;
}

const als = new AsyncLocalStorage<AuditState>();

export function createAuditState(req: Request): AuditState {
  return { req, rows: [] };
}

/**
 * The request's device/network/geo signals, computed at most once.
 *
 * `requestMeta` does a sha256, a zod parse and a full user-agent regex sweep. A service
 * like `role.service` records three or four rows per request, and doing that work per ROW
 * rather than per REQUEST is pure waste — the answer cannot change mid-request. The cache
 * is not an optimisation to skip.
 */
export function getRequestMetaCached(state: AuditState): RequestMeta | null {
  if (state.meta) return state.meta;
  try {
    state.meta = requestMeta(state.req);
    return state.meta;
  } catch {
    // A row with no device context beats no row at all: this runs inside `recordAudit`,
    // whose outer catch would otherwise drop the change from the history entirely.
    return null;
  }
}

/**
 * Bind a state object to everything that runs inside `fn`.
 *
 * The middleware creates the state and keeps its own reference, because the flush runs
 * from a `res.on('finish')` listener — and an EventEmitter callback executes in the
 * context active when `emit` is called, not the one active when it was registered. Read
 * back through this ALS at flush time, the buffer would always look empty.
 */
export function runWithAuditState<T>(state: AuditState, fn: () => T): T {
  return als.run(state, fn);
}

/**
 * The active buffer, or undefined outside a request. Callers must tolerate undefined:
 * a service invoked from a cron job or a seed has no request, and must still work.
 */
export function getAuditState(): AuditState | undefined {
  return als.getStore();
}

/** Hand over the buffered rows and empty the buffer, so a double flush writes nothing twice. */
export function takeAuditRows(state: AuditState): PendingAuditRow[] {
  if (state.rows.length === 0) return [];
  const rows = state.rows;
  state.rows = [];
  return rows;
}
